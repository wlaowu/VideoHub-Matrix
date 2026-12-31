import { dayStart, isBoard } from './strategy';
import type { MatrixSourceOrder, Prisma } from '@prisma/client';
import { catalog, digest, fail, isCatalogText, position, profile, type Tx } from './input';

type Chain = Pick<
  MatrixSourceOrder,
  'organizationId' | 'accountId' | 'endpoint' | 'batchId' | 'params'
> & { createdAt?: Date };
function chain({ organizationId, accountId, endpoint, batchId, params, createdAt }: Chain) {
  const start = dayStart(createdAt);
  return {
    organizationId,
    accountId,
    endpoint,
    ...(isBoard(endpoint, params)
      ? { createdAt: { gte: start, lt: new Date(start.getTime() + 86400000) } }
      : { batchId }),
    params: { equals: params as Prisma.JsonObject },
  };
}

// JSONB cannot store U+0000. Only affected strings are stored as segments.
// Arrays are never valid wire fields, so this preserves every string unambiguously.
function mapCursor(row: Prisma.InputJsonObject, storing: boolean): Prisma.InputJsonObject {
  const cursor = (row.nextPosition ?? row) as Prisma.InputJsonObject;
  if (!cursor.page) return row;
  const mapped = { ...cursor };
  for (const key of ['search_id', 'backtrace']) {
    const value = cursor[key];
    if (storing && typeof value === 'string' && value.includes('\0'))
      mapped[key] = value.split('\0');
    if (!storing && Array.isArray(value)) mapped[key] = value.join('\0');
  }
  return row.nextPosition ? { ...row, nextPosition: mapped } : mapped;
}
export const storeCursor = (row: Prisma.InputJsonObject) => mapCursor(row, true);
export const loadCursor = (row: Prisma.JsonValue) =>
  mapCursor(row as Prisma.JsonObject, false) as Prisma.JsonObject;

export async function confirmedPage(tx: Tx, order: MatrixSourceOrder) {
  if (!order.acceptedExecution || !order.page || order.pageHash !== digest(loadCursor(order.page)))
    return null;
  // Older versions could accept blank titles. Keep their evidence, never replay it.
  if (order.endpoint === catalog || order.endpoint === profile) {
    const { items } = loadCursor(order.page);
    const field = order.endpoint === catalog ? 'title' : 'displayName';
    if (
      !Array.isArray(items) ||
      (!items.length && (order.endpoint !== catalog || loadCursor(order.page).hasMore !== false)) ||
      items.some((item) => {
        const value = (item as Prisma.JsonObject)?.[field];
        return !(order.endpoint === catalog && value === null) && !isCatalogText(value);
      })
    )
      return null;
  }
  return tx.matrixSourceAttempt.findFirst({
    where: {
      executionId: order.acceptedExecution,
      orderId: order.id,
      organizationId: order.organizationId,
      state: 'PAGE',
      pageHash: order.pageHash,
    },
    select: {
      estimate: true,
      actual: true,
      chargedAt: true,
      chargeEvidence: true,
      generation: true,
    },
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
          page: { path: ['nextPosition'], equals: storeCursor(at) },
        },
  });
  if (
    !first &&
    row &&
    (row.page as Prisma.JsonObject)?.gap === true &&
    (row.page as Prisma.JsonObject).stop === false &&
    row.pageHash === digest(row.page)
  )
    return;
  if (first ? !!row : !row || !(await confirmedPage(tx, row))) fail(409, 'POSITION_MISMATCH');
}

// A single pinned item and overlaps between different pages are both valid.
// Only compare whole pages from this exact creator, account and batch.
export async function repeatedCatalogPage(tx: Tx, order: MatrixSourceOrder, ids: Set<string>) {
  if (ids.size < 2) return false;
  const candidates = await tx.matrixSourceOrder.findMany({
    where: {
      ...chain(order),
      acceptedExecution: { not: null },
      page: { path: ['items'], array_contains: Array.from(ids, (workId) => ({ workId })) },
    },
  });
  for (const previous of candidates) {
    const { items } = loadCursor(previous.page);
    if (
      Array.isArray(items) &&
      items.every((item) => ids.has((item as Prisma.JsonObject).workId as string)) &&
      (await confirmedPage(tx, previous))
    )
      return true;
  }
  return false;
}

export async function validateNext(
  tx: Tx,
  order: MatrixSourceOrder,
  page: { items: unknown[]; hasMore: boolean; nextPosition: unknown },
  active: boolean,
) {
  const at = position(loadCursor(order.position));
  if (at.page && page.items.length > 10) fail(413, 'PAGE_TOO_LARGE');
  if (!page.hasMore) return;
  const next = position(page.nextPosition);
  if (at.page) {
    if (!next.page || Number(next.page) !== Number(at.page) + 1) fail(409, 'POSITION_MISMATCH');
  } else if (!next.cursor) fail(409, 'POSITION_MISMATCH');

  // Late evidence cannot advance the live chain, which may already be several pages ahead.
  if (!active) return;
  // V5 advances by page. Any change to the raw tuple can identify a new cursor.
  const stored = storeCursor(next);
  const cursor: Prisma.MatrixSourceOrderWhereInput = next.page
    ? {
        AND: (['offset', 'search_id', 'backtrace'] as const).map((key) => ({
          position: { path: [key], equals: stored[key] },
        })),
      }
    : { position: { equals: next } };
  const seen = await tx.matrixSourceOrder.findFirst({
    where: { ...chain(order), ...cursor },
    select: { id: true },
  });
  if (seen) fail(409, 'CURSOR_REPEATED');
}
