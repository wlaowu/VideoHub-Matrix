import { randomInt } from 'node:crypto';
import { type Body, type Tx } from './input';

export async function alert(
  tx: Tx,
  accountId: string,
  scope: string,
  reason: string,
  blocking: boolean,
  until: Date | null = null,
) {
  const key = { accountId, scope, reason };
  return tx.matrixSourceAlert.upsert({
    where: { accountId_scope_reason: key },
    create: { ...key, blocking, until },
    update: { blocking, until, hits: { increment: 1 }, resolvedAt: null },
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
  const count = previous && !previous.resolvedAt ? previous.hits : 0;
  const deadline = body.retryAt
    ? Date.parse(String(body.retryAt))
    : Date.now() + 1000 * 2 ** Math.min(count, 8) + randomInt(1000);
  const until = new Date(Math.max(deadline, previous?.until?.getTime() ?? 0));
  await alert(tx, accountId, scope, error, true, count >= 4 ? null : until);
}
