import type { MatrixSession } from '../session';
import { check, discovery, fail, message, text, type Body, type Tx } from './input';
import { discoverySource } from './provider';
const initial = {
  topics: [] as string[],
  keywords: [] as string[],
  days: 60,
  automatic: true,
  similar: true,
  hot: true,
  rules: '',
  prompt: '',
  sampleSize: 20,
};
export async function readStrategy(tx: Tx, organizationId: string) {
  const row = await tx.matrixDiscoverySettings.findUnique({ where: { organizationId } });
  return {
    version: 1,
    revision: row?.revision ?? 0,
    ...(row ? (row.config as typeof initial) : initial),
  };
}
export async function saveStrategy(tx: Tx, actor: MatrixSession, body: Body) {
  message(body, ['revision', ...Object.keys(initial)]);
  const organizationId = actor.orgId;
  const { days, automatic, similar, hot, rules, prompt, sampleSize } = body;
  check(typeof days === 'number' && Number.isSafeInteger(days) && days >= 1 && days <= 3650);
  check(
    typeof sampleSize === 'number' &&
      Number.isSafeInteger(sampleSize) &&
      sampleSize >= 1 &&
      sampleSize <= 20,
  );
  check(typeof automatic === 'boolean' && typeof similar === 'boolean' && typeof hot === 'boolean');
  check(
    typeof rules === 'string' &&
      typeof prompt === 'string' &&
      [rules, prompt].every((t) => t.length <= 8192 && !t.includes('\0')),
  );
  const list = (value: unknown) => {
    check(Array.isArray(value) && value.length <= 100);
    const entries = value.map(text);
    check(new Set(entries).size === entries.length);
    return entries;
  };
  const config = {
    days,
    automatic,
    similar,
    hot,
    rules,
    prompt,
    sampleSize,
    topics: list(body.topics),
    keywords: list(body.keywords),
  };
  check(Number.isSafeInteger(body.revision));
  const current = await readStrategy(tx, organizationId);
  if (current.revision !== body.revision) fail(409, 'REVISION_CONFLICT');
  const change = { revision: current.revision + 1, config, editor: actor.id };
  await tx.matrixDiscoverySettings.upsert({
    where: { organizationId },
    create: { organizationId, ...change },
    update: change,
  });
  await tx.matrixStationAudit.create({
    data: { organizationId, actorId: actor.id, action: 'discoverySettings' },
  });
  return readStrategy(tx, organizationId);
}
export async function strategyAccess(
  tx: Tx,
  organizationId: string,
  endpoint: string,
  params: unknown,
) {
  if (endpoint !== discovery) return;
  const query = (params as Body).query as string;
  const source = discoverySource(query);
  const policy = await readStrategy(tx, organizationId);
  if ((source === 'SIMILAR' && !policy.similar) || (source === 'HOT' && !policy.hot))
    fail(403, 'SOURCE_DISABLED');
  if (source === 'SIMILAR') {
    const seed = await tx.matrixSourceCreator.findFirst({
      where: { organizationId, platform: 'douyin', creatorUid: query.slice(8) },
    });
    if (seed && (seed.blocked || seed.identityConflict || seed.screening === 'REVIEW'))
      fail(403, 'CREATOR_BLOCKED');
  }
}
const sources = ['SEARCH', 'IMPORT', 'SIMILAR', 'HOT'];
export async function statistics(tx: Tx, org: string) {
  // Database timestamps are UTC. Counts of pass events and cohort conversions
  // have independent time axes and must never be added together.
  const now = new Date();
  const day = 86400000;
  const midnight = Math.floor((now.getTime() + 8 * 3600000) / day) * day - 8 * 3600000;
  const window = async (start: Date) => {
    const rows = await tx.$queryRaw<
      {
        source: string;
        discovered: number;
        cohort: number;
        passed: number;
        later: number;
        actual: string | null;
      }[]
    >`
   WITH creators AS (
     SELECT "firstSource" AS source,
       count(*) FILTER(WHERE "firstVerifiedAt">=${start})::int AS discovered,
       count(*) FILTER(WHERE "firstVerifiedAt">=${start} AND "passedAt"<=${now})::int AS cohort,
       count(*) FILTER(WHERE "passedAt" BETWEEN ${start} AND ${now})::int AS passed
     FROM "MatrixSourceCreator" WHERE "organizationId"=${org} AND "firstVerifiedAt"<=${now} GROUP BY 1
   ), hits AS (
     SELECT source,count(*)::int AS later FROM "MatrixCreatorSource" WHERE "organizationId"=${org}
     AND evidence->>'first'='false' AND "createdAt" BETWEEN ${start} AND ${now} GROUP BY 1
   ), executions AS (
     SELECT DISTINCT source, a."executionId", a.actual, a."chargedAt", a."chargeEvidence"
     FROM "MatrixCreatorSource" s JOIN "MatrixSourceAttempt" a
       ON a."organizationId"=s."organizationId" AND a."orderId"=s.evidence->>'orderId'
     WHERE s."organizationId"=${org} AND a.state NOT IN ('READY','SUPERSEDED')
       AND a."createdAt" BETWEEN ${start} AND ${now}
   ), costs AS (
     SELECT source, CASE WHEN bool_and(actual IS NOT NULL AND "chargedAt" IS NOT NULL
       AND COALESCE("chargeEvidence",'')<>'') THEN sum(actual)::text ELSE NULL END AS actual
     FROM executions GROUP BY 1
   ) SELECT * FROM creators FULL JOIN hits USING (source) FULL JOIN costs USING (source)`;
    return sources.map((source) => {
      const r = rows.find((row) => row.source === source);
      return {
        source,
        discovered: r?.discovered ?? 0,
        passedEvents: r?.passed ?? 0,
        cohortPassed: r?.cohort ?? 0,
        passRate: r?.discovered ? r.cohort / r.discovered : null,
        laterHits: r?.later ?? 0,
        downloads: null,
        ingested: null,
        actualUsdMicros: r?.actual ?? null,
      };
    });
  };
  return {
    asOf: now.toISOString(),
    timeZone: 'Asia/Shanghai',
    today: await window(new Date(midnight)),
    week: await window(new Date(midnight - 6 * day)),
    all: await window(new Date(0)),
  };
}
