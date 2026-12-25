import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { resolvedInputs } from './management-history.ts';
import type { Tx } from '../../db/client.ts';
import {
  resourceDecisions,
  resourceJobs,
  resourceRemovals,
  videos,
} from '../../db/schema/resources.ts';
import { activeJobs, hash, resourceHash, policy, canTrialEndpoint, quotaBlocks } from './policy.ts';
import {
  iso,
  digest,
  fail,
  identity,
  type Job,
  type SettingsRow,
  type Params,
} from './management-state.ts';

function reusableSuccess(kind: Job['kind'], params: Params, context: string, knownVideos: boolean) {
  if (params.forceRefresh) return;
  const succeeded = eq(resourceJobs.state, 'succeeded');
  const excluded = sql`coalesce((${resourceJobs.counts}->>'excluded')::int,0)`;
  // Known video imports have no expiry. Match sets independently of order, duplicates and URL format.
  if (knownVideos) {
    const videos = params.inputs!.map(({ kind, id }) => ({ kind, id }));
    return and(
      succeeded,
      sql`${excluded}=0`,
      sql`${resourceJobs.params}->'inputs' @> ${JSON.stringify(videos)}::jsonb`,
    );
  }
  const now = Date.now();
  const recent = and(
    succeeded,
    gt(resourceJobs.updatedAt, iso(now - 900000)),
    sql`${resourceJobs.params}->>'resultContext'=${context}`,
  );
  if (kind === 'import') return and(recent, sql`${excluded}>0`);
  if (kind === 'search' && params.target === 'channel')
    return and(
      recent,
      sql`${resourceJobs.params}->>'target'='channel'`,
      or(
        gt(resourceJobs.updatedAt, iso(now - 60000)),
        sql`jsonb_array_length(${resourceJobs.cursor}->'channelResults')>0`,
      ),
    );
}

export function resourceQueue(tx: Tx, row: SettingsRow, requestId: string) {
  const state = policy(row);
  let changed = false;
  const blockers = (kind: Job['kind'], params: Params) => {
    if (kind === 'test' || params.purpose === 'failure-probe') return [];
    const input = params.inputs?.length === 1 ? params.inputs[0] : undefined;
    const methods =
      kind === 'search'
        ? ['search', params.target === 'channel' ? 'channels' : 'videos']
        : kind === 'sync'
          ? [params.lane === 'popular' ? 'search' : 'playlistItems', 'videos']
          : input
            ? [input.kind === 'video' ? 'videos' : 'channels']
            : kind === 'discovery'
              ? ['search']
              : ['videos'];
    const id = params.channelId ?? params.seedChannelId ?? input?.id;
    return Object.values(state.failureCircuits ?? {}).filter(
      (e) =>
        e.phase !== 'closed' &&
        !canTrialEndpoint(e, row.theater) &&
        e.credential === hash(row.encryptedCredential!.toString('base64')) &&
        (e.scope === 'credential' ||
          (e.scope === 'quota' && methods.some((method) => quotaBlocks(e, method))) ||
          (e.scope === 'endpoint' && methods.includes(e.method ?? e.target ?? '')) ||
          (id && (e.channelId === id || e.target === id)) ||
          (e.scope === 'operation' &&
            (e.target === digest([kind, params]) ||
              (e.budgetContext?.kind === kind &&
                identity(kind, e.budgetContext).operation === identity(kind, params).operation)))),
    );
  };
  const validationAvailable = () => {
    const generation = row.encryptedCredential && hash(row.encryptedCredential.toString('base64'));
    if (
      generation === state.validationGeneration &&
      (state.lastCredentialValidationAt ?? 0) > Date.now() - 60000
    )
      fail('RESOURCE_PROBE_COOLDOWN', 429);
  };
  const enqueue = async (kind: Job['kind'], params: Params, id: string = requestId) => {
    const faults = blockers(kind, params);
    const deferred =
      kind === 'discovery' &&
      params.continuous &&
      !params.purpose &&
      faults.length === 1 &&
      faults[0].scope === 'endpoint' &&
      faults[0].method === 'search' &&
      faults[0].category === 'transient'
        ? faults[0]
        : null;
    if (faults.length && !deferred) fail('RESOURCE_CIRCUIT_OPEN');
    const context = digest([
      row.theater,
      row.revision.toString(),
      row.rulesRevision.toString(),
      row.encryptedCredential?.toString('base64'),
    ]);
    const inputs = params.inputs ?? [];
    if (kind === 'import' && params.purpose !== 'channel-preview' && inputs.length) {
      const [removed] = await tx
        .select({ seq: resourceRemovals.seq })
        .from(resourceRemovals)
        .where(
          and(
            eq(resourceRemovals.theater, row.theater),
            isNull(resourceRemovals.policyReason),
            inputs.some((i) => i.kind === 'handle')
              ? undefined
              : and(
                  isNull(resourceRemovals.restoredAt),
                  inArray(
                    resourceRemovals.resourceHash,
                    inputs.map((i) => resourceHash(i.id)),
                  ),
                ),
          ),
        )
        .orderBy(desc(resourceRemovals.seq))
        .limit(1);
      if (removed) params.restoreThrough = String(removed.seq);
    }
    let knownVideos = false;
    if (
      !params.forceRefresh &&
      kind === 'import' &&
      inputs.length &&
      inputs.every((i) => i.kind === 'video')
    ) {
      const ids = inputs.map((i) => i.id);
      const stored = await tx
        .select({ id: videos.id })
        .from(videos)
        .where(
          and(
            eq(videos.theater, row.theater),
            eq(videos.available, true),
            isNull(videos.sourceHold),
            inArray(videos.id, ids),
          ),
        );
      const decisions = await tx
        .select({ hash: resourceDecisions.resourceHash })
        .from(resourceDecisions)
        .where(
          and(
            eq(resourceDecisions.theater, row.theater),
            sql`${resourceDecisions.state}<>'published'`,
            inArray(resourceDecisions.resourceHash, ids.map(resourceHash)),
          ),
        );
      const known = new Set([
        ...stored.map((v) => resourceHash(v.id)),
        ...decisions.map((v) => v.hash),
      ]);
      knownVideos = ids.every((id) => known.has(resourceHash(id)));
    }
    const scope = and(
      eq(resourceJobs.theater, kind === 'test' ? 'global' : row.theater),
      eq(resourceJobs.kind, kind),
    );
    const pageSize = 64;
    const reusable = reusableSuccess(kind, params, context, knownVideos);
    // Even a known input can belong to many supersets. Seek through the newest
    // candidates, never change the exact identity check or impose a TTL on them.
    const candidates = (before?: { createdAt: string; id: string }) =>
      tx
        .select({
          id: resourceJobs.id,
          createdAt: resourceJobs.createdAt,
          params:
            kind === 'import'
              ? sql<Params>`params || jsonb_build_object('inputs',${resolvedInputs})`
              : resourceJobs.params,
        })
        .from(resourceJobs)
        .where(
          and(
            scope,
            or(activeJobs, reusable),
            sql`coalesce(${resourceJobs.params}->>'restoreThrough','0')=${String(params.restoreThrough ?? 0)}`,
            before
              ? sql`(${resourceJobs.createdAt}<${before.createdAt} or
          (${resourceJobs.createdAt}=${before.createdAt} and ${resourceJobs.id}>${before.id}))`
              : undefined,
          ),
        )
        .orderBy(desc(resourceJobs.createdAt), asc(resourceJobs.id))
        .limit(pageSize);
    const aliases = new Map<string, string>();
    const checked = new Set<string>();
    const resolve = (p: Params): Params =>
      p.inputs
        ? {
            ...p,
            inputs: p.inputs.map((i) => {
              const id = i.kind === 'handle' ? aliases.get(i.id.toLowerCase()) : undefined;
              return id ? { kind: 'channel', id } : i;
            }),
          }
        : p;
    let before: { createdAt: string; id: string } | undefined;
    for (;;) {
      const prior = await candidates(before);
      if (!prior.length) break;
      if (inputs.some((i) => i.kind !== 'video')) {
        const wanted = new Set<string>();
        for (const p of [params, ...prior.map((r) => r.params as Params)]) {
          for (const input of p.inputs ?? []) {
            const key = input.id.toLowerCase();
            if (input.kind === 'handle' && !checked.has(key)) wanted.add(key);
          }
        }
        if (wanted.size) {
          // PG's lower() depends on database locale. Narrow ASCII spellings
          // first, then apply exactly the same Unicode folding as identity().
          const { rows } = await tx.execute<{ handle: string; channel: string }>(sql`
            with resolved as (
              select id, created_at, n, input->>'id' as handle,
                coalesce(cursor #>> array['sources',(n-1)::text,'id'],
                         cursor #>> array['verifications',(n-1)::text,'id']) as channel
              from ${resourceJobs}
              cross join lateral jsonb_array_elements(params->'inputs') with ordinality as i(input,n)
              where ${scope} and ${or(activeJobs, eq(resourceJobs.state, 'succeeded'))}
                and params->'inputs' @> '[{"kind":"handle"}]'::jsonb and input->>'kind'='handle'
                and (octet_length(input->>'id')<>char_length(input->>'id')
                  or translate(input->>'id','ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')
                  in (${sql.join(
                    [...wanted].map((k) => sql`${k}`),
                    sql`,`,
                  )}))
            ), latest as (
              select distinct on (handle) * from resolved where channel like 'UC%'
              order by handle, created_at desc, id, n
            )
            select handle, channel from latest order by created_at desc, id, n`);
          for (const { handle, channel } of rows) {
            const key = handle.toLowerCase();
            if (wanted.has(key) && !aliases.has(key)) aliases.set(key, channel);
          }
          for (const key of wanted) checked.add(key);
        }
      }
      const op = identity(kind, resolve(params)).operation;
      for (const p of prior) {
        if (kind === 'refresh' && params.failureId !== p.params.failureId) continue;
        if (identity(kind, resolve(p.params)).operation !== op) continue;
        return p.id;
      }
      if (prior.length < pageSize) break;
      before = prior[prior.length - 1];
    }
    await tx.insert(resourceJobs).values({
      theater: kind === 'test' ? 'global' : row.theater,
      id,
      kind,
      ...(deferred
        ? {
            errorCode: 'RESOURCE_CIRCUIT_OPEN',
            nextAttemptAt: new Date(
              Math.max(Date.now() + 60000, deferred.nextProbeAt ?? 0, deferred.retryAfterAt ?? 0),
            ).toISOString(),
            cursor: { blockedBy: deferred.id },
          }
        : {}),
      params: { ...params, policyVersion: 3, resultContext: context },
      counts: {
        version: 2,
        scanned: 0,
        matched: 0,
        excluded: 0,
        addedVideos: 0,
        addedChannels: 0,
        duplicates: 0,
        deferred: 0,
        unavailable: 0,
        completedInputs: 0,
        totalInputs: params.inputs?.length ?? 0,
        phase: 'queued',
        relatedJobs: [],
      },
    });
    changed = true;
    return id;
  };
  return {
    enqueue,
    validationAvailable,
    blockers,
    get changed() {
      return changed;
    },
  };
}
