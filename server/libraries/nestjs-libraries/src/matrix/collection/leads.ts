import { screeningWorks } from './assessment';
import { readStrategy } from './strategy';
import { Prisma } from '@prisma/client';
import { stationName, type DeviceContext } from '../devices';
import { check, creator, fail, fields, message, type Body, type Tx } from './input';
import { filters, paging } from './admin-input';
import { creatorView, workPage } from './creator-view';

const platform = 'douyin';
// Only confirmed providers, accepted imports or an existing catalog work may establish ownership.
export async function noteWork(
  tx: Tx,
  actor: DeviceContext,
  creatorUid: string,
  workId: string,
  source: string,
  focus = false,
  displayNameSnapshot?: string | null,
) {
  const { organizationId, workstationId } = actor;
  const key = { organizationId, platform, workId };
  const where = { organizationId_platform_workId: key };
  const author = await tx.matrixSourceCreator.findUnique({
    where: { organizationId_platform_creatorUid: { organizationId, platform, creatorUid } },
  });
  if (!author || author.blocked || author.identityConflict || author.screening === 'REVIEW')
    return false;
  const origin = await tx.matrixCatalogWork.findUnique({ where, select: { creatorUid: true } });
  if (origin && origin.creatorUid !== creatorUid) return false;
  const label =
    displayNameSnapshot === undefined
      ? await stationName(tx, organizationId, workstationId)
      : displayNameSnapshot;
  const recorded = await tx.matrixDiscoveryWork.upsert({
    where,
    create: {
      ...key,
      firstStationId: workstationId,
      firstDisplayNameSnapshot: label,
      creatorUid,
      source,
    },
    update: {},
  });
  if (recorded.creatorUid !== creatorUid) return false;
  if (focus && !recorded.focusedAt)
    await tx.matrixDiscoveryWork.update({
      where,
      data: { focusedAt: new Date(), focusedBy: workstationId, focusedDisplayNameSnapshot: label },
    });
  return true;
}
export async function focusWork(tx: Tx, actor: DeviceContext, input: Body) {
  message(input, ['creatorUid', 'workId']);
  const { creatorUid } = creator({ platform, creatorUid: input.creatorUid });
  const workId = input.workId;
  check(typeof workId === 'string' && /^\d{1,256}$/.test(workId));
  const key = { organizationId: actor.organizationId, platform, workId };
  const where = { organizationId_platform_workId: key };
  const lead = await tx.matrixDiscoveryWork.findUnique({ where });
  const catalog = await tx.matrixCatalogWork.findUnique({ where });
  if (
    (!lead && !catalog) ||
    (lead && lead.creatorUid !== creatorUid) ||
    (catalog && catalog.creatorUid !== creatorUid)
  )
    fail(409, 'WORK_NOT_VERIFIED');
  if (!(await noteWork(tx, actor, creatorUid, workId, 'CATALOG', true)))
    fail(403, 'CREATOR_RESTRICTED');
  return { version: 1, creatorUid, workId, state: lead?.focusedAt ? 'EXISTS' : 'RECORDED' };
}

export async function directory(tx: Tx, actor: DeviceContext, input: Body) {
  const { organizationId, workstationId } = actor;
  const { filter = 'ALL', source = 'ALL', ...rest } = input;
  check(
    typeof source === 'string' && ['ALL', 'IMPORT', 'SEARCH', 'SIMILAR', 'HOT'].includes(source),
  );
  fields(rest, ['query', 'page', 'pageSize']);
  const { page, pageSize, skip, query } = filters(rest);
  const eligible = Prisma.sql`a.id IS NULL AND NOT c.blocked AND NOT c."identityConflict" AND NOT c."autoFiltered" AND NOT c."trackingPaused" AND c.screening <> 'REVIEW' AND (c."firstVerifiedAt" IS NOT NULL OR p."secUserId" IS NOT NULL)`;
  const conditions = new Map([
    ['ALL', Prisma.sql`TRUE`],
    ['AVAILABLE', eligible],
    ['MINE', Prisma.sql`a."workstationId"=${workstationId}`],
    ['OTHER', Prisma.sql`a."workstationId"<>${workstationId}`],
    ['FILTERED', Prisma.sql`c."autoFiltered"`],
    ['REVIEW', Prisma.sql`c.screening='REVIEW'`],
    ['PAUSED', Prisma.sql`c."trackingPaused"`],
  ]);
  check(typeof filter === 'string' && conditions.has(filter));
  const where = conditions.get(filter)!;
  const search = query
    ? Prisma.sql`AND (strpos(c."creatorUid",${query})>0 OR strpos(lower(p."displayName"),lower(${query}))>0 OR strpos(p."secUserId",${query})>0 OR strpos(lower(p.handle),lower(${query}))>0 OR strpos(lower(COALESCE(w."displayName",b."deviceName")),lower(${query}))>0)`
    : Prisma.empty;
  const [result] = await tx.$queryRaw<
    { total: number; ids: string[]; available: string[] }[]
  >`WITH matched AS (
 SELECT c."creatorUid" AS uid,c."lastSeen" AS seen, (${eligible}) AS available FROM "MatrixSourceCreator" c
 LEFT JOIN "MatrixCatalogProfile" p USING ("organizationId",platform,"creatorUid")
 LEFT JOIN "MatrixAssignment" a ON a."organizationId"=c."organizationId" AND a.platform=c.platform AND a."creatorUid"=c."creatorUid" AND a."releasedAt" IS NULL
 LEFT JOIN "MatrixWorkstation" w ON w."organizationId"=a."organizationId" AND w.id=a."workstationId"
 LEFT JOIN "MatrixPairing" b ON b."organizationId"=w."organizationId" AND b."requestId"=w."bindingId"
 WHERE c."organizationId"=${organizationId} AND c.platform='douyin' AND (${where}) ${search}
 AND (${source}='ALL' OR EXISTS (SELECT 1 FROM "MatrixCreatorSource" hit WHERE hit."organizationId"=c."organizationId" AND hit.platform=c.platform AND hit."creatorUid"=c."creatorUid" AND hit.source=${source}))
 ), shown AS (SELECT * FROM matched ORDER BY seen DESC,uid LIMIT ${pageSize} OFFSET ${skip})
 SELECT count(*)::int AS total,ARRAY(SELECT uid FROM shown) AS ids,ARRAY(SELECT uid FROM shown WHERE available) AS available FROM matched`;
  const view = await creatorView(tx, organizationId, workstationId, result.ids, true);
  const ratings = await tx.matrixCreatorAssessment.findMany({
    where: { organizationId, platform, creatorUid: { in: result.ids } },
    orderBy: { createdAt: 'desc' },
    distinct: ['creatorUid'],
    select: { result: true, creatorUid: true },
  });
  return {
    version: 1,
    total: result.total,
    page,
    pageSize,
    items: view.creators.map((c) => ({
      ...c,
      eligible: result.available.includes(c.uid),
      assessment: ratings.find((a) => a.creatorUid === c.uid)?.result ?? null,
    })),
  };
}
export async function detail(tx: Tx, actor: DeviceContext, input: Body) {
  const { organizationId } = actor;
  const key = { organizationId, ...creator({ platform, creatorUid: input.creatorUid }) };
  const { creatorUid, ...rest } = input;
  fields(rest, ['page', 'pageSize']);
  const row = await tx.matrixSourceCreator.findUnique({
    where: { organizationId_platform_creatorUid: key },
    include: { assessments: { orderBy: { createdAt: 'desc' }, take: 1 } },
  });
  if (!row) fail(404, 'NOT_FOUND');
  const sources = await tx.matrixCreatorSource.findMany({
    where: key,
    orderBy: [{ createdAt: 'desc' }, { reference: 'asc' }],
    take: 100,
    select: { source: true, createdAt: true, workstationId: true, evidence: true },
  });
  const focus = await tx.matrixDiscoveryWork.findMany({
    where: { ...key, focusedAt: { not: null } },
    orderBy: { focusedAt: 'desc' },
    select: { workId: true },
  });
  const items = await workPage(tx, organizationId, { ...rest, uid: creatorUid });
  const owner = await tx.matrixAssignment.findFirst({
    where: { ...key, workstationId: actor.workstationId, releasedAt: null },
    select: { assignmentId: true },
  });
  const sampleWorkIds =
    owner && !row.blocked && !row.identityConflict && row.screening !== 'REVIEW'
      ? (await screeningWorks(tx, key, (await readStrategy(tx, organizationId)).sampleSize)).map(
          (w) => w.workId,
        )
      : [];
  return {
    ...items,
    creatorUid,
    sampleWorkIds,
    sources: sources.map(({ evidence, createdAt, ...r }) => {
      const e = (evidence ?? {}) as Body;
      return {
        ...r,
        createdAt: createdAt.getTime(),
        first: e.first === true,
        ...Object.fromEntries(
          ['keyword', 'seedUid', 'seedWorkId', 'workId', 'boardId', 'day', 'kind', 'secUserId']
            .filter((k) => e[k] != null)
            .map((k) => [k, e[k]]),
        ),
      };
    }),
    focus: focus.map((r) => r.workId),
    assessment: row.assessments[0]?.result ?? null,
  };
}

// A search result can be a lead without a complete catalog or a local file.
export async function resources(tx: Tx, org: string, input: Body) {
  const { page, pageSize, skip } = paging(input, ['query', 'filter']);
  const raw = input.query ?? '';
  check(typeof raw === 'string' && raw.length <= 512 && !/[\p{Cc}]/u.test(raw));
  let q = raw.trim();
  if (q.includes('://')) {
    const m =
      /^https:\/\/(?:(?:www|m)\.)?douyin\.com\/(?:share\/)?video\/(\d{1,256})\/?(?:[?#].*)?$/.exec(
        q,
      );
    if (!m) fail(400, 'INVALID_VIDEO_LINK');
    q = m[1];
  }
  const filter = input.filter ?? 'ALL';
  check(['ALL', 'FOCUS', 'LEAD', 'CATALOG'].includes(String(filter)) && typeof filter === 'string');
  const [result] = await tx.$queryRaw<{ total: number; items: unknown[] }[]>`WITH matched AS (
 SELECT coalesce(w."workId",l."workId") AS "workId",coalesce(w."creatorUid",l."creatorUid") AS "creatorUid",w.title,w.episode,w."durationMs",w.details,w."mixId",w.details->>'mixName' AS "mixName",l."focusedAt" IS NOT NULL AS focused, l.source,l."firstStationId",l."firstDisplayNameSnapshot",l."firstSeen" AT TIME ZONE 'UTC' AS "firstSeen",w."workId" IS NOT NULL AS catalogued,
 p."displayName",a."workstationId",COALESCE(ws."displayName",b."deviceName") AS owner,ws."machineName" AS "ownerMachineName",coalesce(w."publishedAt",l."firstSeen") AS ordering,w."publishedAt" AT TIME ZONE 'UTC' AS "publishedAt"
 FROM (SELECT * FROM "MatrixCatalogWork" WHERE "organizationId"=${org} AND platform='douyin') w
 FULL JOIN (SELECT * FROM "MatrixDiscoveryWork" WHERE "organizationId"=${org} AND platform='douyin') l USING ("organizationId",platform,"creatorUid","workId")
 LEFT JOIN "MatrixCatalogProfile" p ON p."organizationId"=${org} AND p.platform='douyin' AND p."creatorUid"=coalesce(w."creatorUid",l."creatorUid")
 LEFT JOIN "MatrixAssignment" a ON a."organizationId"=${org} AND a.platform='douyin' AND a."creatorUid"=coalesce(w."creatorUid",l."creatorUid") AND a."releasedAt" IS NULL
 LEFT JOIN "MatrixWorkstation" ws ON ws."organizationId"=${org} AND ws.id=a."workstationId"
 LEFT JOIN "MatrixPairing" b ON b."organizationId"=${org} AND b."requestId"=ws."bindingId"
 WHERE (${q}='' OR coalesce(w."workId",l."workId")=${q} OR coalesce(w."creatorUid",l."creatorUid")=${q} OR strpos(lower(w.title),lower(${q}))>0 OR strpos(lower(p."displayName"),lower(${q}))>0 OR strpos(lower(w.details->>'mixName'),lower(${q}))>0 OR w."mixId"=${q})
 AND (${filter}='ALL' OR (${filter}='FOCUS' AND l."focusedAt" IS NOT NULL) OR (${filter}='LEAD' AND w."workId" IS NULL) OR (${filter}='CATALOG' AND w."workId" IS NOT NULL))
 ) SELECT count(*)::int AS total,COALESCE((SELECT jsonb_agg(to_jsonb(shown)-'ordering') FROM (SELECT * FROM matched ORDER BY ordering DESC NULLS LAST,"workId" LIMIT ${pageSize} OFFSET ${skip}) shown),'[]'::jsonb) AS items FROM matched`;
  return { version: 1, page, pageSize, ...result };
}

// Join to the verified work owner before projecting evidence. Raw input rows,
// paid request IDs and provider response payloads never reach the browser.
export async function resourceEvents(tx: Tx, org: string, input: Body) {
  const { page, pageSize, skip } = paging(input, ['workId']);
  const workId = input.workId;
  check(typeof workId === 'string' && /^\d{1,256}$/.test(workId));
  const [result] = await tx.$queryRaw<{ total: number; items: unknown[] }[]>`WITH lead AS (
   SELECT * FROM "MatrixDiscoveryWork" WHERE "organizationId"=${org} AND platform='douyin' AND "workId"=${workId}
 ), events AS (
   SELECT s.source, s."workstationId",s."createdAt",s.reference,s.evidence,s."displayNameSnapshot" FROM lead l
   JOIN "MatrixCreatorSource" s USING ("organizationId",platform,"creatorUid")
   WHERE s.evidence->>'workId'=${workId} OR (s.evidence->'workIds') ? ${workId}
   UNION ALL SELECT source,"firstStationId","firstSeen",'catalog',NULL::jsonb,"firstDisplayNameSnapshot" FROM lead WHERE source='CATALOG'
 ), shown AS (
   SELECT e.source, e."workstationId", e."displayNameSnapshot" AS station,e."displayNameSnapshot",
     e."createdAt" AT TIME ZONE 'UTC' AS "createdAt",e.evidence->>'keyword' AS keyword,
     e.evidence->>'boardId' AS "boardId",e.evidence->>'day' AS day,e.evidence->>'kind' AS kind,
     e.evidence->>'seedUid' AS "seedUid",e.evidence->>'seedWorkId' AS "seedWorkId"
   FROM events e
   ORDER BY e."createdAt" DESC,e.reference LIMIT ${pageSize} OFFSET ${skip}
 ) SELECT count(*)::int AS total, COALESCE((SELECT jsonb_agg(to_jsonb(shown)) FROM shown),'[]'::jsonb) AS items FROM events`;
  return { version: 1, page, pageSize, ...result };
}
