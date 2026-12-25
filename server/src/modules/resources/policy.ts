import { discoveryLimit } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { discoveryPlan, type DiscoverySchedule } from './discovery-plan.ts';
import {
  dailyBudget,
  allowance,
  discoveryBudgetAvailable,
  effectiveLimit,
  subBudgetAvailable,
  statisticsLimit,
  type SubBudget,
  type Bucket,
} from './quota.ts';
import {
  channelCapacityReached,
  lockConnection,
  settingsFor,
  saveDiscoveryState,
  type Settings,
} from './theaters.ts';
import { createHash } from 'node:crypto';
import { eq, inArray, sql, and, lte, gt } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { resourceJobs, resourceQuota, resourceCache, channels } from '../../db/schema/resources.ts';
import { openKey } from '../../infra/crypto.ts';
import { ProviderError, type Method, type Params, type FaultCategory } from './provider.ts';
import type { claimJob } from './jobs.ts';

export type Lease = NonNullable<Awaited<ReturnType<typeof claimJob>>>;
export type { Settings } from './theaters.ts';
export const activeStates = ['queued', 'running', 'waiting_quota'] as const;
export const activeJobs = inArray(resourceJobs.state, [...activeStates]);
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export const quotaDay = (at = Date.now()) => calendar.format(at);
export function nextDay(now = Date.now()) {
  let l = now,
    r = now + 26 * 3600000;
  const day = quotaDay(l);
  while (r - l > 1) {
    const mid = Math.floor((l + r) / 2);
    if (quotaDay(mid) === day) l = mid;
    else r = mid;
  }
  return r;
}
export class WorkError extends Error {
  nextAt?: number;
  faultId?: string;
  waitingBudget?: { bucket: Bucket; short: boolean };
  constructor(code: string, nextAt?: number, faultId?: string) {
    super(code);
    this.nextAt = nextAt;
    this.faultId = faultId;
  }
}
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const resourceHash = (id: string) => hash('resource-library:youtube:' + id);
export interface Fault {
  id: string;
  scope: string;
  target: string;
  category: FaultCategory;
  reason: string;
  count: number;
  phase: 'open' | 'backoff' | 'half_open' | 'closed';
  nextProbeAt: number | null;
  lastFailureAt: number;
  ownerJobId: string;
  probeJobId: string | null;
  method: Method;
  params: Params;
  channelId?: string;
  epoch?: number;
  credential: string;
  budgetContext: Lease['params'];
  retryAfterAt: number;
  leaseUntil?: number;
  leaseOwner?: string;
}
export interface Automation {
  enabled?: boolean;
  revision?: number;
  popularDay?: string;
  popularUsed?: number;
  popularChecks?: Record<string, number>;
  popularAttempts?: Record<string, number>;
}
export interface Policy {
  schedule?: DiscoverySchedule;
  automation?: Automation;
  discoveryBudget?: { day: string; used: number };
  requestBudget?: SubBudget;
  continuousBudget?: { day: string; search: number; data: number };
  endpointManual?: Record<string, number>;
  failureCircuits?: Record<string, Fault>;
  trackingStartedAt?: number;
  lastCredentialValidationAt?: number;
  validationGeneration?: string;
  queries?: Record<string, { since: number; pageToken: string | null }>;
}
export const policy = (row: Settings) => row.discoveryState as Policy;
export async function lockLease(tx: Tx, j: Lease) {
  await lockConnection(tx);
  const settings = await settingsFor(tx, j.theater === 'global' ? 'zh' : j.theater);
  const [job] = await tx
    .select()
    .from(resourceJobs)
    .where(
      and(
        eq(resourceJobs.id, j.id),
        eq(resourceJobs.state, 'running'),
        eq(resourceJobs.leaseOwner, j.leaseOwner),
        gt(resourceJobs.leaseUntil, sql`clock_timestamp()`),
      ),
    )
    .for('update');
  if (!job) throw new WorkError('RESOURCE_JOB_CANCELLED');
  return { settings, job };
}
export async function checkReady(tx: Tx, settings: Settings, j: Lease, credential: Buffer | null) {
  if (!settings.encryptedCredential || !credential)
    throw new WorkError('RESOURCE_CREDENTIAL_REQUIRED');
  if (!settings.encryptedCredential.equals(credential))
    throw new WorkError('RESOURCE_CREDENTIAL_CHANGED');
  if (!settings.config.enabled && j.kind !== 'test') throw new WorkError('RESOURCE_DISABLED');
  if (
    j.params.purpose === 'failure-probe' &&
    policy(settings).failureCircuits?.[String(j.params.failureId)]?.scope === 'endpoint'
  )
    return;
  const id = j.params.channelId ?? j.params.seedChannelId;
  if (typeof id === 'string') {
    const [channel] = await tx
      .select({ state: channels.state })
      .from(channels)
      .where(and(eq(channels.theater, settings.theater), eq(channels.id, id)))
      .for('update');
    if ((channel || j.params.purpose !== 'failure-probe') && channel?.state !== 'active')
      throw new WorkError('RESOURCE_CHANNEL_PAUSED');
  }
}
function retryTime(category: FaultCategory, count: number, now: number, missingPlaylist: boolean) {
  const delays = missingPlaylist
    ? [1440, 2880, 10080, 20160, 43200]
    : category === 'source'
      ? [1440, 2880, 10080]
      : [2, 5, 15, 30, 60];
  const base = 60000 * delays[Math.min(count - 1, delays.length - 1)];
  const delayed = base + Math.floor(base * 0.1 * Math.random());
  return now + (category === 'transient' ? Math.min(delayed, 60 * 60000) : delayed);
}
export type Ticket = {
  method: Method;
  params: Params;
  generation: string;
  epochs: Record<string, number>;
};
// Unknown and legacy project faults remain conservative across both theaters.
export function quotaBlocks(f: Fault, method: string, now = Date.now()) {
  if (f.scope !== 'quota' || f.phase === 'closed' || (f.nextProbeAt ?? Infinity) <= now)
    return false;
  if (f.target === 'youtube-search') return method === 'search';
  if (f.target === 'youtube-data') return method !== 'search';
  return true;
}
function affected(f: Fault, method: Method, params: Params, j: Lease) {
  if (f.scope === 'credential') return true;
  if (f.scope === 'quota') return quotaBlocks(f, method);
  if (f.scope === 'endpoint') return f.method === method;
  if (f.scope === 'operation') return f.target === hash(JSON.stringify([j.kind, j.params]));
  if (f.scope === 'channel')
    return (
      [j.params.channelId, params.channelId, params.id, params.forHandle].includes(f.target) ||
      params.playlistId === 'UU' + f.target.slice(2)
    );
  if (f.scope === 'playlist') return params.playlistId === f.target;
  return method === 'videos' && String(params.id).split(',').includes(f.target);
}
// A due shared endpoint can recover using real work in the other theater,
// even when the theater that observed the outage has since been disabled.
export function canTrialEndpoint(fault: Fault, theater: Settings['theater'], now = Date.now()) {
  return (
    fault.scope === 'endpoint' &&
    !fault.probeJobId &&
    (fault.budgetContext?.theater ?? 'zh') !== theater &&
    (fault.nextProbeAt ?? Infinity) <= now &&
    (fault.leaseUntil ?? 0) <= now
  );
}
export function recordFault(
  s: Settings,
  j: Pick<Lease, 'id' | 'kind' | 'params'>,
  error: ProviderError,
  ticket?: Ticket,
) {
  const p = policy(s),
    now = Date.now(),
    { category, method, params } = error;
  const scope = {
    credential: 'credential',
    quota: 'quota',
    transient: 'endpoint',
    input: 'operation',
    rejected: 'operation',
    source: method === 'playlistItems' ? 'playlist' : method === 'channels' ? 'channel' : 'video',
  }[category];
  const target = String(
    {
      credential: 'youtube',
      quota: error.quotaBucket ? 'youtube-' + error.quotaBucket : 'youtube-project',
      endpoint: method,
      playlist: params.playlistId,
      channel: params.id ?? params.forHandle,
      video: params.id,
      operation: hash(JSON.stringify([j.kind, j.params])),
    }[scope],
  );
  const id = hash(
      JSON.stringify([
        'youtube-failure-v1',
        ...(s.theater === 'en' && !['credential', 'quota', 'endpoint'].includes(scope)
          ? ['en']
          : []),
        scope,
        target,
      ]),
    ),
    circuits = (p.failureCircuits ??= {});
  const previous = circuits[id],
    probe = j.params.purpose === 'failure-probe';
  if (ticket && (previous?.epoch ?? 0) !== (ticket.epochs[id] ?? 0)) return null;
  const count =
    (previous?.phase !== 'closed' &&
    previous?.credential === hash(s.encryptedCredential!.toString('base64'))
      ? previous.count
      : 0) + 1;
  const nextProbeAt =
    category === 'quota'
      ? Math.max(nextDay(), error.retryAfter)
      : ['credential', 'input', 'rejected'].includes(category)
        ? null
        : Math.max(
            error.retryAfter,
            retryTime(
              category,
              count,
              now,
              scope === 'playlist' && error.reason === 'playlistNotFound',
            ),
          );
  const fault: Fault = {
    id,
    scope,
    target,
    category,
    method,
    params,
    reason: error.reason,
    count,
    nextProbeAt,
    phase: category === 'transient' && count < 3 ? 'backoff' : 'open',
    lastFailureAt: now,
    epoch: (previous?.epoch ?? 0) + 1,
    ownerJobId: probe && previous ? previous.ownerJobId : j.id,
    probeJobId: null,
    credential: hash(s.encryptedCredential!.toString('base64')),
    budgetContext:
      probe && previous
        ? previous.budgetContext
        : { kind: j.kind, ...j.params, theater: s.theater },
    retryAfterAt: error.retryAfter,
    channelId:
      scope === 'quota'
        ? undefined
        : typeof j.params.channelId === 'string'
          ? j.params.channelId
          : typeof params.playlistId === 'string' && params.playlistId.startsWith('UU')
            ? 'UC' + params.playlistId.slice(2)
            : method === 'channels' && typeof params.id === 'string' && !params.id.includes(',')
              ? params.id
              : undefined,
  };
  circuits[id] = fault;
  return fault;
}
export async function reserve(
  db: Db,
  j: Lease,
  credential: Buffer | null,
  vault: Buffer,
  method: Method,
  params: Params,
) {
  return db.transaction(async (tx) => {
    const { settings, job } = await lockLease(tx, j);
    await checkReady(tx, settings, j, credential);
    const p = policy(settings),
      cfg = settings.config,
      bucket = method === 'search' ? 'search' : 'data',
      limit = effectiveLimit(cfg, bucket);
    const day = quotaDay(),
      now = Date.now(),
      generation = hash(credential!.toString('base64'));
    const probe =
      j.params.purpose === 'failure-probe'
        ? p.failureCircuits?.[String(j.params.failureId)]
        : undefined;
    if (
      j.params.purpose === 'failure-probe' &&
      (!probe ||
        probe.phase === 'closed' ||
        probe.credential !== generation ||
        (probe.probeJobId && probe.probeJobId !== j.id))
    )
      throw new WorkError('RESOURCE_FAILURE_NOT_FOUND');
    const endpointProbe = probe?.scope === 'endpoint';
    if (endpointProbe && probe.method !== method) throw new WorkError('RESOURCE_POLICY_CHANGED');
    let endpointTrial = false;
    for (const f of Object.values(p.failureCircuits ?? {})) {
      const explicit = j.params.purpose === 'failure-probe' && j.params.failureId === f.id;
      if (f.category === 'quota' && f.nextProbeAt !== null && f.nextProbeAt <= now) {
        f.phase = 'closed';
        continue;
      }
      if (
        f.phase === 'closed' ||
        f.credential !== generation ||
        !(explicit || affected(f, method, params, j))
      )
        continue;
      const ownsRetry =
        f.phase === 'backoff' &&
        f.ownerJobId === j.id &&
        (f.scope !== 'endpoint' || !f.probeJobId) &&
        (f.nextProbeAt ?? Infinity) <= now;
      const validate =
        j.kind === 'test' &&
        (f.category === 'credential' ||
          (f.scope === 'endpoint' && f.method === method && (f.nextProbeAt ?? Infinity) <= now));
      const leased =
        f.phase === 'half_open' && (f.leaseUntil ?? 0) > now && f.leaseOwner !== j.leaseOwner;
      if (
        leased ||
        !(
          ownsRetry ||
          canTrialEndpoint(f, settings.theater, now) ||
          validate ||
          (explicit && (!f.probeJobId || f.probeJobId === j.id) && f.retryAfterAt <= now)
        )
      )
        throw new WorkError(
          'RESOURCE_CIRCUIT_OPEN',
          Math.max(now + 60000, f.nextProbeAt ?? now + 3600000),
          f.id,
        );
      f.phase = 'half_open';
      f.leaseOwner = j.leaseOwner;
      f.leaseUntil = Date.parse(job.leaseUntil!);
      endpointTrial ||= f.scope === 'endpoint';
    }
    if (j.kind === 'test') {
      if (
        p.validationGeneration === generation &&
        (p.lastCredentialValidationAt ?? 0) > now - 60000
      )
        throw new WorkError(
          'RESOURCE_PROBE_COOLDOWN',
          (p.lastCredentialValidationAt ?? now) + 60000,
        );
      p.lastCredentialValidationAt = now;
      p.validationGeneration = generation;
    }
    const context = (!endpointProbe && probe?.budgetContext) || { ...j.params, kind: j.kind };
    const scope = context.kind === 'test' ? 'global' : j.theater;
    const short =
      context.kind === 'test' || context.kind === 'search' || context.purpose === 'channel-preview';
    const available = await dailyBudget(
      tx,
      day,
      context.ruleRescan === true || context.purpose === 'statistics-refresh',
    );
    if (context.purpose === 'scheduled-discovery-v2' && bucket === 'search') {
      if (await channelCapacityReached(tx, settings))
        throw new WorkError('RESOURCE_CHANNEL_CAPACITY', now + 60000);
      const dataLimit = effectiveLimit(cfg, 'data');
      const data = allowance(available, dataLimit, 'data', scope, false);
      if (data.error) {
        const error = new WorkError(data.error, nextDay());
        error.waitingBudget = { bucket: 'data', short: false };
        throw error;
      }
      if (
        p.continuousBudget?.day === day &&
        p.continuousBudget.data >= discoveryLimit(settings.theater, 'data', dataLimit)
      )
        throw new WorkError('RESOURCE_DISCOVERY_DAILY_LIMIT', nextDay());
    }
    const budget = allowance(available, limit, bucket, scope, short);
    if (budget.error) {
      const error = new WorkError(budget.error, nextDay());
      error.waitingBudget = { bucket, short };
      throw error;
    }
    const interactive = budget.interactive;
    if (context.continuous) {
      const ledger =
        p.continuousBudget?.day === day ? p.continuousBudget : { day, search: 0, data: 0 };
      if (ledger[bucket] >= discoveryLimit(settings.theater, bucket, limit))
        throw new WorkError('RESOURCE_DISCOVERY_DAILY_LIMIT', nextDay());
      ledger[bucket]++;
      p.continuousBudget = ledger;
    }
    if (bucket === 'search') {
      const used = p.discoveryBudget?.day === day ? p.discoveryBudget.used : 0;
      if (context.kind === 'discovery') p.discoveryBudget = { day, used: used + 1 };
      else if (
        !endpointProbe &&
        !interactive &&
        budget.total >= limit - Math.max(0, cfg.discoverySearchReserve - used)
      ) {
        const [pending] = await tx
          .select({ id: resourceJobs.id })
          .from(resourceJobs)
          .where(
            and(
              eq(resourceJobs.theater, settings.theater),
              activeJobs,
              eq(resourceJobs.kind, 'discovery'),
              lte(resourceJobs.nextAttemptAt, sql`now()`),
            ),
          )
          .limit(1);
        const due =
          discoveryPlan(settings, now).due && discoveryBudgetAvailable(available, settings);
        const hasCapacity = due && !(await channelCapacityReached(tx, settings));
        if (pending || hasCapacity) throw new WorkError('RESOURCE_DISCOVERY_RESERVE', now + 60000);
      }
      if (context.lane === 'popular') {
        const a = (p.automation ??= {});
        const used = a.popularDay === day ? (a.popularUsed ?? 0) : 0;
        if (used >= 15) throw new WorkError('RESOURCE_POPULAR_DAILY_LIMIT', nextDay());
        a.popularDay = day;
        a.popularUsed = used + 1;
        (a.popularAttempts ??= {})[String(context.channelId)] = now;
      }
    }
    // A probe consumes the original task's sub-budget, including failed attempts.
    let owner = job;
    if (probe && !endpointProbe && probe.ownerJobId !== job.id) {
      [owner] = await tx
        .select()
        .from(resourceJobs)
        .where(and(eq(resourceJobs.theater, scope), eq(resourceJobs.id, probe.ownerJobId)))
        .for('update');
      if (!owner) throw new WorkError('RESOURCE_FAILURE_NOT_FOUND');
    }
    const cursor = owner.cursor;
    // These sublimits are charged under the connection lock in the same
    // transaction as the ticket and global ledger, including failed requests.
    const usage = available.usage[settings.theater];
    if (context.ruleRescan === true && bucket === 'data') {
      if (!subBudgetAvailable(available, settings.theater, 'rescan', limit))
        throw new WorkError('RESOURCE_RESCAN_DAILY_LIMIT', nextDay());
      usage.rescan++;
      p.requestBudget = usage;
    }
    if (context.purpose === 'statistics-refresh') {
      if (context.quotaDate !== day) throw new WorkError('RESOURCE_STATISTICS_DAY_CLOSED');
      const used = Number(cursor.statisticsRequests ?? 0);
      if (
        bucket !== 'data' ||
        used >= statisticsLimit(settings.theater, limit) ||
        !subBudgetAvailable(available, settings.theater, 'statistics', limit)
      )
        throw new WorkError('RESOURCE_STATISTICS_DAILY_LIMIT', nextDay());
      cursor.statisticsRequests = used + 1;
      usage.statistics++;
      p.requestBudget = usage;
    }
    if (context.purpose === 'channel-explore') {
      const usage = (cursor.explorationUsage ?? { search: 0, data: 0 }) as Record<string, number>;
      if (usage[bucket] >= (bucket === 'search' ? 3 : 30))
        throw new WorkError('RESOURCE_EXPLORATION_LIMIT');
      usage[bucket]++;
      cursor.explorationUsage = usage;
    }
    job.cursor.requestTicket = {
      method,
      params,
      generation,
      epochs: Object.fromEntries(
        Object.values(p.failureCircuits ?? {}).map((f) => [f.id, f.epoch ?? 0]),
      ),
    } satisfies Ticket;
    if (
      owner.id !== job.id &&
      (context.purpose === 'statistics-refresh' || context.purpose === 'channel-explore')
    )
      await tx
        .update(resourceJobs)
        .set({ cursor })
        .where(and(eq(resourceJobs.theater, scope), eq(resourceJobs.id, owner.id)));
    await tx
      .update(resourceJobs)
      .set({ cursor: job.cursor })
      .where(and(eq(resourceJobs.theater, j.theater), eq(resourceJobs.id, job.id)));
    await saveDiscoveryState(tx, settings);
    if (endpointTrial)
      await tx.update(resourceCache).set({
        settingsVersion: sql`${resourceCache.settingsVersion}+1`,
      });
    await tx
      .insert(resourceQuota)
      .values({ day, bucket, scope, used: 1, interactive: Number(interactive) })
      .onConflictDoUpdate({
        target: [resourceQuota.day, resourceQuota.bucket, resourceQuota.scope],
        set: {
          used: sql`${resourceQuota.used}+1`,
          interactive: sql`${resourceQuota.interactive}+${Number(interactive)}`,
        },
      });
    return openKey(vault, 'resource-library:youtube', credential!);
  });
}
