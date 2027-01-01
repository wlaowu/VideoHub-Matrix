import { Prisma } from '@prisma/client';
import { filters } from './admin-input';
import { profile, type Body, type Tx } from './input';
import { jobFields, jobView, type JobRow } from './job-view';

type Stats = {
  total: number;
  pending: number;
  confirmed: number;
  review: number;
  failed: number;
  fault: number;
};
type Station = Stats & { workstationId: string; name: string };
type Page = { stations: Station[]; total: number; ids: string[] };

// Count executions, never aliases created by WAIT or REUSE. Keep the v7 job
// classification and tie-breakers. Limit only after searching the entire matrix.
async function selectPage(tx: Tx, org: string, input: Body) {
  const { page, pageSize, skip, stationId, state, query } = filters(input, true);
  const owner = stationId ? Prisma.sql`AND "workstationId"=${stationId}` : Prisma.empty;
  const status =
    state === 'fault'
      ? Prisma.sql`AND fault`
      : state
      ? Prisma.sql`AND status=${state}`
      : Prisma.empty;
  const search = query
    ? Prisma.sql`AND (strpos(lower("requestId"),lower(${query}))>0
    OR strpos(lower("executionId"),lower(${query}))>0 OR strpos(lower("orderId"),lower(${query}))>0
    OR strpos(uid,${query})>0)`
    : Prisma.empty;
  const [result] = await tx.$queryRaw<Page[]>`
    WITH first_receipt AS (
      SELECT DISTINCT ON ("executionId") "executionId",evidence->>'outcome' AS outcome,
        COALESCE(confirmation->>'code',evidence->>'error') AS error
      FROM "MatrixSourceReceipt" WHERE "organizationId"=${org}
      ORDER BY "executionId","createdAt","receiptId"
    ), executions AS (
      SELECT a."executionId",a."workstationId",r."requestId",r."orderId",r."createdAt",
        COALESCE(o.params->>'creatorUid',CASE WHEN o.endpoint=${profile} THEN o.page #>> '{items,0,creatorUid}' END) AS uid,
        CASE WHEN a.state='SUPERSEDED' THEN 'FAILED'
             WHEN o."acceptedExecution" IS NOT NULL THEN 'CONFIRMED'
             WHEN a.state IN ('READY','IN_FLIGHT') THEN 'PENDING'
             WHEN f.outcome='ERROR' THEN 'FAILED' ELSE 'REVIEW' END AS status,
        f.error IS NOT NULL AS error
      FROM "MatrixSourceAttempt" a JOIN "MatrixSourceRequest" r
        USING ("organizationId","workstationId","requestId","orderId")
      JOIN "MatrixSourceOrder" o ON o.id=a."orderId" AND o."organizationId"=a."organizationId"
      LEFT JOIN first_receipt f ON f."executionId"=a."executionId"
      WHERE a."organizationId"=${org}
    ), jobs AS (
      SELECT *,status IN ('FAILED','REVIEW') OR error AS fault FROM executions
    ), matched AS (
      SELECT * FROM jobs WHERE true ${owner} ${status} ${search}
    ), stations AS (
      SELECT w.id AS "workstationId",COALESCE(w."displayName",b."deviceName",'历史工作站') AS name,
       count(j."executionId")::int AS total,
       count(*) FILTER (WHERE status='PENDING')::int AS pending,
       count(*) FILTER (WHERE status='CONFIRMED')::int AS confirmed,
       count(*) FILTER (WHERE status='REVIEW')::int AS review,
       count(*) FILTER (WHERE status='FAILED')::int AS failed,
       count(*) FILTER (WHERE fault)::int AS fault
      FROM "MatrixWorkstation" w
      LEFT JOIN "MatrixPairing" b ON b."organizationId"=w."organizationId" AND b."requestId"=w."bindingId"
      LEFT JOIN jobs j ON j."workstationId"=w.id WHERE w."organizationId"=${org}
      GROUP BY w.id,b."deviceName"
    )
    SELECT count(*)::int AS total,
      ARRAY(SELECT "executionId" FROM matched ORDER BY "createdAt" DESC,"requestId","workstationId" LIMIT ${pageSize} OFFSET ${skip}) AS ids,
      COALESCE((SELECT jsonb_agg(stations ORDER BY name,"workstationId") FROM stations),'[]') AS stations
    FROM matched`;
  const counts: Stats = { total: 0, pending: 0, confirmed: 0, review: 0, failed: 0, fault: 0 };
  for (const s of result.stations)
    for (const key of Object.keys(counts) as (keyof Stats)[]) counts[key] += s[key];
  return { version: 1, page, pageSize, counts, ...result };
}

function progress(row: JobRow) {
  const state = row.attempt.state;
  if (state === 'READY' || state === 'SUPERSEDED' || state === 'EVIDENCE') return state;
  if (state === 'PAGE' && row.order.acceptedExecution === row.attempt.executionId) return 'PAGE';
  if (row.attempt.receipts.length) return 'EVIDENCE';
  return state === 'IN_FLIGHT' ? 'SENT' : 'UNKNOWN';
}
function item(row: JobRow) {
  const pos = row.order.position as Body;
  const cursor = pos?.cursor ?? pos?.offset;
  const receipt = row.attempt.receipts[0];
  return {
    ...jobView(row, true),
    workstationId: row.workstationId,
    cursor: typeof cursor === 'string' && /^[0-9]{1,256}$/.test(cursor) ? cursor : null,
    receiptId: receipt?.receiptId ?? null,
    receivedAt: receipt?.createdAt.getTime() ?? null,
    progress: progress(row),
  };
}

export async function historyPage(tx: Tx, organizationId: string, input: Body) {
  const { ids, ...page } = await selectPage(tx, organizationId, input);
  if (!ids.length) return { ...page, items: [], events: [] };
  const rows = await tx.matrixSourceRequest.findMany({
    where: { organizationId, attempt: { executionId: { in: ids } } },
    select: jobFields,
    orderBy: [{ createdAt: 'desc' }, { requestId: 'asc' }, { workstationId: 'asc' }],
  });
  const items = rows.map(item);
  const common = ({
    workstationId,
    station,
    id,
    orderId,
    executionId,
    uid,
  }: ReturnType<typeof item>) => ({
    stationId: workstationId,
    workstationId,
    displayNameSnapshot: station,
    station,
    requestId: id,
    orderId,
    executionId,
    uid,
  });
  const byId = new Map(items.map((j) => [j.executionId, j]));
  const events = items.map((j) => ({
    ...common(j),
    id: 'order:' + j.executionId,
    kind: 'ORDER',
    at: j.createdAt,
    fault: null as string | null,
  }));
  const receipts = await tx.$queryRaw<
    {
      id: string;
      displayNameSnapshot: string | null;
      executionId: string;
      at: Date;
      fault: string | null;
      result: string;
      outcome: string;
    }[]
  >`
    SELECT "receiptId" AS id,"displayNameSnapshot","executionId","createdAt" AS at,COALESCE(confirmation->>'code',evidence->>'error') AS fault,
      confirmation->>'result' AS result,evidence->>'outcome' AS outcome
    FROM "MatrixSourceReceipt" WHERE "organizationId"=${organizationId} AND "executionId" IN (${Prisma.join(
    ids,
  )})`;
  for (const r of receipts) {
    const j = byId.get(r.executionId);
    if (!j) continue;
    const kind =
      r.fault === 'READ_TIMEOUT'
        ? 'TIMEOUT'
        : r.result === 'ACK' && r.outcome === 'PAGE'
        ? 'PAGE'
        : 'EVIDENCE';
    events.push({
      ...common(j),
      station: r.displayNameSnapshot ?? null,
      displayNameSnapshot: r.displayNameSnapshot ?? null,
      id: 'receipt:' + r.id,
      kind,
      at: r.at.getTime(),
      fault: r.fault,
    });
  }
  events.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  return { ...page, items, events };
}
