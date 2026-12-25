import {
  discoveryLimit,
  type Theater,
} from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../../db/client.ts';
import {
  resourceJobs,
  resourceConnection,
  resourceQuota,
  resourceSettings,
} from '../../db/schema/resources.ts';
import type { Settings } from './theaters.ts';
type Ledger = typeof resourceQuota.$inferSelect;
type Scope = Ledger['scope'];
export type Bucket = Ledger['bucket'];
export type SubBudget = { day: string; statistics: number; rescan: number };

// Project caps belong to the shared connection, not to a theater or a credential.
export function effectiveLimit(config: Settings['config'], bucket: Bucket) {
  return bucket === 'search'
    ? Math.min(config.searchBudget, config.projectSearchLimit ?? 100)
    : Math.min(config.dataBudget, config.projectDataLimit ?? 10000);
}
export async function dailyBudget(tx: Tx, day: string, includeLegacyRequests = false) {
  const ledger = await tx.select().from(resourceQuota).where(eq(resourceQuota.day, day));
  const settings = await tx
    .select({
      theater: resourceSettings.theater,
      active: sql<boolean>`${resourceSettings.config}->>'enabled'='true'`,
      usage: sql<SubBudget | null>`${resourceSettings.discoveryState}->'requestBudget'`,
      search: resourceConnection.projectSearchLimit,
      data: resourceConnection.projectDataLimit,
    })
    .from(resourceSettings)
    .innerJoin(resourceConnection, eq(resourceConnection.id, 1));
  if (!settings.length) throw new Error('RESOURCE_SCHEMA_MISSING');
  const active = settings.filter((r) => r.active).map((r) => r.theater);
  const usage = { zh: { day, statistics: 0, rescan: 0 }, en: { day, statistics: 0, rescan: 0 } };
  for (const row of settings) if (row.usage?.day === day) usage[row.theater] = row.usage;
  // At upgrade, the current Pacific day's earlier checks only exist in job
  // cursors. Seed a theater's first sub-budget reservation from that day only.
  if (includeLegacyRequests) {
    const missing = settings.filter((r) => !r.usage).map((r) => r.theater);
    if (missing.length) {
      const previous = await tx
        .select({
          theater: resourceJobs.theater,
          used: sql<number>`sum(coalesce((${resourceJobs.cursor}->>'statisticsRequests')::int,0))::int`,
        })
        .from(resourceJobs)
        .where(
          and(
            inArray(resourceJobs.theater, missing),
            eq(resourceJobs.kind, 'refresh'),
            sql`${resourceJobs.updatedAt} >= (${day}::date::timestamp at time zone 'America/Los_Angeles')`,
            sql`${resourceJobs.params}->>'purpose'='statistics-refresh' and ${resourceJobs.params}->>'quotaDate'=${day}`,
          ),
        )
        .groupBy(resourceJobs.theater);
      for (const row of previous)
        if (row.theater !== 'global') usage[row.theater].statistics = row.used;
    }
  }
  const caps = { search: settings[0].search ?? 100, data: settings[0].data ?? 10000 };
  return { ledger, active, day, usage, caps };
}
type Budget = Awaited<ReturnType<typeof dailyBudget>>;

// 90 zh + 15 en guaranteed slots and a shared pool of 15, inside the data ledger.
export function statisticsLimit(theater: Theater, dataBudget: number) {
  return Math.min(theater === 'zh' ? 105 : 30, Math.floor(dataBudget / 20));
}
export function subBudgetAvailable(
  state: Budget,
  theater: Theater,
  kind: 'statistics' | 'rescan',
  dataBudget: number,
  cost = 1,
) {
  const { zh, en } = state.usage;
  if (kind === 'rescan') return zh.rescan + en.rescan + cost <= 100;
  return (
    zh.statistics + en.statistics + cost <= 120 &&
    state.usage[theater].statistics + cost <= statisticsLimit(theater, dataBudget)
  );
}

export function allowance(
  state: Budget,
  limit: number,
  bucket: Bucket,
  scope: Scope,
  short: boolean,
  cost = 1,
) {
  limit = Math.min(limit, state.caps?.[bucket] ?? limit);
  const rows = state.ledger.filter((r) => r.bucket === bucket);
  const total = rows.reduce((n, r) => n + r.used, 0);
  const reserved = Math.max(1, Math.floor(limit / 10));
  const usedReserve = rows.reduce((n, r) => n + r.interactive, 0);
  const globalInteractive = rows
    .filter((r) => r.scope === 'global')
    .reduce((n, r) => n + r.interactive, 0);
  const testHold =
    bucket === 'data' && scope !== 'global' && reserved >= 2
      ? Math.max(0, 1 - globalInteractive)
      : 0;
  const interactiveCap = reserved - testHold;
  const interactive = short && usedReserve < interactiveCap;
  if (total + cost > limit) return { error: 'RESOURCE_MODULE_BUDGET', interactive, total };
  const background = limit - reserved;
  const backgroundCost =
    cost - (short ? Math.min(cost, Math.max(0, interactiveCap - usedReserve)) : 0);
  // Leave each other enabled theater only its *unused* floor. Everything else
  // can be borrowed immediately, including the floor of a disabled theater.
  const floors = bucket === 'search' ? { zh: 25, en: 40 } : { zh: 45, en: 30 };
  const oddToZh = Math.floor(Date.parse(state.day + 'T00:00:00Z') / 86400000) % 2 === 0;
  let held = 0;
  for (const other of state.active) {
    if (other === scope) continue;
    const floor =
      limit < 10
        ? Math.floor(background / 2) + (oddToZh === (other === 'zh') ? background % 2 : 0)
        : Math.floor((limit * floors[other]) / 100);
    const used = rows
      .filter((r) => r.scope === other)
      .reduce((n, r) => n + r.used - r.interactive, 0);
    held += Math.max(0, floor - used);
  }
  const exhausted =
    total - usedReserve + backgroundCost + held > background ||
    (scope === 'global' && state.active.length === 2);
  return {
    error: backgroundCost > 0 && exhausted ? 'RESOURCE_THEATER_BUDGET' : null,
    interactive,
    total,
  };
}

export function discoveryBudgetAvailable(state: Budget, settings: Settings) {
  const budget = (settings.discoveryState as import('./policy.ts').Policy).continuousBudget;
  return (['search', 'data'] as const).every((bucket) => {
    const limit = effectiveLimit(settings.config, bucket);
    return (
      !(
        budget?.day === state.day &&
        budget[bucket] >= discoveryLimit(settings.theater, bucket, limit)
      ) && !allowance(state, limit, bucket, settings.theater, false).error
    );
  });
}
