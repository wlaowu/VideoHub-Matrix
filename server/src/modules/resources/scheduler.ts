import { allowance, dailyBudget, discoveryBudgetAvailable, subBudgetAvailable } from './quota.ts';
import { enqueueDueScans } from './channel-scans.ts';
import { discoveryPlan } from './discovery-plan.ts';
import { trimJobHistory } from './job-retention.ts';
import {
  channelCapacityReached,
  lockConnection,
  settingsFor,
  saveDiscoveryState,
  type Settings,
} from './theaters.ts';
import {
  and,
  eq,
  sql,
  inArray,
  or,
  count,
  desc,
  isNotNull,
  notInArray,
  notExists,
} from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { channels, resourceCache, resourceJobs } from '../../db/schema/resources.ts';
import { policy, quotaDay, quotaBlocks, activeJobs, hash, canTrialEndpoint } from './policy.ts';
import { statisticRows, statisticsId } from './acquisition-statistics.ts';

import { recoverExpired } from './acquisition-recovery.ts';
import {
  activeEndpointProbe,
  endpointAllowance,
  endpointSample,
  replaceEndpointProbes,
} from './endpoint-probes.ts';

// Called under lockConnection after waiting and due scans have taken their slots.
// Count carryovers against today's allowance even before their first new request.
async function enqueueRuleRescans(
  tx: Tx,
  settings: Settings,
  budget: Awaited<ReturnType<typeof dailyBudget>>,
) {
  const { theater, config } = settings;
  if (
    theater !== 'en' ||
    !subBudgetAvailable(budget, theater, 'rescan', config.dataBudget) ||
    allowance(budget, config.dataBudget, 'data', theater, false).error
  )
    return 0;
  const faults = Object.values(policy(settings).failureCircuits ?? {}).filter(
    (f) => f.phase !== 'closed' && !canTrialEndpoint(f, theater),
  );
  const blocked = faults
    .filter((f) => f.scope !== 'quota')
    .flatMap((f) => [f.channelId, f.scope === 'channel' ? f.target : undefined])
    .filter((id): id is string => !!id);
  const playlists = faults.filter((f) => f.scope === 'playlist').map((f) => f.target);
  const sync = and(eq(resourceJobs.theater, theater), sql`${resourceJobs.kind}='sync'`);
  const rows = await tx
    .select({ id: channels.id, revision: channels.ruleRescanRevision })
    .from(channels)
    .where(
      and(
        eq(channels.theater, theater),
        eq(channels.state, 'active'),
        eq(channels.sourceBlocked, false),
        isNotNull(channels.ruleRescanRevision),
        blocked.length ? notInArray(channels.id, blocked) : undefined,
        playlists.length
          ? notInArray(sql`coalesce(${channels.metadata}->>'_uploads','')`, playlists)
          : undefined,
        notExists(
          tx
            .select({ id: resourceJobs.id })
            .from(resourceJobs)
            .where(
              and(
                sync,
                sql`${resourceJobs.params}->>'channelId'=${channels.id}`,
                or(
                  activeJobs,
                  sql`${resourceJobs.state}='failed' and ${resourceJobs.params}->>'ruleRescanRevision'=${channels.ruleRescanRevision}::text`,
                ),
              ),
            ),
        ),
      ),
    )
    .orderBy(
      sql`${channels.lastQualifiedAt} desc nulls last`,
      desc(channels.fetchedAt),
      channels.id,
    )
    .limit(4);
  if (!rows.length) return 0;
  const [{ running }] = await tx
    .select({ running: count() })
    .from(resourceJobs)
    .where(and(sync, inArray(resourceJobs.state, ['queued', 'running'])));
  const [{ used }] = await tx
    .select({ used: count() })
    .from(resourceJobs)
    .where(
      and(
        sync,
        sql`${resourceJobs.params} @> '{"ruleRescan":true}'`,
        or(
          activeJobs,
          sql`${resourceJobs.updatedAt} >= (${budget.day}::date::timestamp at time zone 'America/Los_Angeles')`,
        ),
      ),
    );
  const slots = Math.min(24 - running, 20 - used);
  if (slots <= 0) return 0;
  const added = await tx
    .insert(resourceJobs)
    .values(
      rows.slice(0, slots).map((row) => ({
        theater,
        kind: 'sync' as const,
        params: {
          channelId: row.id,
          lane: 'latest',
          ruleRescan: true,
          ruleRescanRevision: String(row.revision),
        },
      })),
    )
    .returning({ id: resourceJobs.id });
  return added.length;
}

export async function scheduleResourceJobs(db: Db) {
  await db.execute(
    sql`delete from resource_library_quota where ctid in (select ctid from resource_library_quota where day < ${quotaDay()}::date-35 limit 200 for update skip locked)`,
  );
  for (const theater of ['zh', 'en'] as const) {
    await db.transaction(async (tx) => {
      const pruned = await tx.execute(sql`delete from resource_library_observations where ctid in (
        select ctid from resource_library_observations where theater=${theater} and observed_at<now()-interval '8 days' limit 500 for update skip locked)`);
      await tx.execute(sql`delete from resource_library_search_cache where ctid in (
        select ctid from resource_library_search_cache where theater=${theater} and (expires_at<=now() or (expires_at is null and lease_until<=now())) limit 100 for update skip locked)`);
      const trimmed = await trimJobHistory(tx, theater);
      if (pruned.rowCount || trimmed.rowCount)
        await tx
          .update(resourceCache)
          .set({
            ...(pruned.rowCount ? { catalogVersion: sql`${resourceCache.catalogVersion}+1` } : {}),
            ...(trimmed.rowCount ? { jobsVersion: sql`${resourceCache.jobsVersion}+1` } : {}),
          })
          .where(eq(resourceCache.theater, theater));
    });
    await db.transaction(async (tx) => {
      await lockConnection(tx);
      const s = await settingsFor(tx, theater);
      await recoverExpired(tx, s);
      const now = Date.now(),
        day = quotaDay(now),
        p = policy(s),
        cfg = s.config;
      const cancelled = await tx
        .update(resourceJobs)
        .set({
          state: 'cancelled',
          leaseOwner: null,
          leaseUntil: null,
          errorCode: 'RESOURCE_POLICY_CHANGED',
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(resourceJobs.theater, theater),
            activeJobs,
            eq(resourceJobs.kind, 'refresh'),
            sql`coalesce(${resourceJobs.params}->>'purpose','') not in ('statistics-refresh','failure-probe')`,
          ),
        )
        .returning({ id: resourceJobs.id });
      const closedStats = await tx
        .update(resourceJobs)
        .set({
          state: 'succeeded',
          errorCode: 'RESOURCE_STATISTICS_DAY_CLOSED',
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(resourceJobs.theater, theater),
            inArray(resourceJobs.state, ['queued', 'waiting_quota']),
            eq(resourceJobs.kind, 'refresh'),
            sql`${resourceJobs.params}->>'purpose'='statistics-refresh'`,
            sql`coalesce(${resourceJobs.params}->>'quotaDate','')<>${day}`,
            sql`not (${resourceJobs.cursor} ? 'requestTicket')`,
          ),
        )
        .returning({ id: resourceJobs.id });
      let dirty = cancelled.length + closedStats.length;
      if (cfg.enabled && s.encryptedCredential) {
        const owners = Object.values(p.failureCircuits ?? {}).map((f) => f.ownerJobId);
        const active = await tx
          .select({
            id: resourceJobs.id,
            kind: resourceJobs.kind,
            params: resourceJobs.params,
            state: resourceJobs.state,
            nextAttemptAt: resourceJobs.nextAttemptAt,
            leaseUntil: resourceJobs.leaseUntil,
          })
          .from(resourceJobs)
          .where(
            and(
              eq(resourceJobs.theater, theater),
              activeJobs,
              or(
                eq(resourceJobs.kind, 'discovery'),
                sql`${resourceJobs.params} ? 'failureId'`,
                owners.length ? inArray(resourceJobs.id, owners) : undefined,
              ),
            ),
          );
        const generation = hash(s.encryptedCredential.toString('base64'));
        const sharedBudget = await dailyBudget(tx, day);
        for (const f of Object.values(p.failureCircuits ?? {})) {
          if (
            f.credential !== generation ||
            (f.category === 'quota' && (f.nextProbeAt ?? Infinity) <= now)
          ) {
            f.phase = 'closed';
            continue;
          }
          const endpoint = f.scope === 'endpoint';
          if (!endpoint && (f.budgetContext?.theater ?? 'zh') !== theater) continue;
          if (f.phase === 'half_open' && (f.leaseUntil ?? 0) <= now) {
            f.phase = 'open';
            f.leaseOwner = undefined;
          }
          if (
            f.phase === 'closed' ||
            ['credential', 'quota', 'input', 'rejected'].includes(f.category) ||
            (f.nextProbeAt ?? Infinity) > now
          )
            continue;
          if (
            f.phase === 'backoff' &&
            active.some(
              (j) =>
                j.id === f.ownerJobId &&
                (!endpoint ||
                  (j.state === 'running'
                    ? Date.parse(j.leaseUntil ?? '') > now
                    : j.state === 'queued' && Date.parse(j.nextAttemptAt) <= now)),
            )
          )
            continue;
          if (endpoint) {
            if (f.retryAfterAt > now || endpointAllowance(sharedBudget, s, f).error) continue;
            const plan = await activeEndpointProbe(tx, s, f, sharedBudget);
            if (plan.reusable) {
              f.probeJobId = plan.reusable.id;
              continue;
            }
            if (
              (!plan.replace.length && (p.endpointManual?.[f.id] ?? 0) > now - 600000) ||
              !(await endpointSample(tx, s, f))
            )
              continue;
            await replaceEndpointProbes(tx, plan);
          } else if (active.some((j) => j.params.failureId === f.id)) continue;
          const [job] = await tx
            .insert(resourceJobs)
            .values({
              theater: theater,
              kind: 'refresh',
              params: {
                purpose: 'failure-probe',
                failureId: f.id,
                ...(!endpoint && f.channelId ? { channelId: f.channelId } : {}),
              },
            })
            .returning({ id: resourceJobs.id });
          f.probeJobId = job.id;
          if (endpoint)
            await tx.update(resourceCache).set({
              jobsVersion: sql`${resourceCache.jobsVersion}+1`,
              settingsVersion: sql`${resourceCache.settingsVersion}+1`,
            });
          dirty++;
        }
        const blocked = (method: string, channel?: string) =>
          Object.values(p.failureCircuits ?? {}).some(
            (f) =>
              f.phase !== 'closed' &&
              !canTrialEndpoint(f, theater, now) &&
              (f.scope === 'credential' ||
                quotaBlocks(f, method, now) ||
                (f.scope === 'endpoint' && (f.method === method || f.method === 'videos')) ||
                (channel && (f.channelId === channel || f.target === channel))),
          );
        const plan = discoveryPlan(s, now);
        if (
          plan.due &&
          !active.some((j) => j.kind === 'discovery') &&
          !blocked('search') &&
          !blocked('videos') &&
          discoveryBudgetAvailable(sharedBudget, s) &&
          !(await channelCapacityReached(tx, s))
        ) {
          const schedule = (p.schedule ??= {});
          if (schedule.fingerprint !== plan.fingerprint) delete schedule.nextLane;
          schedule.startedAt = plan.slotAt;
          schedule.fingerprint = plan.fingerprint;
          schedule.completed = Object.fromEntries(
            Object.entries(schedule.completed ?? {}).filter(([, at]) => at > now - 86400000),
          );
          await tx.insert(resourceJobs).values({
            theater: theater,
            kind: 'discovery',
            params: {
              purpose: 'scheduled-discovery-v2',
              continuous: true,
              queries: plan.queries,
              lanes: plan.lanes,
              planFingerprint: plan.fingerprint,
              slotAt: plan.slotAt,
              rulesVersion: String(s.rulesRevision),
            },
            cursor: { version: 2 },
          });
          dirty++;
        }
        dirty += (await enqueueDueScans(tx, s)).length;
        if (!blocked('playlistItems') && !blocked('channels'))
          dirty += await enqueueRuleRescans(tx, s, sharedBudget);
        if (
          cfg.dataBudget >= 20 &&
          !blocked('videos') &&
          (await statisticRows(tx, s.theater).limit(1)).length
        ) {
          const stats = await tx
            .insert(resourceJobs)
            .values({
              theater: theater,
              id: statisticsId(s.theater, day),
              kind: 'refresh',
              params: { purpose: 'statistics-refresh', quotaDate: day },
            })
            .onConflictDoNothing()
            .returning({ id: resourceJobs.id });
          dirty += stats.length;
        }
        await saveDiscoveryState(tx, s);
      }
      if (dirty)
        await tx
          .update(resourceCache)
          .set({ jobsVersion: sql`${resourceCache.jobsVersion}+1` })
          .where(eq(resourceCache.theater, theater));
    });
  }
}
