import { activeEnglishScanHours } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { dailyBudget, allowance } from './quota.ts';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  lte,
  ne,
  notExists,
  notInArray,
  sql,
} from 'drizzle-orm';
import type { Tx } from '../../db/client.ts';
import { channels, resourceJobs } from '../../db/schema/resources.ts';
import {
  activeJobs,
  canTrialEndpoint,
  quotaBlocks,
  policy,
  quotaDay,
  type Settings,
} from './policy.ts';

export function scanHours(
  theater: Settings['theater'],
  hours: number,
  quiet: number | ReturnType<typeof sql> | typeof channels.quietScans = channels.quietScans,
) {
  if (theater === 'en')
    return sql`case when ${channels.lastQualifiedAt} >= now()-interval '7 days'
    then ${activeEnglishScanHours(hours)}::int
    when ${quiet} >= 3 and coalesce(${channels.lastQualifiedAt},${channels.createdAt})<=now()-interval '14 days' then ${Math.max(hours, 72)}::int
    when ${quiet} >= 3 and ${channels.createdAt}<=now()-interval '3 days' then ${Math.max(hours, 48)}::int
    else ${hours}::int end`;
  return sql`case when ${channels.createdAt} <= now()-interval '7 days'
    and coalesce(${channels.lastQualifiedAt},'-infinity') < now()-interval '7 days' and ${quiet} >= 3
    then ${Math.min(720, hours * 3)}::int else ${hours}::int end`;
}

export const managedScan = sql`(${resourceJobs.kind}='sync' and ${resourceJobs.params} ? 'channelId' and coalesce(${resourceJobs.params}->>'lane',${resourceJobs.cursor}->>'phase','latest')<>'popular')`;

export async function findActiveChannelSync(
  tx: Tx,
  theater: Settings['theater'],
  channelId: string,
  excludeJobId?: string,
) {
  const [job] = await tx
    .select({ id: resourceJobs.id })
    .from(resourceJobs)
    .where(
      and(
        eq(resourceJobs.theater, theater),
        eq(resourceJobs.kind, 'sync'),
        activeJobs,
        sql`${resourceJobs.params}->>'channelId'=${channelId}`,
        excludeJobId ? ne(resourceJobs.id, excludeJobId) : undefined,
      ),
    )
    .orderBy(desc(resourceJobs.createdAt), asc(resourceJobs.id))
    .limit(1);
  return job ?? null;
}

export async function enqueueBoundedChannelSync(tx: Tx, settings: Settings, channelId: string) {
  const existing = await findActiveChannelSync(tx, settings.theater, channelId);
  if (existing) return existing.id;
  await tx
    .update(channels)
    .set({ nextScanAt: sql`now()` })
    .where(and(eq(channels.theater, settings.theater), eq(channels.id, channelId)));
  const [dispatched] = await enqueueDueScans(tx, settings, channelId);
  if (dispatched) return dispatched.id;
  const [deferred] = await tx
    .insert(resourceJobs)
    .values({
      theater: settings.theater,
      kind: 'sync',
      state: 'waiting_quota',
      params: { channelId, lane: 'latest' },
    })
    .returning({ id: resourceJobs.id });
  return deferred.id;
}

// All producers hold the shared coordination lock while checking room and enqueuing.
export async function enqueueDueScans(tx: Tx, settings: Settings, channelId?: string) {
  const theater = settings.theater;
  const faults = Object.values(policy(settings).failureCircuits ?? {}).filter(
    (f) => f.phase !== 'closed' && !canTrialEndpoint(f, theater),
  );
  if (
    faults.some(
      (f) =>
        f.scope === 'credential' ||
        quotaBlocks(f, 'playlistItems') ||
        (f.scope === 'endpoint' && ['videos', 'playlistItems', 'channels'].includes(f.method)),
    )
  )
    return [];
  const blocked = faults
    .filter((f) => f.scope !== 'quota')
    .flatMap((f) => [f.channelId, f.scope === 'channel' ? f.target : undefined])
    .filter((v): v is string => !!v);
  const playlists = faults.filter((f) => f.scope === 'playlist').map((f) => f.target);
  const scope = and(
    eq(resourceJobs.theater, theater),
    sql`${resourceJobs.kind}='sync'`,
    activeJobs,
  );
  const [{ n }] = await tx
    .select({ n: count() })
    .from(resourceJobs)
    .where(and(scope, sql`${resourceJobs.state} in ('queued','running')`));
  if (
    allowance(await dailyBudget(tx, quotaDay()), settings.config.dataBudget, 'data', theater, false)
      .error
  )
    return [];
  const slots = Math.min(channelId ? 1 : 16, 24 - n);
  if (slots <= 0) return [];
  const eligible = and(
    eq(channels.theater, theater),
    eq(channels.state, 'active'),
    eq(channels.sourceBlocked, false),
    blocked.length ? notInArray(channels.id, blocked) : undefined,
    playlists.length
      ? notInArray(sql`coalesce(${channels.metadata}->>'_uploads','')`, playlists)
      : undefined,
  );
  const waiting = channelId
    ? []
    : await tx
        .select({ id: resourceJobs.id, params: resourceJobs.params })
        .from(resourceJobs)
        .innerJoin(
          channels,
          and(eligible, sql`${resourceJobs.params}->>'channelId'=${channels.id}`),
        )
        .where(
          and(
            scope,
            managedScan,
            eq(resourceJobs.state, 'waiting_quota'),
            lte(resourceJobs.nextAttemptAt, sql`now()`),
          ),
        )
        .orderBy(resourceJobs.nextAttemptAt, resourceJobs.createdAt, resourceJobs.id)
        .limit(slots);
  if (waiting.length)
    await tx
      .update(resourceJobs)
      .set({ state: 'queued', errorCode: null, updatedAt: sql`now()` })
      .where(
        inArray(
          resourceJobs.id,
          waiting.map((job) => job.id),
        ),
      );
  if (waiting.length === slots) return waiting;
  const rows = await tx
    .select({ id: channels.id, backfill: channels.backfillPending, parent: channels.scanParentId })
    .from(channels)
    .where(
      and(
        eligible,
        lte(channels.nextScanAt, sql`now()`),
        channelId ? eq(channels.id, channelId) : undefined,
        notExists(
          tx
            .select({ id: resourceJobs.id })
            .from(resourceJobs)
            .where(and(scope, sql`${resourceJobs.params}->>'channelId'=${channels.id}`)),
        ),
      ),
    )
    .orderBy(channels.nextScanAt, channels.id)
    .limit(slots - waiting.length);
  if (!rows.length) return waiting;
  const jobs = await tx
    .insert(resourceJobs)
    .values(
      rows.map((r) => ({
        theater,
        kind: 'sync' as const,
        params: {
          channelId: r.id,
          lane: 'latest',
          ...(r.backfill ? { trigger: 'initial' } : {}),
          ...(r.parent ? { parentJobId: r.parent } : {}),
        },
      })),
    )
    .returning({ id: resourceJobs.id, params: resourceJobs.params });
  // A deferred child may be created after the parent job has already settled.
  if (!channelId)
    for (const job of jobs)
      if (typeof job.params.parentJobId === 'string') {
        await tx
          .update(resourceJobs)
          .set({
            counts: sql`jsonb_set(${resourceJobs.counts},'{relatedJobs}',coalesce(${resourceJobs.counts}->'relatedJobs','[]') || to_jsonb(${job.id}::text))`,
          })
          .where(
            and(eq(resourceJobs.theater, theater), eq(resourceJobs.id, job.params.parentJobId)),
          );
      }
  return [...waiting, ...jobs];
}
