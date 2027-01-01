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

// Assignment IDs change even on A -> B -> A. Scope before ranking, including
// the winning terminal page, unresolved gaps and isolated items. WAIT/REUSE
// aliases have no execution and cannot acquire another station's check time.
type Attempt = {
  assignmentId: string;
  createdAt: Date;
  executionId: string;
  state: string;
  reason: string | null;
  lastSuccessfulCheckAt: Date | null;
  hasGap: boolean;
  hasIssue: boolean;
};
async function latestChecks(tx: Tx, organizationId: string, assignments: string[]) {
  if (!assignments.length) return new Map<string, Attempt>();
  const checks = await tx.$queryRaw<Attempt[]>`
    WITH latest AS (
      SELECT DISTINCT ON (m."assignmentId", m."creatorUid") m."assignmentId",
        a."createdAt", a."executionId", a.state, o."acceptedExecution",
        MAX(p."lastCheckedAt") FILTER (WHERE o."acceptedExecution"=a."executionId"
          AND a.state='PAGE' AND a."pageHash"=o."pageHash" AND o.page->>'hasMore'='false'
          -- Authorization precedes completion. The ACK is inserted afterwards.
          AND a."createdAt"<=p."lastCheckedAt"
          AND EXISTS (SELECT 1 FROM "MatrixSourceReceipt" e
            WHERE e."organizationId"=m."organizationId" AND e."executionId"=a."executionId"
              AND e."pageHash"=o."pageHash" AND e.confirmation->>'result'='ACK'
              AND e.confirmation->>'quarantined' IS NULL))
          OVER own AS "lastSuccessfulCheckAt",
        BOOL_OR(o."gapCoveredAt" IS NULL AND o.page->>'gap'='true' AND a.state='REVIEW')
          OVER own IS TRUE AS "hasGap",
        BOOL_OR(i."executionId" IS NOT NULL) OVER own AS "hasIssue"
      FROM "MatrixAssignment" m
      JOIN "MatrixSourceRequest" r ON r."organizationId"=m."organizationId"
        AND r."workstationId"=m."workstationId" AND r."assignmentId"=m."assignmentId"
      JOIN "MatrixSourceOrder" o ON o."organizationId"=r."organizationId" AND o.id=r."orderId"
        AND o.params->>'creatorUid'=m."creatorUid" AND o.params->>'platform'=m.platform
      JOIN "MatrixSourceAttempt" a ON a."organizationId"=r."organizationId" AND a."orderId"=o.id
        AND a."workstationId"=r."workstationId" AND a."requestId"=r."requestId"
      JOIN "MatrixCatalogProfile" p ON p."organizationId"=m."organizationId"
        AND p."creatorUid"=m."creatorUid" AND p.platform=m.platform
      LEFT JOIN "MatrixCatalogIssue" i ON i."organizationId"=m."organizationId"
        AND i."executionId"=a."executionId" AND i."repairedAt" IS NULL
      WHERE m."organizationId"=${organizationId} AND m."releasedAt" IS NULL
        AND o.endpoint=${catalogEndpoint}
        AND m."assignmentId" IN (${Prisma.join(assignments)})
      WINDOW own AS (PARTITION BY m."assignmentId",m."creatorUid")
      ORDER BY m."assignmentId",m."creatorUid",a."createdAt" DESC,a.number DESC,a."executionId"
    )
    SELECT l.*, CASE WHEN l."acceptedExecution" IS NOT NULL THEN NULL
      WHEN l.state='SUPERSEDED' THEN 'NOT_SENT'
      WHEN l.state IN ('REVIEW','TIMEOUT_UNKNOWN','EMPTY_PAGE') THEN COALESCE((
        SELECT COALESCE(e.confirmation->>'code',e.confirmation->>'reason',e.evidence->>'error')
        FROM "MatrixSourceReceipt" e WHERE e."organizationId"=${organizationId}
          AND e."executionId"=l."executionId" AND e.confirmation->>'result' IS DISTINCT FROM 'EVIDENCE_ONLY'
        ORDER BY e."createdAt",e."receiptId" LIMIT 1),l.state)
    END AS reason FROM latest l`;
  return new Map(checks.map((check) => [check.assignmentId, check]));
}

function trackingFacts(attempt: Attempt | undefined) {
  const lastSuccessfulCheckAt = attempt?.lastSuccessfulCheckAt?.getTime() ?? null;
  const hasGap = attempt?.hasGap ?? false;
  return {
    lastAttemptAt: attempt?.createdAt.getTime() ?? null,
    lastSuccessfulCheckAt,
    nextCheckAt: lastSuccessfulCheckAt === null ? null : lastSuccessfulCheckAt + 60 * 86400000,
    currentRunId:
      attempt && ['READY', 'IN_FLIGHT'].includes(attempt.state) ? attempt.executionId : null,
    failureReason: attempt?.reason ?? (hasGap ? 'EMPTY_PAGE' : attempt?.hasIssue ? 'REVIEW' : null),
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
      workstation: {
        select: { displayName: true, machineName: true, binding: { select: { deviceName: true } } },
      },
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
  const checks = await latestChecks(tx, organizationId, admin || includeControl ? own : []);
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
    const tracking =
      admin || (mine && !blocked)
        ? trackingFacts(owner && checks.get(owner.assignmentId))
        : undefined;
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
              ...(admin ? { firstDisplayNameSnapshot: row.firstDisplayNameSnapshot } : {}),
              issues,
              completion: p?.completion ?? null,
              lastCheckedAt: tracking?.lastSuccessfulCheckAt ?? null,
              // Company coverage remains visible independently of this assignment's cycle.
              hasGap: p?.hasGap ?? false,
              trackingPaused: row.trackingPaused,
              ...(tracking ? { tracking } : {}),
            },
          }
        : {}),
      owner: owner?.workstation.displayName ?? owner?.workstation.binding?.deviceName ?? null,
      ...(admin ? { ownerMachineName: owner?.workstation.machineName ?? null } : {}),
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
    OR strpos(lower(CASE WHEN w.id IS NOT NULL THEN COALESCE(w."displayName",b."deviceName",'历史工作站') END),lower(${query}))>0)`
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
