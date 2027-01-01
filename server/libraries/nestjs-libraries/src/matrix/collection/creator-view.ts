import { Prisma } from '@prisma/client';
import { catalog as catalogEndpoint, creator, type Body, type Tx } from './input';
import { paging, filters } from './admin-input';

export const windowSize = 100;
const workOrder: Prisma.MatrixCatalogWorkOrderByWithRelationInput[] = [
  { firstPage: 'asc' },
  { itemIndex: 'asc' },
  { workId: 'asc' },
];
const workFields = {
  workId: true,
  title: true,
  episode: true,
  publishedAt: true,
  durationMs: true,
  mixId: true,
  details: true,
} as const;
function workView({
  details,
  publishedAt,
  ...item
}: {
  details: Prisma.JsonValue;
  publishedAt: Date | null;
  workId: string;
}) {
  return {
    ...item,
    ...((details as Prisma.JsonObject) ?? {}),
    publishedAt: publishedAt?.toISOString() ?? null,
  };
}

// Select one actual attempt per requested creator. WAIT/REUSE aliases have no
// attempt. The workspace job window and unrelated traffic must not affect this.
type Attempt = {
  uid: string;
  createdAt: Date;
  executionId: string;
  assignmentId: string;
  state: string;
  reason: string | null;
};
async function latestChecks(tx: Tx, organizationId: string, uids: string[]) {
  if (!uids.length) return new Map<string, Attempt>();
  const checks = await tx.$queryRaw<Attempt[]>`
    WITH latest AS (
      SELECT DISTINCT ON (o.params->>'creatorUid') o.params->>'creatorUid' AS uid,
        a."createdAt", a."executionId", r."assignmentId", a.state, o."acceptedExecution"
      FROM "MatrixSourceOrder" o
      JOIN "MatrixSourceAttempt" a ON a."organizationId"=o."organizationId" AND a."orderId"=o.id
      JOIN "MatrixSourceRequest" r ON r."organizationId"=a."organizationId"
        AND r."workstationId"=a."workstationId" AND r."requestId"=a."requestId"
      WHERE o."organizationId"=${organizationId}
        AND o.endpoint=${catalogEndpoint} AND o.params->>'creatorUid' IN (${Prisma.join(uids)})
      ORDER BY o.params->>'creatorUid', a."createdAt" DESC, a.number DESC, a."executionId"
    )
    SELECT l.*, CASE WHEN l."acceptedExecution" IS NOT NULL THEN NULL
      WHEN l.state='SUPERSEDED' THEN 'NOT_SENT'
      WHEN l.state IN ('REVIEW','TIMEOUT_UNKNOWN','EMPTY_PAGE') THEN COALESCE((
        SELECT COALESCE(e.confirmation->>'code',e.confirmation->>'reason',e.evidence->>'error')
        FROM "MatrixSourceReceipt" e WHERE e."organizationId"=${organizationId}
          AND e."executionId"=l."executionId" AND e.confirmation->>'result' IS DISTINCT FROM 'EVIDENCE_ONLY'
        ORDER BY e."createdAt",e."receiptId" LIMIT 1),l.state)
    END AS reason FROM latest l`;
  return new Map(checks.map((check) => [check.uid, check]));
}

function trackingFacts(
  attempt: Attempt | undefined,
  assignmentId: string | undefined,
  lastSuccessfulCheckAt: number | null,
  hasGap: boolean,
  issues: number,
) {
  const active =
    assignmentId &&
    attempt?.assignmentId === assignmentId &&
    ['READY', 'IN_FLIGHT'].includes(attempt.state);
  return {
    lastAttemptAt: attempt?.createdAt.getTime() ?? null,
    lastSuccessfulCheckAt,
    nextCheckAt: lastSuccessfulCheckAt === null ? null : lastSuccessfulCheckAt + 60 * 86400000,
    currentRunId: active ? attempt.executionId : null,
    failureReason: attempt?.reason ?? (hasGap ? 'EMPTY_PAGE' : issues ? 'REVIEW' : null),
    hasGap,
  };
}

export async function creatorView(
  tx: Tx,
  organizationId: string,
  workstationId?: string,
  selected?: string[],
  includeControl = false,
) {
  const admin = !workstationId;
  const rows = await tx.matrixSourceCreator.findMany({
    where: {
      organizationId,
      platform: 'douyin',
      ...(selected ? { creatorUid: { in: selected } } : {}),
    },
    take: windowSize + 1,
    orderBy: [{ lastSeen: 'desc' }, { creatorUid: 'asc' }],
    include: { profile: true, sources: { distinct: ['source'], select: { source: true } } },
  });
  const uids = rows.slice(0, windowSize).map((row) => row.creatorUid);
  const active = await tx.matrixAssignment.findMany({
    where: {
      organizationId,
      platform: 'douyin',
      releasedAt: null,
      ...(admin || includeControl
        ? { creatorUid: { in: uids } }
        : { OR: [{ workstationId }, { creatorUid: { in: uids } }] }),
    },
    select: {
      assignmentId: true,
      creatorUid: true,
      workstationId: true,
      workstation: { select: { binding: { select: { deviceName: true } } } },
    },
  });
  const owners = new Map(active.map((a) => [a.creatorUid, a]));
  const own = active
    .filter((a) => admin || a.workstationId === workstationId)
    .map((a) => a.assignmentId);
  let truncated = rows.length > windowSize;
  const details = await tx.matrixCatalogProfile.findMany({
    where: {
      organizationId,
      platform: 'douyin',
      creatorUid: {
        in: rows
          .slice(0, windowSize)
          .filter(
            (row) =>
              admin ||
              (owners.get(row.creatorUid)?.workstationId === workstationId &&
                !row.blocked &&
                !row.identityConflict &&
                ['PENDING', 'PASSED'].includes(row.screening)),
          )
          .map((row) => row.creatorUid),
      },
    },
    select: {
      creatorUid: true,
      _count: { select: { works: true } },
      works: {
        take: 21,
        orderBy: workOrder,
        select: workFields,
      },
    },
  });
  const items = new Map(details.map((r) => [r.creatorUid, r.works]));
  const workCounts = new Map(details.map((r) => [r.creatorUid, r._count.works]));
  const checks = await latestChecks(tx, organizationId, admin || includeControl ? uids : []);
  const totals = !uids.length
    ? []
    : await tx.$queryRaw<{ uid: string; total: number }[]>`
 SELECT "params"->>'creatorUid' as uid, COUNT(*)::int as total FROM "MatrixSourceOrder"
 WHERE "organizationId"=${organizationId} AND "acceptedExecution" IS NOT NULL
 AND "params"->>'creatorUid' IN (${Prisma.join(uids)}) GROUP BY 1`;
  const counts = new Map(totals.map((r) => [r.uid, r.total]));
  const repairs =
    admin || includeControl
      ? await tx.matrixCatalogIssue.groupBy({
          by: ['creatorUid'],
          where: { organizationId, creatorUid: { in: uids }, repairedAt: null },
          _count: { _all: true },
        })
      : [];
  const creators = rows.slice(0, windowSize).map((row) => {
    const uid = row.creatorUid,
      owner = owners.get(uid),
      p = row.profile;
    const mine = admin || owner?.workstationId === workstationId;
    const blocked =
      row.blocked || row.identityConflict || !['PENDING', 'PASSED'].includes(row.screening);
    const works = items.get(uid) ?? [];
    const issues = repairs.find((i) => i.creatorUid === uid)?._count._all ?? 0;
    const lastCheckedAt = p?.lastCheckedAt?.getTime() ?? null;
    const hasGap = p?.hasGap ?? false;
    if (works.length > 20) truncated = true;
    return {
      uid,
      ...(admin || includeControl
        ? {
            control: {
              revision: row.controlRevision,
              reason: row.controlReason,
              blocked: row.blocked,
              screening: row.screening,
              firstSource: row.firstSource,
              firstStationId: row.firstStationId,
              issues,
              completion: p?.completion ?? null,
              lastCheckedAt,
              hasGap,
              trackingPaused: row.trackingPaused,
              ...(admin || (mine && !blocked)
                ? {
                    tracking: trackingFacts(
                      checks.get(uid),
                      owner?.assignmentId,
                      lastCheckedAt,
                      hasGap,
                      issues,
                    ),
                  }
                : {}),
            },
          }
        : {}),
      owner: owner?.workstation.binding?.deviceName ?? null,
      workstationId: owner?.workstationId ?? null,
      assignmentId: mine ? owner?.assignmentId ?? null : null,
      sources: row.sources.map((s) => s.source).sort(),
      lastSeen: row.lastSeen.getTime(),
      completed: counts.get(uid) ?? 0,
      ...(p
        ? {
            catalog: {
              secUserId: p.secUserId,
              displayName: p.displayName,
              blocked,
              screening: row.screening === 'PASSED' ? 'PASSED' : 'PENDING',
              ...(!admin &&
              mine &&
              !blocked &&
              row.autoFiltered &&
              row.manualAssignment &&
              row.manualAssignment === owner?.assignmentId
                ? { manualContinue: true }
                : {}),
              status:
                p.completion === 'INCOMPLETE' && p.catalogPages > 0
                  ? 'INCOMPLETE'
                  : p.catalogPages === 0
                  ? 'UNREAD'
                  : p.catalogCursor === null
                  ? 'COMPLETE'
                  : 'INCOMPLETE',
              pages: p.catalogPages,
              ...(admin ? { total: workCounts.get(uid) ?? 0 } : {}),
              items: works.slice(0, 20).map(workView),
            },
          }
        : {}),
      nextPosition:
        mine && !blocked && p?.catalogCursor != null ? { cursor: p.catalogCursor } : null,
    };
  });
  return { creators, own, truncated };
}

export async function creatorPage(tx: Tx, org: string, input: Body) {
  const { stationId, query, page, pageSize, skip } = filters(input);
  const owner = !stationId
    ? Prisma.empty
    : stationId === 'none'
    ? Prisma.sql`AND a."workstationId" IS NULL`
    : Prisma.sql`AND a."workstationId"=${stationId}`;
  const search = query
    ? Prisma.sql`AND (strpos(c."creatorUid",${query})>0
    OR strpos(lower(p."displayName"),lower(${query}))>0
    OR strpos(lower(p."secUserId"),lower(${query}))>0
    OR strpos(lower(CASE WHEN w.id IS NOT NULL THEN COALESCE(b."deviceName",'历史工作站') END),lower(${query}))>0)`
    : Prisma.empty;
  // Assignments may exist without a profile, and a released assignment has no owner.
  const [result] = await tx.$queryRaw<{ total: number; ids: string[] }[]>`
    WITH matched AS (
      SELECT c."creatorUid", c."lastSeen" FROM "MatrixSourceCreator" c
      LEFT JOIN "MatrixCatalogProfile" p USING ("organizationId","platform","creatorUid")
      LEFT JOIN "MatrixAssignment" a ON a."organizationId"=c."organizationId"
        AND a.platform=c.platform AND a."creatorUid"=c."creatorUid" AND a."releasedAt" IS NULL
      LEFT JOIN "MatrixWorkstation" w ON w."organizationId"=a."organizationId" AND w.id=a."workstationId"
      LEFT JOIN "MatrixPairing" b ON b."organizationId"=w."organizationId" AND b."requestId"=w."bindingId"
      WHERE c."organizationId"=${org} AND c.platform='douyin' ${owner} ${search}
    )
    SELECT count(*)::int AS total, ARRAY(SELECT "creatorUid" FROM matched ORDER BY "lastSeen" DESC,"creatorUid" LIMIT ${pageSize} OFFSET ${skip}) AS ids FROM matched`;
  const items = result.ids.length
    ? (await creatorView(tx, org, undefined, result.ids)).creators
    : [];
  return { version: 1, page, pageSize, total: result.total, items };
}

export async function workPage(tx: Tx, organizationId: string, input: Body) {
  const { page, pageSize, skip } = paging(input, ['uid']);
  const where = { organizationId, ...creator({ platform: 'douyin', creatorUid: input.uid }) };
  const total = await tx.matrixCatalogWork.count({ where });
  const rows = await tx.matrixCatalogWork.findMany({
    where,
    orderBy: workOrder,
    skip,
    take: pageSize,
    select: workFields,
  });
  return {
    version: 1,
    page,
    pageSize,
    total,
    items: rows.map(workView),
  };
}
