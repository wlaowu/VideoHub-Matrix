import type { MatrixSourceOrder, Prisma } from '@prisma/client';
import { checkAccess, assertNotHeld } from './catalog';
import { digest, fail, type Tx } from './input';
import { runtime, type Station } from './provider';

// Only a never-dispatched execution can be superseded. Keep its original
// request and assignment intact. A sent/unknown attempt anywhere in this order
// permanently disqualifies this path, even if there is also a stale READY row.
export const unsent = {
  state: 'READY',
  actual: null,
  estimate: null,
  chargedAt: null,
  chargeEvidence: null,
  pageHash: null,
  timedOutAt: null,
  checkedAt: null,
  receipts: { none: {} },
} satisfies Prisma.MatrixSourceAttemptWhereInput;

export async function staleGrant(
  tx: Tx,
  actor: Station,
  order: MatrixSourceOrder,
  assignmentId: string | null,
  keyVersion: string,
) {
  const mode = runtime(actor);
  if (
    !mode ||
    order.page ||
    order.pageHash ||
    order.acceptedExecution ||
    order.activeKey !== order.queryKey
  )
    return null;
  const latest = await tx.matrixSourceAttempt.findFirst({
    where: { organizationId: actor.organizationId, orderId: order.id },
    orderBy: { number: 'desc' },
    include: {
      request: {
        select: {
          assignmentId: true,
          decision: true,
          workstation: {
            select: { sessionId: true, disabledAt: true, revokedAt: true, sessionExpiresAt: true },
          },
        },
      },
    },
  });
  if (
    !latest ||
    latest.state !== 'READY' ||
    !/^v7:(mock|tikhub):[0-9a-f]{64}$/.test(latest.generation) ||
    latest.request.decision !== 'GRANTED' ||
    latest.accountId !== order.accountId
  )
    return null;
  const before = latest.request.workstation;
  const valid =
    before.sessionId &&
    !before.revokedAt &&
    !before.disabledAt &&
    before.sessionExpiresAt &&
    before.sessionExpiresAt > new Date() &&
    latest.generation === 'v7:' + mode + ':' + digest(before.sessionId);
  if (valid && latest.keyVersion === keyVersion && latest.request.assignmentId === assignmentId)
    return null;
  if (
    await tx.matrixSourceAttempt.findFirst({
      where: { orderId: order.id, state: { notIn: ['READY', 'SUPERSEDED'] } },
      select: { executionId: true },
    })
  )
    return null;
  await assertNotHeld(tx, order);
  await checkAccess(tx, actor.organizationId, order, true);
  return { executionId: latest.executionId, number: latest.number };
}

export async function supersede(tx: Tx, orderId: string, executionId: string) {
  const update = await tx.matrixSourceAttempt.updateMany({
    where: { ...unsent, orderId, executionId },
    data: { state: 'SUPERSEDED' },
  });
  if (update.count !== 1) fail(409, 'DISPATCH_DENIED');
}
