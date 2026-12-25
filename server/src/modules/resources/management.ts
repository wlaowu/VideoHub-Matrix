import { englishSearchRegions } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { targetedQuery, deniedChannel } from './source-policy.ts';
import {
  enqueueBoundedChannelSync,
  enqueueDueScans,
  findActiveChannelSync,
} from './channel-scans.ts';
import { channelCapacityReached, saveDiscoveryState } from './theaters.ts';
import { resourceQueue } from './management-queue.ts';
import { resourceHash } from './policy.ts';
import { matchRules } from './classification.ts';
import { probeEligibility } from './management-failures.ts';
import { activeEndpointProbe, replaceEndpointProbes } from './endpoint-probes.ts';
import { allowance, dailyBudget } from './quota.ts';
import { quotaDay } from './policy.ts';
import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { ResourceCommand } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import {
  observations,
  discoveries,
  resourceRemovals,
  channels,
  resourceCache,
  resourceDecisions,
  resourceSettings,
  resourceJobs,
  videos,
} from '../../db/schema/resources.ts';
import type { Tx } from '../../db/client.ts';
import {
  activeStates,
  fail,
  identity,
  parseInput,
  type DiscoveryState,
  type Params,
  type SettingsRow,
} from './management-state.ts';

type Command = Exclude<
  ResourceCommand,
  {
    action:
      | 'settings.save'
      | 'configuration.save'
      | 'rules.save'
      | 'review'
      | 'video.edit'
      | 'connection.save'
      | 'credential.save'
      | 'credential.delete';
  }
>;
const active = inArray(resourceJobs.state, activeStates);
export async function manage(tx: Tx, row: SettingsRow, cmd: Command, vault?: Buffer) {
  const state = row.discoveryState as DiscoveryState,
    automation = state.automation ?? { enabled: false, revision: 0 };
  let revision = 1n,
    resourceId: string = cmd.requestId;
  let settingsChanged = false,
    catalogChanged = false,
    jobsChanged = false,
    globalJobsChanged = false;
  // Freeze each manual job's regions so a saved page token never changes
  // markets at midnight. Scheduled discovery uses its own persisted lanes.
  const dayIndex = Math.floor(Date.now() / 86400000);
  const regionsFor = (queries: string[]) =>
    row.theater === 'en'
      ? queries.map((_, i) => englishSearchRegions[(dayIndex + i) % englishSearchRegions.length])
      : undefined;
  const requireAcquisition = () => {
    if (!row.config.enabled) fail('RESOURCE_DISABLED');
    if (!row.encryptedCredential || !vault) fail('RESOURCE_CREDENTIAL_REQUIRED');
  };
  const channel = async (id: string) => {
    const [r] = await tx
      .select()
      .from(channels)
      .where(and(eq(channels.theater, row.theater), eq(channels.id, id)))
      .for('update');
    return r ?? fail('RESOURCE_NOT_FOUND', 404);
  };
  const capacity = async () => {
    if (await channelCapacityReached(tx, row)) fail('RESOURCE_CHANNEL_CAPACITY');
  };
  const cancelChannel = async (id: string, deleting = false) => {
    await tx
      .update(resourceJobs)
      .set({
        state: 'cancelled',
        leaseUntil: null,
        leaseOwner: null,
        errorCode: 'RESOURCE_CHANNEL_PAUSED',
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(resourceJobs.theater, row.theater),
          active,
          sql`(${resourceJobs.params}->>'channelId'=${id} or ${resourceJobs.params}->>'seedChannelId'=${id}
        or (${resourceJobs.params}->'inputs' @> ${JSON.stringify([{ kind: 'channel', id }])}::jsonb and (${!deleting} or jsonb_array_length(${resourceJobs.params}->'inputs')=1)))`,
        ),
      );
    jobsChanged = true;
  };
  const queue = resourceQueue(tx, row, cmd.requestId);
  const { enqueue, validationAvailable, blockers } = queue;
  switch (cmd.action) {
    case 'automation.save': {
      if ((automation.revision ?? 0) !== cmd.expectedRevision) fail('REVISION_CONFLICT');
      revision = BigInt(cmd.expectedRevision + 1);
      row.discoveryState = {
        ...state,
        automation: { ...automation, enabled: cmd.enabled, revision: Number(revision) },
        ...(cmd.enabled
          ? { trackingStartedAt: state.trackingStartedAt ?? Date.now(), enabledAt: Date.now() }
          : {}),
      };
      await saveDiscoveryState(tx, row);
      await tx
        .update(resourceSettings)
        .set({
          revision: row.revision + 1n,
          config: {
            ...row.config,
            reviewMode: 'automatic',
            discoverySearchReserve: cmd.enabled
              ? Math.min(20, row.config.searchBudget)
              : row.config.discoverySearchReserve,
          },
        })
        .where(eq(resourceSettings.theater, row.theater));
      if (cmd.enabled && !automation.enabled) {
        await tx
          .update(resourceJobs)
          .set({
            params: sql`${resourceJobs.params}||jsonb_build_object('lane',case when ${resourceJobs.cursor}->>'phase'='popular' then 'popular' else 'latest' end)`,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(resourceJobs.theater, row.theater),
              active,
              eq(resourceJobs.kind, 'sync'),
              sql`not (${resourceJobs.params} ? 'lane')`,
            ),
          );
        jobsChanged = true;
      }
      settingsChanged = true;
      break;
    }
    case 'channel.update':
    case 'channel.delete': {
      const ch = await channel(cmd.channelId);
      if (ch.revision !== BigInt(cmd.expectedRevision)) fail('REVISION_CONFLICT');
      revision = ch.revision + 1n;
      resourceId = ch.id;
      catalogChanged = true;
      if (cmd.action === 'channel.delete') {
        const [child] = await tx
          .select({ id: videos.id })
          .from(videos)
          .where(and(eq(videos.theater, row.theater), eq(videos.channelId, ch.id)))
          .limit(1);
        if (child) fail('RESOURCE_CHANNEL_NOT_EMPTY');
        await tx.insert(resourceRemovals).values({
          theater: row.theater,
          kind: 'channel',
          resourceHash: resourceHash(ch.id),
          priorState: ch.state,
          priorRevision: ch.revision,
        });
        await cancelChannel(ch.id, true);
        await tx
          .delete(channels)
          .where(and(eq(channels.theater, row.theater), eq(channels.id, ch.id)));
      } else {
        const resume = cmd.state === 'active' && ch.state !== 'active';
        if (resume && ch.sourceBlocked) fail('RESOURCE_CHANNEL_PAUSED');
        if (resume) await capacity();
        await tx
          .update(channels)
          .set({
            state: cmd.state,
            revision,
            ...(resume
              ? {
                  nextScanAt: sql`now()`,
                  backfillPending:
                    ch.backfillPending ||
                    !ch.lastScanAt ||
                    Date.parse(ch.lastScanAt) < Date.now() - 3 * 86400000,
                }
              : {}),
          })
          .where(and(eq(channels.theater, row.theater), eq(channels.id, ch.id)));
        if (cmd.state !== 'active') await cancelChannel(ch.id);
        if (resume && row.config.enabled && row.encryptedCredential) {
          const jobs = await enqueueDueScans(tx, row, ch.id);
          jobsChanged ||= jobs.length > 0;
        }
      }
      break;
    }
    case 'video.delete': {
      const [v] = await tx
        .select()
        .from(videos)
        .where(and(eq(videos.theater, row.theater), eq(videos.id, cmd.videoId)))
        .for('update');
      if (!v) fail('RESOURCE_NOT_FOUND', 404);
      if (v.revision !== BigInt(cmd.expectedRevision)) fail('REVISION_CONFLICT');
      resourceId = v.id;
      revision = v.revision + 1n;
      catalogChanged = true;
      const hash = resourceHash(v.id);
      const [oldDecision] = await tx
        .select()
        .from(resourceDecisions)
        .where(
          and(eq(resourceDecisions.theater, row.theater), eq(resourceDecisions.resourceHash, hash)),
        );
      const samples = await tx
        .select({ observedAt: observations.observedAt, viewCount: observations.viewCount })
        .from(observations)
        .where(and(eq(observations.theater, row.theater), eq(observations.videoId, v.id)))
        .orderBy(asc(observations.observedAt));
      // Preserve the original deadline even for rows from before the history backfill.
      await tx
        .insert(discoveries)
        .values({
          theater: row.theater,
          videoId: v.id,
          firstSeenAt: v.createdAt,
          firstIngestedAt: v.createdAt,
        })
        .onConflictDoUpdate({
          target: [discoveries.theater, discoveries.videoId],
          set: {
            firstIngestedAt: sql`least(${discoveries.firstIngestedAt}, excluded.first_ingested_at)`,
          },
        });
      const receipt = {
        kind: 'video' as const,
        resourceHash: hash,
        priorRevision: v.revision,
        priorState: v.state,
        decision: oldDecision
          ? { state: oldDecision.state, updatedAt: new Date(oldDecision.updatedAt).toISOString() }
          : null,
        observations: samples.length
          ? samples.map((r) => ({ ...r, observedAt: new Date(r.observedAt).toISOString() }))
          : null,
      };
      await tx.insert(resourceRemovals).values({ ...receipt, theater: row.theater });
      await tx
        .delete(resourceDecisions)
        .where(
          and(eq(resourceDecisions.theater, row.theater), eq(resourceDecisions.resourceHash, hash)),
        );
      await tx.delete(videos).where(and(eq(videos.theater, row.theater), eq(videos.id, v.id)));
      break;
    }
    case 'job.cancel':
    case 'job.retry': {
      const scopes =
        cmd.theater === 'global' ? (['global'] as const) : ([row.theater, 'global'] as const);
      const [job] = await tx
        .select()
        .from(resourceJobs)
        .where(and(inArray(resourceJobs.theater, [...scopes]), eq(resourceJobs.id, cmd.jobId)))
        .for('update');
      if (!job) fail('RESOURCE_NOT_FOUND', 404);
      const jobParams = job.params as Params;
      resourceId = job.id;
      if (job.theater === 'global') globalJobsChanged = true;
      else jobsChanged = true;
      if (cmd.action === 'job.retry') {
        if (job.kind === 'test') {
          if (!row.encryptedCredential || !vault) fail('RESOURCE_CREDENTIAL_REQUIRED');
          validationAvailable();
        } else {
          requireAcquisition();
        }
        if (
          job.errorCode === 'RESOURCE_POLICY_CHANGED' ||
          job.errorCode === 'RESOURCE_REQUEST_OUTCOME_UNKNOWN'
        )
          fail('RESOURCE_POLICY_CHANGED');
        if (job.kind === 'refresh' && jobParams.purpose !== 'statistics-refresh')
          fail('RESOURCE_POLICY_CHANGED');
        if (jobParams.purpose === 'statistics-refresh' && jobParams.quotaDate !== quotaDay())
          fail('RESOURCE_STATISTICS_DAY_CLOSED');
        if (job.errorCode === 'RESOURCE_CHANNEL_PAUSED') fail('RESOURCE_CHANNEL_PAUSED');
        if (!['failed', 'cancelled', 'waiting_quota'].includes(job.state))
          fail('RESOURCE_JOB_BUSY');
        const targetChannel =
          jobParams.channelId ??
          jobParams.seedChannelId ??
          (jobParams.inputs?.length === 1 && jobParams.inputs[0].kind === 'channel'
            ? jobParams.inputs[0].id
            : undefined);
        if (targetChannel && job.theater !== 'global') {
          const [ch] = await tx
            .select({ state: channels.state, sourceBlocked: channels.sourceBlocked })
            .from(channels)
            .where(and(eq(channels.theater, row.theater), eq(channels.id, targetChannel)))
            .for('update');
          if (
            ((job.kind === 'sync' || Boolean(jobParams.seedChannelId)) && ch?.state !== 'active') ||
            (ch && (ch.sourceBlocked || ch.state !== 'active'))
          )
            fail('RESOURCE_CHANNEL_PAUSED');
        }
        if (blockers(job.kind, jobParams).length) fail('RESOURCE_CIRCUIT_OPEN');
        if (job.kind === 'sync' && jobParams.channelId && job.theater !== 'global') {
          const existing = await findActiveChannelSync(
            tx,
            row.theater,
            jobParams.channelId,
            job.id,
          );
          if (existing) {
            resourceId = existing.id;
            break;
          }
        } else if (job.kind === 'discovery' && job.theater !== 'global') {
          const purpose = jobParams.purpose ?? '';
          const [existing] = await tx
            .select({ id: resourceJobs.id, params: resourceJobs.params })
            .from(resourceJobs)
            .where(
              and(
                eq(resourceJobs.theater, row.theater),
                active,
                eq(resourceJobs.kind, 'discovery'),
                ne(resourceJobs.id, job.id),
                purpose === 'scheduled-discovery-v2'
                  ? sql`${resourceJobs.params}->>'purpose'='scheduled-discovery-v2'`
                  : purpose === 'channel-explore'
                    ? sql`${resourceJobs.params}->>'purpose'='channel-explore' and ${resourceJobs.params}->>'seedChannelId'=${jobParams.seedChannelId ?? ''}`
                    : sql`coalesce(${resourceJobs.params}->>'purpose','') not in ('scheduled-discovery-v2','channel-explore')`,
              ),
            )
            .orderBy(asc(resourceJobs.createdAt), asc(resourceJobs.id))
            .limit(1);
          if (existing) {
            if (!purpose && jobParams.continuous && !(existing.params as Params).continuous)
              fail('RESOURCE_DISCOVERY_BUSY');
            resourceId = existing.id;
            break;
          }
        } else {
          const op = identity(job.kind, jobParams, job.cursor).operation;
          const peers = await tx
            .select({
              id: resourceJobs.id,
              params: resourceJobs.params,
              cursor: resourceJobs.cursor,
            })
            .from(resourceJobs)
            .where(
              and(
                eq(resourceJobs.theater, job.theater),
                active,
                eq(resourceJobs.kind, job.kind),
                ne(resourceJobs.id, job.id),
              ),
            )
            .orderBy(asc(resourceJobs.createdAt), asc(resourceJobs.id));
          const existing = peers.find(
            (p) =>
              identity(job.kind, p.params as Params, p.cursor).operation === op &&
              (job.kind !== 'refresh' ||
                (p.params.failureId === jobParams.failureId &&
                  p.params.quotaDate === jobParams.quotaDate)),
          );
          if (existing) {
            resourceId = existing.id;
            break;
          }
        }
        let nextState: 'queued' | 'waiting_quota' = 'queued';
        if (
          job.kind === 'sync' &&
          job.theater !== 'global' &&
          jobParams.channelId &&
          (jobParams.lane ?? job.cursor.phase ?? 'latest') !== 'popular'
        ) {
          const [{ n }] = await tx
            .select({ n: count() })
            .from(resourceJobs)
            .where(
              and(
                eq(resourceJobs.theater, row.theater),
                eq(resourceJobs.kind, 'sync'),
                inArray(resourceJobs.state, ['queued', 'running']),
              ),
            );
          if (
            n >= 24 ||
            allowance(
              await dailyBudget(tx, quotaDay()),
              row.config.dataBudget,
              'data',
              row.theater,
              false,
            ).error
          )
            nextState = 'waiting_quota';
        }
        await tx
          .update(resourceJobs)
          .set({
            state: nextState,
            errorCode: null,
            nextAttemptAt: sql`now()`,
            updatedAt: sql`now()`,
          })
          .where(and(eq(resourceJobs.theater, job.theater), eq(resourceJobs.id, job.id)));
      } else {
        if (!activeStates.some((s) => s === job.state)) fail('RESOURCE_JOB_FINISHED');
        await tx
          .update(resourceJobs)
          .set({ state: 'cancelled', leaseOwner: null, leaseUntil: null, updatedAt: sql`now()` })
          .where(and(eq(resourceJobs.theater, job.theater), eq(resourceJobs.id, job.id)));
        const probe = state.failureCircuits?.[String(job.params.failureId)];
        if (job.params.purpose === 'failure-probe' && probe?.probeJobId === job.id) {
          probe.probeJobId = null;
          // An in-flight upstream call can still finish after cancellation. Let its lease expire.
          await saveDiscoveryState(tx, row);
          if (probe.scope === 'endpoint')
            await tx.update(resourceCache).set({
              jobsVersion: sql`${resourceCache.jobsVersion}+1`,
              settingsVersion: sql`${resourceCache.settingsVersion}+1`,
            });
        }
      }
      break;
    }
    case 'failure.probe': {
      requireAcquisition();
      const e = state.failureCircuits?.[cmd.failureId];
      if (!e || e.phase === 'closed') fail('RESOURCE_FAILURE_NOT_FOUND', 404);
      if (['credential', 'quota', 'input', 'rejected'].includes(e.category))
        fail('RESOURCE_CREDENTIAL_VALIDATION_REQUIRED');
      if (e.scope === 'endpoint') {
        const plan = await activeEndpointProbe(tx, row, e, await dailyBudget(tx, quotaDay()));
        if (plan.reusable) {
          if (e.probeJobId !== plan.reusable.id) {
            e.probeJobId = plan.reusable.id;
            await saveDiscoveryState(tx, row);
          }
          resourceId = plan.reusable.id;
          break;
        }
        if (!(await probeEligibility(tx, row)).has(e.id)) fail('RESOURCE_PROBE_COOLDOWN', 429);
        await replaceEndpointProbes(tx, plan);
        resourceId = await enqueue('refresh', { purpose: 'failure-probe', failureId: e.id });
        e.probeJobId = resourceId;
        (state.endpointManual ??= {})[e.id] = Date.now();
        await saveDiscoveryState(tx, row);
        await tx.update(resourceCache).set({
          jobsVersion: sql`${resourceCache.jobsVersion}+1`,
          settingsVersion: sql`${resourceCache.settingsVersion}+1`,
        });
        break;
      }
      if (e.probeJobId) {
        const [running] = await tx
          .select({ id: resourceJobs.id })
          .from(resourceJobs)
          .where(
            and(eq(resourceJobs.theater, row.theater), eq(resourceJobs.id, e.probeJobId), active),
          );
        if (running) {
          resourceId = running.id;
          break;
        }
      }
      if (!(await probeEligibility(tx, row)).has(e.id)) fail('RESOURCE_PROBE_COOLDOWN', 429);
      resourceId = await enqueue('refresh', {
        purpose: 'failure-probe',
        failureId: e.id,
        ...(e.channelId ? { channelId: e.channelId } : {}),
      });
      row.discoveryState = {
        ...state,
        failureManual: { ...state.failureManual, [e.channelId ?? e.id]: Date.now() },
        failureCircuits: { ...state.failureCircuits, [e.id]: { ...e, probeJobId: resourceId } },
      };
      await saveDiscoveryState(tx, row);
      break;
    }
    case 'test':
      if (!row.encryptedCredential || !vault) fail('RESOURCE_CREDENTIAL_REQUIRED');
      validationAvailable();
      resourceId = await enqueue('test', { videoId: cmd.videoId });
      break;
    default: {
      requireAcquisition();
      if (
        'channelId' in cmd &&
        typeof cmd.channelId === 'string' &&
        deniedChannel(row.config, cmd.channelId)
      )
        fail('RESOURCE_CHANNEL_PAUSED');
      if (cmd.action === 'channel.explore' && cmd.queries.some((q) => targetedQuery(row.config, q)))
        fail('RESOURCE_POLICY_CHANGED');
      switch (cmd.action) {
        case 'search':
          if (targetedQuery(row.config, cmd.query)) fail('RESOURCE_POLICY_CHANGED');
          resourceId = await enqueue('search', {
            query: cmd.query,
            regionCode: regionsFor([cmd.query])?.[0],
            ...(cmd.target ? { target: cmd.target } : {}),
            ...(cmd.forceRefresh ? { forceRefresh: true } : {}),
          });
          break;
        case 'import':
          resourceId = await enqueue('import', {
            inputs: cmd.links.map(parseInput),
            ...(cmd.forceRefresh ? { forceRefresh: true } : {}),
          });
          break;
        case 'channel.preview':
        case 'channel.collect': {
          if (cmd.action === 'channel.collect') {
            const [ch] = await tx
              .select({
                id: channels.id,
                state: channels.state,
                sourceBlocked: channels.sourceBlocked,
              })
              .from(channels)
              .where(and(eq(channels.theater, row.theater), eq(channels.id, cmd.channelId)))
              .for('update');
            if (ch && (ch.sourceBlocked || ch.state !== 'active')) fail('RESOURCE_CHANNEL_PAUSED');
            if (ch) {
              if (
                blockers('sync', {
                  channelId: ch.id,
                  ...(automation.enabled ? { lane: 'latest' } : {}),
                }).length
              )
                fail('RESOURCE_CIRCUIT_OPEN');
              const activeSync = await findActiveChannelSync(tx, row.theater, ch.id);
              if (activeSync) {
                resourceId = activeSync.id;
                break;
              }
              if (!cmd.forceRefresh) {
                const [succeeded] = await tx
                  .select({ id: resourceJobs.id })
                  .from(resourceJobs)
                  .where(
                    and(
                      eq(resourceJobs.theater, row.theater),
                      eq(resourceJobs.kind, 'sync'),
                      eq(resourceJobs.state, 'succeeded'),
                      sql`${resourceJobs.params}->>'channelId'=${ch.id}`,
                    ),
                  )
                  .orderBy(desc(resourceJobs.createdAt), asc(resourceJobs.id))
                  .limit(1);
                if (succeeded) {
                  resourceId = succeeded.id;
                  break;
                }
              } else {
                resourceId = await enqueueBoundedChannelSync(tx, row, ch.id);
                jobsChanged = true;
                break;
              }
            }
          }
          resourceId = await enqueue('import', {
            inputs: [{ kind: 'channel', id: cmd.channelId }],
            purpose: cmd.action.replace('.', '-'),
            ...(cmd.forceRefresh ? { forceRefresh: true } : {}),
          });
          break;
        }
        case 'sync':
        case 'channel.explore': {
          if (cmd.action === 'channel.explore' && !automation.enabled)
            fail('RESOURCE_AUTOMATION_DISABLED');
          const ch = await channel(cmd.channelId);
          if (ch.sourceBlocked || ch.state !== 'active') fail('RESOURCE_CHANNEL_PAUSED');
          if (cmd.action === 'sync') {
            if (
              blockers('sync', {
                channelId: ch.id,
                ...(automation.enabled ? { lane: 'latest' } : {}),
              }).length
            )
              fail('RESOURCE_CIRCUIT_OPEN');
            const activeSync = await findActiveChannelSync(tx, row.theater, ch.id);
            if (activeSync) {
              resourceId = activeSync.id;
              break;
            }
          }
          resourceId =
            cmd.action === 'sync'
              ? await enqueue('sync', {
                  channelId: ch.id,
                  ...(automation.enabled ? { lane: 'latest' } : {}),
                })
              : await enqueue('discovery', {
                  purpose: 'channel-explore',
                  seedChannelId: ch.id,
                  queries: cmd.queries,
                  searchRegions: regionsFor(cmd.queries),
                });
          break;
        }
        case 'discovery.run': {
          const qs = row.config.queries.filter((q) => !targetedQuery(row.config, q));
          if (!qs.length) fail('RESOURCE_DISCOVERY_QUERIES_REQUIRED');
          if (!cmd.continuous) await capacity();
          const [prior] = await tx
            .select()
            .from(resourceJobs)
            .where(
              and(
                eq(resourceJobs.theater, row.theater),
                active,
                eq(resourceJobs.kind, 'discovery'),
                sql`${resourceJobs.params}->>'purpose' is distinct from 'scheduled-discovery-v2'`,
              ),
            )
            .orderBy(asc(resourceJobs.createdAt), asc(resourceJobs.id))
            .limit(1);
          if (prior) {
            if (cmd.continuous && !prior.params.continuous) fail('RESOURCE_DISCOVERY_BUSY');
            resourceId = prior.id;
            break;
          }
          const start = Math.floor(Date.now() / 86400000) % qs.length;
          let queries = [...qs.slice(start), ...qs.slice(0, start)];
          if (cmd.continuous) {
            const buckets = new Map<string, string[]>(),
              rules = row.rules.map((r) => ({
                ...r,
                minDuration: null,
                maxDuration: null,
                minViews: null,
              }));
            for (const query of new Set(queries)) {
              const genres = new Set(
                matchRules(
                  { title: query, description: '', durationSeconds: null, viewCount: null },
                  rules,
                ).map((r) => r.genre),
              );
              const key = genres.size === 1 ? [...genres][0] : 'other';
              const bucket = buckets.get(key) ?? [];
              bucket.push(query);
              buckets.set(key, bucket);
            }
            queries = [];
            while ([...buckets.values()].some((b) => b.length))
              for (const bucket of buckets.values())
                if (bucket.length) queries.push(bucket.shift()!);
          }
          resourceId = await enqueue('discovery', {
            queries,
            searchRegions: regionsFor(queries),
            ...(cmd.continuous ? { continuous: true } : {}),
          });
          await tx
            .update(resourceSettings)
            .set({ lastDiscoveryAt: sql`now()` })
            .where(eq(resourceSettings.theater, row.theater));
          break;
        }
      }
    }
  }
  jobsChanged ||= queue.changed;
  if (globalJobsChanged || cmd.theater === 'global') {
    if (catalogChanged || jobsChanged || globalJobsChanged || settingsChanged)
      await tx.update(resourceCache).set({
        ...(catalogChanged ? { catalogVersion: sql`${resourceCache.catalogVersion}+1` } : {}),
        ...(jobsChanged || globalJobsChanged
          ? { jobsVersion: sql`${resourceCache.jobsVersion}+1` }
          : {}),
        ...(settingsChanged ? { settingsVersion: sql`${resourceCache.settingsVersion}+1` } : {}),
      });
  } else if (catalogChanged || jobsChanged || settingsChanged)
    await tx
      .update(resourceCache)
      .set({
        ...(catalogChanged ? { catalogVersion: sql`${resourceCache.catalogVersion}+1` } : {}),
        ...(jobsChanged ? { jobsVersion: sql`${resourceCache.jobsVersion}+1` } : {}),
        ...(settingsChanged ? { settingsVersion: sql`${resourceCache.settingsVersion}+1` } : {}),
      })
      .where(eq(resourceCache.theater, row.theater));
  return { revision, resourceId };
}
