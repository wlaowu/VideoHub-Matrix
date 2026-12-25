import { getTableColumns, and, desc, eq, sql } from 'drizzle-orm';
import { recordOperation as audit } from './timeline.ts';
import { page, pageSize, pageOffset, search, timestamp } from './admin-read.ts';
import { z } from 'zod';
import type { Tx } from '../../db/client.ts';
import { orders, members } from '../../db/schema/youtube.ts';
import { problem } from './member-state.ts';
import { integrationId } from '../../infra/crypto.ts';
import { PowerFailure } from '../../infra/powertokens.ts';
import type { YoutubeContext } from './context.ts';
import {
  amountFor,
  canonical,
  invalidReceipt,
  lockMember,
  points,
  requireClear,
  requireOpen,
  safeIssue,
  upstream,
  uuid,
  type Reader,
} from './finance-store.ts';

const fields = { ...getTableColumns(orders), createdAt: timestamp(orders.createdAt) };
const draftInput = z.strictObject({ id: uuid, member_id: uuid, points, rate: points });
const receipt = z.object({
  external_order_id: z.string(),
  key_id: z.string(),
  currency: z.literal('CNY'),
  receipt_id: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[^\p{Cc}]+$/u),
  amount: z
    .string()
    .max(64)
    .regex(/^\d+(?:\.\d+)?$/),
});
export function orderView(o: typeof orders.$inferSelect, email: string) {
  return {
    id: o.id,
    member_id: o.memberId,
    key_id: o.keyId,
    email,
    points: canonical(o.points),
    rate: canonical(o.rate),
    amount: canonical(o.amount),
    created_at: o.createdAt,
    state: o.state,
    receipt: o.receipt ?? '',
    issue: o.issue ?? '',
  };
}
export async function getOrder(db: Reader, id: string) {
  const [order] = await db.select(fields).from(orders).where(eq(orders.id, id));
  if (!order) throw problem(404, 'ORDER_NOT_FOUND', '充值单不存在');
  return order;
}
export async function lockOrderMember(tx: Tx, id: string) {
  const initial = await getOrder(tx, id);
  const member = await lockMember(tx, initial.memberId);
  const [order] = await tx.select(fields).from(orders).where(eq(orders.id, id)).for('update');
  return { order, member };
}
export async function listOrders(ctx: YoutubeContext, target: URL) {
  const rows = await ctx.db
    .select({ order: fields, email: members.email })
    .from(orders)
    .innerJoin(members, eq(orders.memberId, members.id))
    .where(search(target.searchParams, orders.id, orders.receipt, members.email))
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(pageSize + 1)
    .offset(pageOffset(target.searchParams));
  return page(rows.map((r) => orderView(r.order, r.email)));
}
export async function createOrder(ctx: YoutubeContext, input: unknown) {
  const body = draftInput.parse(input);
  return ctx.db.transaction(async (tx) => {
    const member = await lockMember(tx, body.member_id);
    const [existing] = await tx.select(fields).from(orders).where(eq(orders.id, body.id));
    if (existing) {
      if (
        existing.memberId !== member.id ||
        canonical(existing.points) !== canonical(body.points) ||
        canonical(existing.rate) !== canonical(body.rate)
      )
        throw problem(409, 'ORDER_ID_CONFLICT', '同一充值单号的参数发生变化，请核对原单');
      return orderView(existing, member.email);
    }
    await requireOpen(tx, member);
    if (!member.keyId) throw problem(409, 'KEY_NOT_PROVISIONED', '请先完成中转账户开通');
    if (canonical(body.rate) !== canonical(ctx.pointsPerYuan ?? '10'))
      throw problem(409, 'RATE_CHANGED', '汇率已变动，请重新核对金额');
    const [order] = await tx
      .insert(orders)
      .values({
        id: body.id,
        memberId: member.id,
        keyId: member.keyId,
        points: body.points,
        rate: body.rate,
        amount: amountFor(body.points, body.rate),
      })
      .onConflictDoNothing()
      .returning(fields);
    if (!order) throw problem(409, 'ORDER_ID_CONFLICT', '同一充值单号的参数发生变化，请核对原单');
    await audit(tx, member.id, 'recharge_created', order.id);
    return orderView(order, member.email);
  });
}
export async function submitOrder(ctx: YoutubeContext, id: string, recovery = false) {
  const claim = await ctx.db.transaction(async (tx) => {
    const { order, member } = await lockOrderMember(tx, id);
    if (order.state === 'paid' || (recovery && order.state !== 'unknown'))
      return { order, member, send: false, previous: order.state };
    await requireOpen(tx, member);
    if (member.keyId !== order.keyId)
      throw problem(409, 'KEY_CHANGED', '会员的中转绑定已变化，请核对原充值单');
    await requireClear(tx, member.id, id);
    const [claimed] = await tx
      .update(orders)
      .set({ state: 'unknown', revision: order.revision + 1n })
      .where(eq(orders.id, id))
      .returning(fields);
    return { order: claimed, member, send: true, previous: order.state };
  });
  const { order, member } = claim;
  if (!claim.send) return orderView(order, member.email);
  let state: typeof order.state = 'unknown',
    issue = '',
    receiptId: string | null = null,
    sent = false;
  try {
    const power = upstream(ctx);
    await power.memberStatus(member.id, order.keyId);
    const current = await getOrder(ctx.db, id);
    if (current.state !== 'unknown' || current.revision !== order.revision)
      return orderView(current, member.email);
    sent = true;
    const result = receipt.safeParse(
      await power.request(
        'recharge',
        { external_order_id: id, key_id: order.keyId, amount: canonical(order.amount) },
        integrationId(id, 'recharge'),
      ),
    );
    if (
      !result.success ||
      result.data.external_order_id !== id ||
      result.data.key_id !== order.keyId ||
      canonical(result.data.amount) !== canonical(order.amount)
    )
      invalidReceipt();
    state = 'paid';
    receiptId = result.data.receipt_id;
  } catch (error) {
    issue = safeIssue(error);
    if (!sent) state = claim.previous;
    else if (
      claim.previous !== 'unknown' &&
      error instanceof PowerFailure &&
      ((error.status === 403 && error.code === 'recharge_not_allowed') ||
        (error.status === 400 && error.code === 'invalid_request') ||
        (error.status === 404 && error.code === 'key_not_found'))
    )
      state = 'rejected';
  }
  if (sent) ctx.power?.invalidateWallet(order.keyId);
  return ctx.db.transaction(async (tx) => {
    // Audit inserts also lock the parent through the member foreign key.
    await lockMember(tx, member.id);
    const [final] = await tx
      .update(orders)
      .set({
        state,
        issue,
        receipt: receiptId,
        revision: order.revision + 1n,
        ...(state === 'paid' ? { paidAt: sql`statement_timestamp()` } : {}),
      })
      .where(
        and(eq(orders.id, id), eq(orders.state, 'unknown'), eq(orders.revision, order.revision)),
      )
      .returning(fields);
    if (final?.state === 'paid') await audit(tx, member.id, 'recharge_paid', id);
    return orderView(final ?? (await getOrder(tx, id)), member.email);
  });
}
