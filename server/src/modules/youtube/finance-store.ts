import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../../db/client.ts';
import { closureRequests, members } from '../../db/schema/youtube.ts';
import { problem } from './member-state.ts';
import { HttpFailure } from '../../http/failure.ts';
import { orderAmount } from '../../infra/decimal.ts';
import { PowerFailure } from '../../infra/powertokens.ts';
import type { YoutubeContext } from './context.ts';

export const uuid = z
  .string()
  .regex(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i)
  .toLowerCase()
  .refine((s) => s !== '00000000-0000-0000-0000-000000000000');
export const points = z
  .string()
  .regex(/^\d{1,11}(?:\.\d{1,4})?$/)
  .refine((v) => /[1-9]/.test(v));
export const canonical = (v: string) =>
  v
    .replace(/^0+(?=\d)/, '')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
export function amountFor(value: string, rate: string) {
  try {
    return orderAmount(value, canonical(rate));
  } catch {
    throw problem(400, 'INEXACT_AMOUNT', '积分须能按原汇率精确换算为最多六位小数的人民币金额');
  }
}
export function upstream(ctx: YoutubeContext) {
  if (!ctx.power) throw problem(503, 'POWER_NOT_CONFIGURED', '尚未配置中转服务');
  return ctx.power;
}
const issues: Record<string, string> = {
  invalid_integration_credential: '中转拒绝服务端凭据',
  key_not_found: '中转账户不存在或不属于此接入方',
  binding_not_disabled: '中转尚未确认旧 Key 已停用',
  account_not_shared: '中转账户共享状态已变更，请核对',
  license_not_allowed: '中转尚未开通授权同步权限',
  recharge_not_allowed: '中转尚未开通充值权限',
  refund_not_allowed: '中转尚未开通退款权限',
  refund_not_found: '中转未找到此退款单',
  receipt_not_found: '中转未找到与原充值单匹配的收据',
  refund_pending_settlement: '该账户有等待结算的请求或冻结中的退款',
  integration_busy: '中转繁忙，请稍后重试原操作',
  account_funds_present:
    '中转账户或 Key 有余额或欠款。有可退原单时，请到「积分充值单」打开该订单，发起原单退款，也可在中转结清。结清后重试关户。',
  account_pending_settlement: '中转有待结算请求或退款，请处理完成后重试',
  account_close_not_allowed: '此接入尚未开通关闭中转账户权限',
  account_not_exclusive: '中转账户独占状态已变更，请核对',
  refund_amount_unavailable: '可用余额或原单剩余可退款金额不足',
  recharge_conflict: '充值单或额度冲突，请核对原单',
  refund_conflict: '退款凭据或状态冲突，请核对原退款单',
  binding_mismatch: '中转回执未确认此 Key 的会员归属',
  invalid_receipt: '中转回执与原操作不符，请核对原单',
};
export function safeIssue(error: unknown) {
  if (error instanceof HttpFailure && error.publicMessage) return error.publicMessage;
  if (error instanceof PowerFailure && Object.hasOwn(issues, error.code)) return issues[error.code];
  return '中转请求未确认，请核对或重试原操作';
}
export function invalidReceipt(): never {
  throw new PowerFailure(503, 'invalid_receipt');
}

export async function lockMember(tx: Tx, id: string) {
  const [row] = await tx
    .select({
      id: members.id,
      keyId: members.keyId,
      cardId: members.cardId,
      provisionAttempted: members.provisionAttempted,
      email: members.email,
      revision: members.revision,
      archived: members.archived,
    })
    .from(members)
    .where(eq(members.id, id))
    .for('update');
  if (!row) throw problem(404, 'MEMBER_NOT_FOUND', '用户不存在');
  return row;
}
export async function requireOpen(
  tx: Tx,
  member: Pick<typeof members.$inferSelect, 'id' | 'archived'>,
  refundKey?: string,
) {
  const [closing] = await tx
    .select({ settlementKey: closureRequests.settlementKeyId })
    .from(closureRequests)
    .where(eq(closureRequests.memberId, member.id));
  if (member.archived || (closing && closing.settlementKey !== refundKey))
    throw problem(409, 'MEMBER_CLOSING', '会员正在关闭或已关闭，请核对归档记录');
}
export async function requireClear(tx: Tx, member: string, exceptOrder?: string) {
  const {
    rows: [row],
  } = await tx.execute<{ charge: boolean; refund: boolean }>(sql`
    select exists(select 1 from orders where member_id=${member} and state='unknown' and id is distinct from ${exceptOrder ?? null}::uuid) charge,
    exists(select 1 from order_refunds r join orders o on r.order_id=o.id where o.member_id=${member}
      and r.state in ('freezing','frozen','resolving')) refund`);
  if (row.charge) throw problem(409, 'RECHARGE_PENDING', '请先核对待入账的充值单');
  if (row.refund) throw problem(409, 'REFUND_PENDING', '请先处理该用户已有的退款单');
}
export type Reader = Pick<Db, 'select'>;
