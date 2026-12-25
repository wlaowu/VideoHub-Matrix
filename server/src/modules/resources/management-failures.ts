import { discoveryLimit } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import {
  dailyBudget,
  allowance,
  effectiveLimit,
  statisticsLimit,
  subBudgetAvailable,
} from './quota.ts';
import { eq, inArray, and } from 'drizzle-orm';
import type { Tx } from '../../db/client.ts';
import { resourceJobs, channels } from '../../db/schema/resources.ts';
import {
  type DiscoveryState,
  type SettingsRow,
  type Job,
  activeStates,
  iso,
} from './management-state.ts';
import { policy, quotaDay, quotaBlocks, type Fault, hash } from './policy.ts';
import { activeEndpointProbe, endpointAllowance, endpointSample } from './endpoint-probes.ts';

export async function probeEligibility(tx: Tx, row: SettingsRow) {
  const state = row.discoveryState as DiscoveryState;
  const circuits = Object.values(state.failureCircuits ?? {}).filter((e) => e.phase !== 'closed');
  const allowed = new Set<string>();
  if (!circuits.length || !row.config.enabled || !row.encryptedCredential) return allowed;
  const day = quotaDay(),
    generation = hash(row.encryptedCredential.toString('base64')),
    now = Date.now();
  const budget = await dailyBudget(tx, day);
  const ids = [
    ...new Set(
      circuits.flatMap((e) => [e.ownerJobId, e.probeJobId].filter((v): v is string => !!v)),
    ),
  ];
  const jobs = ids.length
    ? await tx
        .select()
        .from(resourceJobs)
        .where(and(eq(resourceJobs.theater, row.theater), inArray(resourceJobs.id, ids)))
    : [];
  const targets = circuits.flatMap((f) => (f.channelId ? [f.channelId] : []));
  const channelRows = targets.length
    ? await tx
        .select({ id: channels.id, state: channels.state })
        .from(channels)
        .where(and(eq(channels.theater, row.theater), inArray(channels.id, targets)))
    : [];
  const hasActive =
    row.config.queries.length ||
    (
      await tx
        .select({ id: channels.id })
        .from(channels)
        .where(and(eq(channels.theater, row.theater), eq(channels.state, 'active')))
        .limit(1)
    ).length;
  for (const e of circuits) {
    const endpoint = e.scope === 'endpoint';
    if (
      (!endpoint && (e.budgetContext?.theater ?? 'zh') !== row.theater) ||
      e.credential !== generation ||
      ['credential', 'input', 'rejected', 'quota'].includes(e.category) ||
      (e.leaseUntil ?? 0) > now ||
      e.retryAfterAt > now
    )
      continue;
    if (endpoint) {
      const probe = await activeEndpointProbe(tx, row, e, budget);
      if (
        !endpointAllowance(budget, row, e).error &&
        !probe.reusable &&
        (probe.replace.length || (state.endpointManual?.[e.id] ?? 0) <= now - 600000) &&
        !circuits.some(
          (other) =>
            other.credential === generation &&
            (other.scope === 'credential' || quotaBlocks(other, e.method, now)),
        ) &&
        (await endpointSample(tx, row, e))
      )
        allowed.add(e.id);
      continue;
    }
    if (
      (state.failureManual?.[e.channelId ?? e.id] ?? 0) > now - 600000 ||
      jobs.some((j) => j.id === e.probeJobId && activeStates.some((s) => j.state === s))
    )
      continue;
    const bucket = e.method === 'search' ? 'search' : 'data',
      limit = effectiveLimit(row.config, bucket),
      cost = e.scope === 'playlist' ? 2 : 1;
    const context = e.budgetContext;
    const short =
      context?.kind === 'test' ||
      context?.kind === 'search' ||
      context?.purpose === 'channel-preview';
    if (
      allowance(
        budget,
        limit,
        bucket,
        context?.kind === 'test' ? 'global' : row.theater,
        short,
        cost,
      ).error
    )
      continue;
    if (
      e.budgetContext?.continuous &&
      (state.continuousBudget?.day === day ? state.continuousBudget[bucket] : 0) + cost >
        discoveryLimit(row.theater, bucket, limit)
    )
      continue;
    if (
      e.budgetContext?.lane === 'popular' &&
      bucket === 'search' &&
      state.automation?.popularDay === day &&
      (state.automation.popularUsed ?? 0) >= 15
    )
      continue;
    if (
      e.budgetContext?.ruleRescan === true &&
      bucket === 'data' &&
      !subBudgetAvailable(budget, row.theater, 'rescan', limit, cost)
    )
      continue;
    if (['statistics-refresh', 'channel-explore'].includes(String(e.budgetContext?.purpose))) {
      const original = jobs.find((j) => j.id === e.ownerJobId);
      if (!original) continue;
      if (
        e.budgetContext.purpose === 'statistics-refresh' &&
        (original.params.quotaDate !== day ||
          Number(original.cursor.statisticsRequests ?? 0) >= statisticsLimit(row.theater, limit) ||
          !subBudgetAvailable(budget, row.theater, 'statistics', limit, cost))
      )
        continue;
      if (
        e.budgetContext.purpose === 'channel-explore' &&
        Number((original.cursor.explorationUsage as Record<string, number>)?.[bucket] ?? 0) >=
          (bucket === 'search' ? 3 : 30)
      )
        continue;
    }
    if (e.method === 'search' && !hasActive) continue;
    if (channelRows.some((x) => x.id === e.channelId && x.state !== 'active')) continue;
    const blocked = circuits.some(
      (other) =>
        other.id !== e.id &&
        other.credential === generation &&
        (other.scope === 'credential' ||
          quotaBlocks(other, e.method, now) ||
          (other.scope === 'endpoint' &&
            (other.method === e.method || (e.scope === 'playlist' && other.method === 'videos'))) ||
          (other.scope === 'channel' && other.target === e.channelId) ||
          (other.scope === 'playlist' && other.target === e.params.playlistId) ||
          (other.scope === 'video' && String(e.params.id).split(',').includes(other.target))),
    );
    if (!blocked) allowed.add(e.id);
  }
  return allowed;
}
export function failureStates(
  row: SettingsRow,
  allowed: Set<string>,
  channelId?: string,
  job?: Job,
) {
  const global = (e: Fault) => ['credential', 'endpoint', 'quota'].includes(e.scope);
  return Object.values(policy(row).failureCircuits ?? {})
    .filter(
      (e) =>
        e.phase !== 'closed' &&
        (global(e) ||
          (e.channelId && e.channelId === channelId) ||
          (e.scope === 'channel' && e.target === channelId) ||
          (job &&
            (e.ownerJobId === job.id ||
              (e.scope === 'operation' &&
                e.target === hash(JSON.stringify([job.kind, job.params])))))),
    )
    .map((e) => ({
      id: e.id,
      phase: e.phase === 'half_open' && (e.leaseUntil ?? 0) <= Date.now() ? 'open' : e.phase,
      scope: e.scope,
      category: e.category,
      reason: e.reason,
      ...(['search', 'channels', 'videos', 'playlistItems'].includes(e.method)
        ? { method: e.method }
        : {}),
      consecutiveFailures: e.count,
      lastFailureAt: iso(e.lastFailureAt),
      nextProbeAt: e.nextProbeAt ? iso(e.nextProbeAt) : null,
      canProbe: allowed.has(e.id),
      probeJobId: e.probeJobId ?? null,
    }));
}
