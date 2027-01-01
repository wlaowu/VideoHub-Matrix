import type { DeviceContext, MatrixDevices } from '../devices';
import {
  check,
  creator,
  fail,
  identifier,
  message,
  fields,
  type Body,
  type Tx,
  digest,
} from './input';
import { policy, assigned, canClaim } from './creators';
import { readStrategy, dayStart, strategyAccess } from './strategy';
import { discoverySource, endpointAllowed, type Provider } from './provider';
import { outstandingModels } from '../powertokens';
const platform = 'douyin';
export async function release(
  tx: Tx,
  actor: DeviceContext,
  body: Body,
  devices: MatrixDevices,
  displayNameSnapshot: string | null,
) {
  message(body, ['assignments']);
  const ids = body.assignments;
  check(Array.isArray(ids) && ids.length > 0 && ids.length <= 100);
  const list = ids.map((row) => {
    fields(row, ['creatorUid', 'assignmentId']);
    return {
      ...creator({ platform, creatorUid: row.creatorUid }),
      assignmentId: identifier(row.assignmentId),
    };
  });
  check(new Set(list.map((x) => x.assignmentId)).size === list.length);
  const { organizationId, workstationId } = actor;
  const unsettled = await outstandingModels(
    tx,
    organizationId,
    list.map((x) => x.assignmentId),
  );
  const results = [];
  for (const { creatorUid, assignmentId } of list) {
    const where = {
      organizationId,
      platform,
      creatorUid,
      workstationId,
      assignmentId,
      releasedAt: null,
    };
    if (!(await tx.matrixAssignment.findFirst({ where }))) {
      results.push({ assignmentId, state: 'STALE' });
      continue;
    }
    const row = await tx.matrixSourceCreator.findUnique({
      where: { organizationId_platform_creatorUid: { organizationId, platform, creatorUid } },
    });
    if (!row || row.identityConflict || row.blocked || row.screening === 'REVIEW') {
      results.push({ assignmentId, state: 'BLOCKED' });
      continue;
    }
    const work = await tx.matrixSourceRequest.findFirst({
      where: {
        organizationId,
        workstationId,
        assignmentId,
        order: { acceptedExecution: null, gapCoveredAt: null },
        attempt: {
          is: {
            state: {
              in: [
                'READY',
                'IN_FLIGHT',
                'REVIEW',
                'TIMEOUT_UNKNOWN',
                'READ_TIMEOUT',
                'EMPTY_PAGE',
                'UNKNOWN',
              ],
            },
          },
        },
      },
    });
    if (work || unsettled.has(assignmentId)) {
      results.push({ assignmentId, state: 'BUSY' });
      continue;
    }
    const changed = await devices.releaseLocked(
      tx,
      actor,
      creatorUid,
      assignmentId,
      displayNameSnapshot,
    );
    results.push({ assignmentId, state: changed ? 'RELEASED' : 'STALE' });
  }
  return { version: 1, results };
}
export async function takeNext(
  tx: Tx,
  actor: DeviceContext,
  body: Body,
  devices: MatrixDevices,
  mode: Provider,
  displayNameSnapshot: string | null,
) {
  message(body, ['requestId', 'kind']);
  const requestId = identifier(body.requestId);
  const { organizationId, workstationId } = actor;
  const { kind } = body;
  check(kind === 'CREATOR' || kind === 'DISCOVERY');
  const key = { organizationId, workstationId, requestId };
  const old = await tx.matrixDiscoveryReservation.findUnique({
    where: { organizationId_workstationId_requestId: key },
  });
  const empty = { version: 1, state: 'EMPTY' };
  const cfg = await readStrategy(tx, organizationId);
  if (!cfg.automatic) return empty;
  if (old) {
    if (old.kind !== kind) fail(409, 'REQUEST_CONFLICT');
    const result = old.response as Body;
    if (old.expiresAt && old.expiresAt <= new Date()) return empty;
    if (kind === 'DISCOVERY' && result.plan) {
      const plan = result.plan as Body;
      const query = plan.query as string;
      if (
        plan.batchId !== (await policy(tx, organizationId)).batchId ||
        (plan.source === 'HOT' && old.createdAt < dayStart()) ||
        (plan.source === 'SEARCH' && !cfg.keywords.includes(query))
      )
        return empty;
      endpointAllowed(mode, 'mock.discovery.page', { query }, { page: '1' });
      await strategyAccess(tx, organizationId, 'mock.discovery.page', { query });
    }
    if (kind === 'CREATOR' && result.assignment) {
      const item = result.assignment as Body;
      const identity = creator({ platform, creatorUid: item.creatorUid });
      await assigned(tx, actor, identifier(item.assignmentId), identity);
      // A cached reservation is not a new grant. Recheck eligibility under the
      // same organization/account locks as fresh allocation and authorization.
      const row = await canClaim(tx, { organizationId, ...identity });
      if (
        !row?.firstVerifiedAt ||
        row.trackingPaused ||
        row.autoFiltered ||
        !['PASSED', 'PENDING'].includes(row.screening)
      )
        return empty;
      const pending = await tx.matrixSourceOrder.findFirst({
        where: {
          organizationId,
          activeKey: { not: null },
          acceptedExecution: null,
          params: { path: ['creatorUid'], equals: identity.creatorUid },
        },
        select: { id: true },
      });
      if (pending) return empty;
    }
    return result;
  }
  if (kind === 'DISCOVERY') {
    const { batchId } = await policy(tx, organizationId);
    // A seed must have been verified and passed before today's cycle. A result
    // obtained by this cycle can never recursively generate another request.
    const cutoff = dayStart();
    const seeds =
      cfg.similar && mode === 'mock'
        ? await tx.matrixSourceCreator.findMany({
            where: {
              organizationId,
              platform,
              blocked: false,
              identityConflict: false,
              autoFiltered: false,
              trackingPaused: false,
              screening: 'PASSED',
              firstVerifiedAt: { lt: cutoff },
              passedAt: { lt: cutoff },
            },
            orderBy: [{ passedAt: 'desc' }, { creatorUid: 'asc' }],
            take: 32,
            select: {
              creatorUid: true,
              leads: {
                where: { focusedAt: { lt: cutoff } },
                orderBy: [{ focusedAt: 'desc' }, { workId: 'asc' }],
                select: { workId: true },
                take: 1,
              },
            },
          })
        : [];
    const queries = [
      ...cfg.keywords.filter((q) => !/^(?:HOT|SIMILAR|RELATED):/.test(q)),
      ...(cfg.hot && mode === 'mock' ? ['HOT:1002', 'HOT:1003', 'HOT:1004'] : []),
      ...seeds
        .flatMap((s) => ['SIMILAR:' + s.creatorUid, ...s.leads.map((l) => 'RELATED:' + l.workId)])
        .filter((q) => q.length <= 256),
    ];
    const scope = (q: string) =>
      digest([organizationId, q.startsWith('HOT:') ? cfg.matrixDay : batchId, q]);
    const used = await tx.matrixDiscoveryReservation.findMany({
      where: { organizationId, activeKey: { in: queries.map(scope) } },
      select: { activeKey: true, expiresAt: true },
    });
    for (const query of queries) {
      const id = scope(query);
      const prev = used.find((r) => r.activeKey === id);
      if (prev?.expiresAt && prev.expiresAt > new Date()) continue;
      const search = await tx.matrixSourceOrder.findFirst({
        where: {
          organizationId,
          endpoint: 'mock.discovery.page',
          params: { path: ['query'], equals: query },
          ...(query.startsWith('HOT:')
            ? { createdAt: { gte: new Date(cfg.matrixDay + 'T00:00:00+08:00') } }
            : { batchId }),
        },
      });
      if (search) continue;
      if (prev)
        await tx.matrixDiscoveryReservation.updateMany({
          where: { organizationId, activeKey: id, expiresAt: { lte: new Date() } },
          data: { activeKey: null },
        });
      const response = {
        version: 1,
        state: 'CLAIMED',
        plan: { key: id, query, source: discoverySource(query), batchId },
      };
      await tx.matrixDiscoveryReservation.create({
        data: {
          ...key,
          displayNameSnapshot,
          kind,
          activeKey: id,
          response,
          expiresAt: new Date(Date.now() + 300000),
        },
      });
      return response;
    }
    return empty;
  }
  const [next] = await tx.$queryRaw<
    { creatorUid: string }[]
  >`SELECT c."creatorUid" FROM "MatrixSourceCreator" c
 WHERE c."organizationId"=${organizationId} AND c.platform='douyin' AND c."firstVerifiedAt" IS NOT NULL AND NOT c."identityConflict" AND NOT c.blocked AND NOT c."trackingPaused" AND NOT c."autoFiltered" AND c.screening IN ('PASSED','PENDING')
 AND NOT EXISTS(SELECT 1 FROM "MatrixSourceOrder" o WHERE o."organizationId"=c."organizationId" AND o.params->>'creatorUid'=c."creatorUid" AND o."activeKey" IS NOT NULL AND o."acceptedExecution" IS NULL)
 AND NOT EXISTS(SELECT 1 FROM "MatrixAssignment" a WHERE a."organizationId"=c."organizationId" AND a.platform=c.platform AND a."creatorUid"=c."creatorUid" AND a."releasedAt" IS NULL)
 ORDER BY (EXTRACT(EPOCH FROM (NOW() AT TIME ZONE 'UTC'-c."firstSeen"))/3600 + CASE WHEN EXISTS(SELECT 1 FROM "MatrixDiscoveryWork" f WHERE f."organizationId"=c."organizationId" AND f.platform=c.platform AND f."creatorUid"=c."creatorUid" AND f."focusedAt" IS NOT NULL) THEN 6 WHEN c."firstSource"='HOT' OR c.screening='PASSED' THEN 2 ELSE 0 END) DESC,c."creatorUid" LIMIT 1`;
  if (!next) return empty;
  const row = await devices.claimLocked(
    tx,
    organizationId,
    { platform, creatorUid: next.creatorUid },
    workstationId,
  );
  const response = {
    version: 1,
    state: 'CLAIMED',
    assignment: { assignmentId: row.assignmentId, platform, creatorUid: row.creatorUid },
  };
  await tx.matrixDiscoveryReservation.create({
    data: { ...key, displayNameSnapshot, kind, response },
  });
  return response;
}
