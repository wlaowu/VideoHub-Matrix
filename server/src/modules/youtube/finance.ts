import { z } from 'zod';
import { HttpFailure } from '../../http/failure.ts';
import type { YoutubeContext } from './context.ts';
import { closeMember } from './closure.ts';
import { uuid } from './finance-store.ts';
import { createOrder, listOrders, submitOrder } from './orders.ts';
import { freezeRefund, listRefunds, reviewRefund, updateRefund } from './refunds.ts';
export { startFinanceWorker, reconcileFinance } from './compensation.ts';

function match(method: string, path: string) {
  if (!path.startsWith('/admin-api/')) return null;
  const tail = path.slice('/admin-api/'.length);
  if (tail === 'orders') {
    if (method === 'GET') return { action: 'orders' } as const;
    if (method === 'POST') return { action: 'create' } as const;
  }
  const [group, id, resource, refund, op, ...extra] = tail.split('/');
  const parsed = uuid.safeParse(id);
  if (!parsed.success || extra.length) return null;
  if (group === 'members' && method === 'POST' && resource === 'delete' && refund === undefined)
    return { action: 'delete', id: parsed.data } as const;
  if (group !== 'orders') return null;
  if (method === 'POST' && resource === 'submit' && refund === undefined)
    return { action: 'submit', id: parsed.data } as const;
  if (resource !== 'refunds') return null;
  if (refund === undefined) {
    if (method === 'GET') return { action: 'refunds', id: parsed.data } as const;
    if (method === 'POST') return { action: 'freeze', id: parsed.data } as const;
  }
  const f = uuid.safeParse(refund);
  if (f.success && method === 'POST' && (op === 'retry' || op === 'resolve' || op === 'review'))
    return { action: op, id: parsed.data, refund: f.data } as const;
  return null;
}
export function financeRoute(method: string, pathname: string): boolean {
  return match(method, pathname) !== null;
}
export async function handleFinance(
  ctx: YoutubeContext,
  method: string,
  target: URL,
  input: unknown,
) {
  const r = match(method, target.pathname);
  if (!r) throw new HttpFailure(404, 'ROUTE_NOT_FOUND');
  switch (r.action) {
    case 'orders':
      return listOrders(ctx, target);
    case 'create':
      return createOrder(ctx, input);
    case 'submit':
      z.strictObject({}).parse(input);
      return submitOrder(ctx, r.id);
    case 'delete':
      return closeMember(ctx, r.id, input);
    case 'refunds':
      return listRefunds(ctx, r.id, target);
    case 'freeze':
      return freezeRefund(ctx, r.id, input);
    case 'retry':
      z.strictObject({}).parse(input);
      return updateRefund(ctx, r.id, r.refund);
    case 'review':
      return reviewRefund(ctx, r.id, r.refund, input);
    case 'resolve':
      return updateRefund(ctx, r.id, r.refund, z.object({}).passthrough().parse(input));
  }
}
