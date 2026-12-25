import { logFailure } from '../../infra/failure-log.ts';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { closureRequests, orders, refunds } from '../../db/schema/youtube.ts';
import type { YoutubeContext } from './context.ts';
import { retryClosure } from './closure.ts';
import { submitOrder } from './orders.ts';
import { updateRefund } from './refunds.ts';
import { reconcileAccess } from './provision.ts';
import { scanWindow, batchSize } from './finance-scan.ts';

export type FinanceHealth = 'idle' | 'ok' | 'attention' | 'failed';
export async function reconcileFinance(
  ctx: YoutubeContext,
  signal?: AbortSignal,
): Promise<FinanceHealth> {
  const { db } = ctx;
  let scanned = 0,
    attention = false;
  let failure: { cause: unknown } | undefined;
  // Keep separate budgets. A long-running lane must not consume the next one's turn.
  const work = [
    () => reconcileAccess(ctx, signal, 'revoke'),
    async () => {
      const scan = scanWindow(db, 'orders', orders.createdAt, orders.id);
      const rows = await db
        .select({ id: orders.id, ...scan.fields })
        .from(orders)
        .where(and(eq(orders.state, 'unknown'), scan.where))
        .orderBy(orders.createdAt, orders.id)
        .limit(batchSize);
      return scan.run(rows, signal, async (o) => {
        const result = await submitOrder(ctx, o.id, true);
        if (result.state === 'unknown') throw new Error('RECHARGE_UNCONFIRMED');
      });
    },
    async () => {
      const scan = scanWindow(db, 'refunds', refunds.createdAt, refunds.id);
      const rows = await db
        .select({ id: refunds.id, order: refunds.orderId, ...scan.fields })
        .from(refunds)
        .where(and(inArray(refunds.state, ['freezing', 'resolving']), scan.where))
        .orderBy(refunds.createdAt, refunds.id)
        .limit(batchSize);
      return scan.run(rows, signal, async (f) => {
        const result = await updateRefund(ctx, f.order, f.id, undefined, true);
        if (result.review) attention = true;
        else if (result.state === 'resolving' || result.state === 'freezing')
          throw new Error('REFUND_UNCONFIRMED');
      });
    },
    async () => {
      const scan = scanWindow(
        db,
        'closures',
        closureRequests.requestedAt,
        closureRequests.memberId,
      );
      const rows = await db
        .select({ id: closureRequests.memberId, ...scan.fields })
        .from(closureRequests)
        .where(and(isNull(closureRequests.closedAt), scan.where))
        .orderBy(closureRequests.requestedAt, closureRequests.memberId)
        .limit(batchSize);
      return scan.run(rows, signal, async (row) => {
        const result = await retryClosure(ctx, row.id);
        if (!result?.completed) attention = true;
      });
    },
    () => reconcileAccess(ctx, signal, 'remaining'),
  ];
  for (const run of work) {
    if (signal?.aborted) break;
    try {
      scanned += await run();
    } catch (cause) {
      failure ??= { cause };
    }
  }
  if (failure) throw new Error('FINANCE_RECONCILIATION_INCOMPLETE', failure);
  return attention ? 'attention' : scanned ? 'ok' : 'idle';
}
export function startFinanceWorker(
  ctx: YoutubeContext,
  heartbeat?: (health: FinanceHealth) => void,
) {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void>;
  function tick() {
    running = reconcileFinance(ctx, controller.signal)
      .catch((error: unknown): FinanceHealth => {
        logFailure('FINANCE_RECONCILIATION_INCOMPLETE', error);
        return 'failed';
      })
      .then((health) => {
        if (!controller.signal.aborted) {
          heartbeat?.(health);
          timer = setTimeout(tick, 60000).unref();
        }
      });
  }
  tick();
  return async () => {
    controller.abort();
    clearTimeout(timer);
    await running;
  };
}
