import type { MatrixSourceOrder, Prisma } from '@prisma/client';
import { digest, fail, position, type Tx } from './input';

type Chain = Pick<
  MatrixSourceOrder,
  'organizationId' | 'accountId' | 'endpoint' | 'batchId' | 'params'
>;
function chain({ organizationId, accountId, endpoint, batchId, params }: Chain) {
  return {
    organizationId,
    accountId,
    endpoint,
    batchId,
    params: { equals: params as Prisma.JsonObject },
  };
}

export async function confirmedPage(tx: Tx, order: MatrixSourceOrder) {
  if (!order.acceptedExecution || !order.page || order.pageHash !== digest(order.page)) return null;
  return tx.matrixSourceAttempt.findFirst({
    where: {
      executionId: order.acceptedExecution,
      orderId: order.id,
      organizationId: order.organizationId,
      state: 'PAGE',
      pageHash: order.pageHash,
    },
    select: { actual: true },
  });
}

// Called under the organization lock, after resolving retries and cached pages.
// Only an accepted predecessor can supply the exact next wire position.
export async function requireContinuation(tx: Tx, order: Chain, at: ReturnType<typeof position>) {
  const where = chain(order);
  const first = at.cursor === '0' || at.page === '1';
  const row = await tx.matrixSourceOrder.findFirst({
    where: first
      ? where
      : {
          ...where,
          acceptedExecution: { not: null },
          page: { path: ['nextPosition'], equals: at },
        },
  });
  if (first ? !!row : !row || !(await confirmedPage(tx, row))) fail(409, 'POSITION_MISMATCH');
}

export async function validateNext(
  tx: Tx,
  order: MatrixSourceOrder,
  page: { items: unknown[]; hasMore: boolean; nextPosition: unknown },
  active: boolean,
) {
  const at = position(order.position);
  if (at.page && page.items.length > 10) fail(413, 'PAGE_TOO_LARGE');
  if (!page.hasMore) return;
  const next = position(page.nextPosition);
  if (at.page) {
    if (
      !next.page ||
      Number(next.page) !== Number(at.page) + 1 ||
      BigInt(next.offset) <= BigInt(at.offset)
    )
      fail(409, 'POSITION_MISMATCH');
  } else {
    if (!next.cursor) fail(409, 'POSITION_MISMATCH');
    // Late evidence cannot advance the live chain, which may already be several pages ahead.
    if (!active) return;
    const seen = await tx.matrixSourceOrder.findFirst({
      where: { ...chain(order), position: { equals: next } },
      select: { id: true },
    });
    if (seen) fail(409, 'CURSOR_REPEATED');
  }
}
