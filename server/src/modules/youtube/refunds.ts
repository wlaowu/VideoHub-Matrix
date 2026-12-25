import { getTableColumns, and, desc, eq, sql } from 'drizzle-orm';
import { recordOperation as audit } from './timeline.ts';
import { page, pageSize, pageOffset, timestamp } from './admin-read.ts';
import { z } from 'zod';
import { memberOperations, orders, refunds } from '../../db/schema/youtube.ts';
import type { Tx } from '../../db/client.ts';
import { problem } from './member-state.ts';
import { integrationId } from '../../infra/crypto.ts';
import { PowerFailure } from '../../infra/powertokens.ts';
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
import { getOrder, lockOrderMember } from './orders.ts';
import type { YoutubeContext } from './context.ts';

const fields = { ...getTableColumns(refunds), createdAt: timestamp(refunds.createdAt) };
const textField = (bytes: number) =>
  z
    .string()
    .trim()
    .min(1)
    .refine((s) => Buffer.byteLength(s) <= bytes && !s.includes('\0'));
const createInput = z.strictObject({ id: uuid, points, reason: textField(1000) });
const resolution = z.strictObject({
  outcome: z.enum(['transferred', 'cancelled']),
  reference: textField(128),
});
type Refund = typeof refunds.$inferSelect;
type Order = typeof orders.$inferSelect;
const receipt = z.object({
  refund_id: z.string(),
  key_id: z.string(),
  external_order_id: z.string(),
  receipt_id: z.string(),
  currency: z.literal('CNY'),
  amount: z
    .string()
    .max(64)
    .regex(/^\d+(?:\.\d+)?$/),
  state: z.enum(['frozen', 'transferred', 'cancelled']),
});
function match(raw: unknown, f: Refund, o: Order) {
  const r = receipt.safeParse(raw);
  if (
    !r.success ||
    r.data.refund_id !== f.id ||
    r.data.key_id !== o.keyId ||
    r.data.external_order_id !== o.id ||
    r.data.receipt_id !== o.receipt ||
    canonical(r.data.amount) !== canonical(f.amount)
  )
    invalidReceipt();
  return r.data.state;
}
// Stable markers survive a restart. Once a conflicting receipt is seen, only
// read the original refund until the relay establishes a verifiable result.
const reviews = {
  refund_check: '原请求可能仍在处理中。已暂停重复提交，仅查询原单。请联系中转核对，勿重复转账。',
  refund_transferred: '中转显示已退款，与本地凭据不符。请核实实际转账记录后登记核对凭据。',
  refund_cancelled: '中转显示已取消，与本地凭据不符。请核实没有发生转账后登记核对凭据。',
};
function reviewCode(f: Refund) {
  return f.issue && Object.hasOwn(reviews, f.issue) ? (f.issue as keyof typeof reviews) : undefined;
}
function view(f: Refund) {
  const review = reviewCode(f);
  return {
    id: f.id,
    order_id: f.orderId,
    points: canonical(f.points),
    amount: canonical(f.amount),
    reason: f.reason,
    created_at: f.createdAt,
    state: f.state,
    outcome: f.outcome ?? '',
    reference: f.reference ?? '',
    issue: review ? reviews[review] : (f.issue ?? ''),
    ...(review
      ? {
          review:
            review === 'refund_check'
              ? 'pending'
              : review === 'refund_transferred'
                ? 'transferred'
                : 'cancelled',
        }
      : {}),
  };
}
async function getRefund(db: Reader, id: string) {
  const [f] = await db.select(fields).from(refunds).where(eq(refunds.id, id));
  return f;
}
export async function listRefunds(ctx: YoutubeContext, id: string, target: URL) {
  await getOrder(ctx.db, id);
  const rows = await ctx.db
    .select(fields)
    .from(refunds)
    .where(eq(refunds.orderId, id))
    .orderBy(
      sql`case when ${refunds.state} in ('freezing','frozen','resolving') then 0 else 1 end`,
      desc(refunds.createdAt),
      desc(refunds.id),
    )
    .limit(pageSize + 1)
    .offset(pageOffset(target.searchParams));
  return page(rows.map(view));
}
function refundable(o: Order) {
  if (o.state !== 'paid' || !o.receipt)
    throw problem(409, 'ORDER_UNPAID', '仅可退还已确认入账的充值单');
}
async function claimRefund(
  tx: Tx,
  f: Refund,
  changes: Partial<Pick<Refund, 'state' | 'outcome' | 'reference'>> = {},
) {
  const [next] = await tx
    .update(refunds)
    .set({ ...changes, revision: f.revision + 1n })
    .where(and(eq(refunds.id, f.id), eq(refunds.revision, f.revision)))
    .returning(fields);
  if (!next) throw problem(409, 'REFUND_CHANGED', '退款状态已变化，请刷新后核对原单');
  return next;
}
export async function freezeRefund(ctx: YoutubeContext, orderId: string, input: unknown) {
  const body = createInput.parse(input);
  const c = await ctx.db.transaction(async (tx) => {
    const { order, member } = await lockOrderMember(tx, orderId);
    refundable(order);
    const prior = await getRefund(tx, body.id);
    if (
      prior &&
      (prior.orderId !== order.id ||
        canonical(prior.points) !== canonical(body.points) ||
        prior.reason !== body.reason)
    )
      throw problem(409, 'REFUND_ID_CONFLICT', '同一退款单号的参数发生变化，请核对原单');
    if (prior && prior.state !== 'freezing') return { order, f: prior, send: false, first: false };
    await requireOpen(tx, member, order.keyId);
    if (member.keyId !== order.keyId)
      throw problem(409, 'KEY_CHANGED', '会员的中转绑定已变化，请核对原充值单');
    if (prior) return { order, f: await claimRefund(tx, prior), send: true, first: false };
    await requireClear(tx, member.id);
    const amount = amountFor(body.points, order.rate);
    const {
      rows: [limit],
    } = await tx.execute<{ exceeds: boolean; unavailable: boolean }>(sql`
      select ${amount}::numeric > ${order.amount}::numeric exceeds,
       ${amount}::numeric + coalesce(sum(amount),0) > ${order.amount}::numeric unavailable
       from order_refunds where order_id=${order.id} and state='transferred'`);
    if (limit.exceeds) throw problem(400, 'REFUND_EXCEEDS_ORDER', '退款金额超过原充值单金额');
    const [f] = await tx
      .insert(refunds)
      .values({
        id: body.id,
        orderId,
        amount,
        points: body.points,
        reason: body.reason,
        state: limit.unavailable ? 'rejected' : 'freezing',
        issue: limit.unavailable ? '原单剩余可退款金额不足' : null,
      })
      .onConflictDoNothing()
      .returning(fields);
    if (!f) throw problem(409, 'REFUND_ID_CONFLICT', '同一退款单号的参数发生变化，请核对原单');
    await audit(tx, member.id, 'refund_created', f.id);
    if (limit.unavailable) await audit(tx, member.id, 'refund_rejected', f.id);
    return { order, f, send: !limit.unavailable, first: true };
  });
  return c.send ? exchange(ctx, c.order, c.f, c.first) : view(c.f);
}
export async function updateRefund(
  ctx: YoutubeContext,
  orderId: string,
  id: string,
  input?: unknown,
  recovery = false,
) {
  const intent = input === undefined ? undefined : resolution.parse(input);
  const c = await ctx.db.transaction(async (tx) => {
    const { order, member } = await lockOrderMember(tx, orderId);
    refundable(order);
    const f = await getRefund(tx, id);
    if (!f || f.orderId !== orderId) throw problem(404, 'REFUND_NOT_FOUND', '原单下未找到此退款单');
    if (intent && reviewCode(f)) throw problem(409, 'REFUND_REVIEW_REQUIRED', '请先核对原退款单。');
    const first = !!intent && f.state === 'frozen';
    if (intent && !first && (intent.outcome !== f.outcome || intent.reference !== f.reference))
      throw problem(409, 'REFUND_INTENT_CHANGED', '当前退款状态或原确认凭据已变化，请核对原退款单');
    if (
      !['freezing', 'frozen', 'resolving'].includes(f.state) ||
      (recovery && f.state === 'frozen')
    )
      return { order, f, send: false, first: false };
    await requireOpen(tx, member, order.keyId);
    if (member.keyId !== order.keyId)
      throw problem(409, 'KEY_CHANGED', '会员的中转绑定已变化，请核对原充值单');
    const next = await claimRefund(tx, f, first ? { ...intent, state: 'resolving' } : {});
    return { order, f: next, send: true, first };
  });
  return c.send ? exchange(ctx, c.order, c.f, c.first, recovery) : view(c.f);
}
const denied = new Set([
  'invalid_request',
  'refund_not_allowed',
  'receipt_not_found',
  'refund_pending_settlement',
  'refund_amount_unavailable',
]);
async function exchange(
  ctx: YoutubeContext,
  o: Order,
  f: Refund,
  first: boolean,
  recovery = false,
) {
  const pair = { refund_id: f.id, key_id: o.keyId };
  const review = reviewCode(f);
  const readOnly = !!review || f.state === 'frozen';
  let { state, outcome, reference } = f,
    issue = '',
    sent = false,
    lookupFailed = false;
  function applyReceipt(raw: unknown, firstDenied = false) {
    const next = match(raw, f, o);
    issue = '';
    if (next === 'frozen') {
      if (firstDenied) {
        state = 'frozen';
        outcome = null;
        reference = null;
        issue = '中转拒绝此次确认，款项仍冻结。请核对凭据后重新提交。';
      } else if (state === 'resolving' || (review && review !== 'refund_check')) {
        // A read cannot fence a previous write that is still in flight.
        issue = review || 'refund_check';
      } else state = 'frozen';
    } else if (next === outcome && reference && (!review || review === 'refund_check')) {
      state = next;
    } else {
      issue = next === 'transferred' ? 'refund_transferred' : 'refund_cancelled';
    }
  }
  try {
    const power = upstream(ctx);
    await power.memberStatus(o.memberId, o.keyId);
    // A concurrent recovery may have finished the original intent while we
    // checked ownership. Its newer revision also fences dispatch after closure.
    const current = await getRefund(ctx.db, f.id);
    if (current.revision !== f.revision) return view(current);
    sent = true;
    let raw: unknown;
    if (readOnly) raw = await power.request('refunds/status', pair);
    else if (state === 'freezing')
      raw = await power.request(
        'refunds/freeze',
        {
          ...pair,
          external_order_id: o.id,
          receipt_id: o.receipt,
          amount: canonical(f.amount),
          reason: f.reason,
        },
        integrationId(f.id, 'freeze'),
      );
    else if (state === 'resolving')
      raw = await power.request(
        'refunds/resolve',
        { ...pair, outcome, reference },
        integrationId(f.id, JSON.stringify(['resolve', outcome, reference])),
      );
    applyReceipt(raw);
  } catch (error) {
    if (
      recovery &&
      review &&
      !(
        error instanceof PowerFailure &&
        sent &&
        error.status === 404 &&
        error.code === 'refund_not_found'
      )
    )
      throw error;
    issue = review ?? safeIssue(error);
    if (first && !sent) {
      // Ownership verification failed before this first mutation left the process.
      // CAS below prevents undoing a concurrent attempt, which may already have sent it.
      state = f.state === 'freezing' ? 'rejected' : 'frozen';
      outcome = null;
      reference = null;
    } else if (
      sent &&
      !readOnly &&
      error instanceof PowerFailure &&
      error.status >= 400 &&
      error.status < 500
    ) {
      const conflict = error.status === 409 && error.code === 'refund_conflict';
      if (first && state === 'freezing' && denied.has(error.code)) state = 'rejected';
      else if (conflict || denied.has(error.code)) {
        issue = 'refund_check';
        try {
          applyReceipt(
            await upstream(ctx).request('refunds/status', pair),
            first && state === 'resolving' && conflict,
          );
        } catch (error) {
          lookupFailed = !(
            error instanceof PowerFailure &&
            error.status === 404 &&
            error.code === 'refund_not_found'
          );
          // In particular, a 404 does not prove the original freeze cannot arrive later.
        }
      }
    }
  }
  if (sent) ctx.power?.invalidateWallet(o.keyId);
  const result = await ctx.db.transaction(async (tx) => {
    await lockMember(tx, o.memberId);
    // Match the original reservation even if another operator has already resolved it.
    const [saved] = await tx
      .update(refunds)
      .set({ state, outcome, reference, issue, revision: f.revision + 1n })
      .where(
        and(eq(refunds.id, f.id), eq(refunds.revision, f.revision), eq(refunds.state, f.state)),
      )
      .returning(fields);
    if (saved && state !== f.state && !(f.state === 'resolving' && state === 'frozen'))
      await audit(tx, o.memberId, 'refund_' + state, f.id);
    if (saved && reviewCode(saved) && saved.issue !== f.issue)
      await audit(tx, o.memberId, 'refund_review_required', f.id);
    return view(saved ?? (await getRefund(tx, f.id))!);
  });
  if (recovery && lookupFailed) throw new Error('REFUND_LOOKUP_FAILED');
  return result;
}

// Manual reconciliation can attest only a terminal result independently
// re-read from the relay. Never accept an operator override of a 404/frozen.
export async function reviewRefund(
  ctx: YoutubeContext,
  orderId: string,
  id: string,
  input: unknown,
) {
  const proof = resolution.parse(input);
  const changed = () =>
    problem(409, 'REFUND_CHANGED', '中转结果或原退款单已变化，请刷新后重新核对。');
  const f = await getRefund(ctx.db, id);
  if (!f || f.orderId !== orderId || reviewCode(f) !== 'refund_' + proof.outcome) throw changed();
  const order = await getOrder(ctx.db, orderId);
  refundable(order);
  const power = upstream(ctx);
  await power.memberStatus(order.memberId, order.keyId);
  const actual = match(
    await power.request('refunds/status', { refund_id: id, key_id: order.keyId }),
    f,
    order,
  );
  if (actual !== proof.outcome) throw changed();
  power.invalidateWallet(order.keyId);
  return ctx.db.transaction(async (tx) => {
    const { member, order: current } = await lockOrderMember(tx, orderId);
    await requireOpen(tx, member, order.keyId);
    if (
      member.keyId !== order.keyId ||
      current.receipt !== order.receipt ||
      current.state !== 'paid'
    )
      throw changed();
    const [saved] = await tx
      .update(refunds)
      .set({
        state: actual,
        ...proof,
        issue: '',
        revision: f.revision + 1n,
      })
      .where(
        and(
          eq(refunds.id, id),
          eq(refunds.revision, f.revision),
          eq(refunds.state, f.state),
          eq(refunds.issue, f.issue!),
        ),
      )
      .returning(fields);
    if (!saved) throw changed();
    await tx.insert(memberOperations).values({
      memberId: member.id,
      action: 'refund_reviewed',
      operator: 'admin',
      detail: {
        details: id,
        original_outcome: f.outcome,
        original_reference: f.reference,
        confirmed: actual,
        proof: proof.reference,
      },
    });
    await audit(tx, member.id, 'refund_' + actual, id);
    return view(saved);
  });
}
