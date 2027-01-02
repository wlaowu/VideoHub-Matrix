import { randomInt } from 'node:crypto';
import { catalog, type Body, type Tx } from './input';

export async function alert(
  tx: Tx,
  accountId: string,
  scope: string,
  reason: string,
  blocking: boolean,
  until: Date | null = null,
) {
  const key = { accountId, scope, reason };
  const prior = await tx.matrixSourceAlert.findUnique({ where: { accountId_scope_reason: key } });
  // Preserve a monotonic incident version even for repeated faults in one millisecond.
  const lastCheck = new Date(Math.max(Date.now(), (prior?.lastCheck.getTime() ?? 0) + 1));
  return tx.matrixSourceAlert.upsert({
    where: { accountId_scope_reason: key },
    create: { ...key, blocking, until, lastCheck },
    update: {
      blocking,
      until,
      lastCheck,
      probeExecutionId: null,
      hits: prior?.resolvedAt ? 1 : { increment: 1 },
      resolvedAt: null,
    },
  });
}

export async function providerFault(
  tx: Tx,
  accountId: string,
  endpoint: string,
  error: string,
  body: Body,
  orderId: string,
  number: number,
) {
  if (
    ['500', 'DISCONNECTED', 'READ_TIMEOUT', 'INVALID_PAGE', 'UNEXPECTED_RESPONSE'].includes(error)
  ) {
    await alert(tx, accountId, orderId, number === 2 ? 'RECOVERY_UNRESOLVED' : error, false);
    return;
  }
  const scope =
    error === '404' || (['429', '403'].includes(error) && body.scope === 'endpoint')
      ? endpoint
      : 'account';
  if (error !== '429') {
    await alert(tx, accountId, scope, error, error !== '404');
    return;
  }
  const previous = await tx.matrixSourceAlert.findUnique({
    where: { accountId_scope_reason: { accountId, scope, reason: error } },
  });
  const current = previous && !previous.resolvedAt ? previous : null;
  const count = current?.hits ?? 0;
  const deadline = body.retryAt
    ? Date.parse(String(body.retryAt))
    : Date.now() + 1000 * 2 ** Math.min(count, 8) + randomInt(1000);
  const until = new Date(Math.max(deadline, current?.until?.getTime() ?? 0));
  await alert(
    tx,
    accountId,
    scope,
    error,
    true,
    current && current.until === null
      ? null
      : count >= 4 && !body.retryAt && current.until <= new Date()
      ? null
      : until,
  );
}

// One malformed author stops locally. Repeated full-page failures across
// different authors indicate an endpoint incident. No paid synthetic probe.
const formatWindowMs = 5 * 60_000;
const probeIntervalMs = 60_000;
const formatKey = (accountId: string) => ({ accountId, scope: catalog, reason: 'CATALOG_FORMAT' });
export async function recordFormatFailure(
  tx: Tx,
  organizationId: string,
  accountId: string,
  executionId: string,
) {
  const current = await tx.matrixSourceAlert.findUnique({
    where: { accountId_scope_reason: formatKey(accountId) },
  });
  const start = new Date(
    Math.max(Date.now() - formatWindowMs, current?.resolvedAt?.getTime() ?? 0),
  );
  const [incident] = await tx.$queryRaw<{ affected: number }[]>`
 SELECT COUNT(DISTINCT affected."creatorUid")::int AS affected FROM (
   SELECT i."executionId",i."creatorUid" FROM "MatrixCatalogIssue" i
   JOIN "MatrixSourceOrder" o ON o."organizationId"=i."organizationId" AND o.id=i."orderId"
   WHERE i."organizationId"=${organizationId} AND o."accountId"=${accountId} AND o.endpoint=${catalog}
   AND i."createdAt">${start.toISOString()}::timestamp
   GROUP BY i."executionId",i."creatorUid" HAVING count(*)=max(i."itemCount")
 ) AS affected`;
  if (incident.affected >= 3 || current?.probeExecutionId === executionId)
    await alert(
      tx,
      accountId,
      catalog,
      'CATALOG_FORMAT',
      true,
      new Date(Date.now() + probeIntervalMs),
    );
}
// Called within the account lock at dispatch. Only one real, authorized task
// can cross the boundary per interval. A stale response cannot clear a new hold.
export async function takeFormatProbe(
  tx: Tx,
  accountId: string,
  endpoint: string,
  executionId: string,
) {
  if (endpoint !== catalog) return;
  await tx.matrixSourceAlert.updateMany({
    where: {
      ...formatKey(accountId),
      resolvedAt: null,
      blocking: true,
      until: { lte: new Date() },
    },
    data: { probeExecutionId: executionId, until: new Date(Date.now() + probeIntervalMs) },
  });
}
export async function confirmFormatProbe(tx: Tx, accountId: string, executionId: string) {
  await tx.matrixSourceAlert.updateMany({
    where: { ...formatKey(accountId), resolvedAt: null, probeExecutionId: executionId },
    data: { resolvedAt: new Date(), probeExecutionId: null },
  });
}
