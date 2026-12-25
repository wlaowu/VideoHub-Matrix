import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client.ts';
import {
  cards,
  closureRequests,
  memberOperations,
  memberReviewState,
  members,
  orders,
} from '../../db/schema/youtube.ts';
import { HttpFailure } from '../../http/failure.ts';
import { search, timestamp } from './admin-read.ts';
import { pendingLicense } from './member-state.ts';
import { canonical } from './finance-store.ts';

const exportLimit = 5000;
const exportBytes = 8 * 1024 * 1024;
const exportKindSchema = z.enum(['members', 'operations', 'archives', 'cards', 'orders']);
export type AdminExportKind = z.infer<typeof exportKindSchema>;

const allowedParams = new Set(['kind', 'q', 'review', 'available']);

function tooLarge(): never {
  throw new HttpFailure(413, 'CSV_TOO_LARGE', undefined, '导出内容超过 8 MiB，请缩小筛选范围。');
}

function csvCell(raw: unknown): string {
  const value = raw === null || raw === undefined ? '' : String(raw);
  if (Buffer.byteLength(value) > exportBytes) tooLarge();
  // Spreadsheet importers may ignore leading whitespace, controls and format marks.
  const dangerous = /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠\t\r\n]/u.test(value);
  const safe = dangerous && !/^[-+]?\d+(?:\.\d+)?$/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

function buildCsv(headers: string[], rows: unknown[][]): string {
  const lines = ['\uFEFF' + headers.map(csvCell).join(',') + '\r\n'];
  let bytes = Buffer.byteLength(lines[0]);
  for (const row of rows.slice(0, exportLimit)) {
    const line = row.map(csvCell).join(',') + '\r\n';
    bytes += Buffer.byteLength(line);
    if (bytes > exportBytes) tooLarge();
    lines.push(line);
  }
  return lines.join('');
}

const reviewText: Record<string, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '未通过',
};

const cardStateText: Record<string, string> = {
  active: '有效',
  unused: '未激活',
  disabled: '已停用',
  expired: '已过期',
  deleted: '已删除',
};

const orderStateText: Record<string, string> = {
  draft: '待提交',
  unknown: '结果待核对',
  rejected: '中转已拒绝',
  paid: '已入账',
};

export async function exportAdminCsv(
  db: Db,
  query: URLSearchParams,
): Promise<{ filename: string; csv: string }> {
  for (const key of query.keys()) {
    if (!allowedParams.has(key)) throw new HttpFailure(400, 'INVALID_QUERY');
  }
  const parsedKind = exportKindSchema.safeParse(query.get('kind'));
  if (!parsedKind.success) throw new HttpFailure(400, 'INVALID_QUERY');
  const kind = parsedKind.data;
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const filename = (name: string, count: number) =>
    `videohub-${name}-${stamp}${count > exportLimit ? '-truncated-' + exportLimit : ''}.csv`;
  const expires = sql`(${cards.activated} + ${cards.days} * interval '24 hours')`;

  if (kind === 'members') {
    const reviewRaw = query.get('review') || undefined;
    const reviewParsed = z.enum(memberReviewState.enumValues).optional().safeParse(reviewRaw);
    if (!reviewParsed.success) throw new HttpFailure(400, 'INVALID_QUERY');
    const review = reviewParsed.data;
    const rows = await db
      .select({
        id: members.id,
        email: members.email,
        review: members.reviewState,
        label: members.label,
        card_id: sql<string>`coalesce(${cards.id}::text, '')`,
        card_state: sql<string>`case when ${cards.id} is null then '' when ${cards.revokedAt} is not null then 'deleted' when not ${cards.enabled} then 'disabled' when ${cards.activated} is null then 'unused' when ${expires}<=statement_timestamp() then 'expired' else 'active' end`,
        device_bound: sql<boolean>`coalesce(${cards.device} is not null, false)`,
        expires_at: sql<string>`coalesce(${timestamp(expires)}, '')`,
        created_at: timestamp(members.createdAt),
      })
      .from(members)
      .leftJoin(cards, eq(cards.id, members.cardId))
      .where(
        and(
          eq(members.archived, false),
          review ? eq(members.reviewState, review) : undefined,
          search(query, members.id, members.email, members.label),
        ),
      )
      .orderBy(desc(members.createdAt), desc(members.id))
      .limit(exportLimit + 1);

    return {
      filename: filename('members', rows.length),
      csv: buildCsv(
        [
          '用户编号',
          '用户邮箱',
          '注册审核',
          '客户备注名',
          '关联卡编号',
          '授权状态',
          '设备绑定',
          '到期时间(UTC)',
          '注册时间(UTC)',
        ],
        rows.map((r) => [
          r.id,
          r.email,
          reviewText[r.review] ?? r.review,
          r.label,
          r.card_id,
          r.card_state ? (cardStateText[r.card_state] ?? r.card_state) : '未绑卡',
          r.device_bound ? '已绑定' : '未绑定',
          r.expires_at,
          r.created_at,
        ]),
      ),
    };
  }

  if (kind === 'operations') {
    const rows = await db
      .select({
        id: memberOperations.id,
        member_id: memberOperations.memberId,
        email: members.email,
        action: memberOperations.action,
        operator: memberOperations.operator,
        details: sql<string>`coalesce(${memberOperations.detail}->>'details', '')`,
        created_at: timestamp(memberOperations.createdAt),
      })
      .from(memberOperations)
      .innerJoin(members, eq(members.id, memberOperations.memberId))
      .where(search(query, members.id, members.email, memberOperations.operator))
      .orderBy(desc(memberOperations.createdAt), desc(memberOperations.id))
      .limit(exportLimit + 1);

    return {
      filename: filename('member-operations', rows.length),
      csv: buildCsv(
        ['记录编号', '用户编号', '用户邮箱', '动作标识', '关联对象', '操作人', '操作时间(UTC)'],
        rows.map((r) => [
          r.id,
          r.member_id,
          r.email,
          r.action,
          r.details,
          r.operator,
          r.created_at,
        ]),
      ),
    };
  }

  if (kind === 'archives') {
    const rows = await db
      .select({
        id: members.id,
        email: members.email,
        operator: sql<string>`coalesce(${closureRequests.requestedBy}, ${memberOperations.operator}, '')`,
        outcome: sql<string>`coalesce(${closureRequests.outcome}::text, '')`,
        closed_at: sql<string>`coalesce(${timestamp(closureRequests.closedAt)}, ${timestamp(memberOperations.createdAt)}, '')`,
      })
      .from(members)
      .leftJoin(closureRequests, eq(closureRequests.memberId, members.id))
      .leftJoin(
        memberOperations,
        and(eq(memberOperations.memberId, members.id), eq(memberOperations.action, 'deleted')),
      )
      .where(and(eq(members.archived, true), search(query, members.email, members.id)))
      .orderBy(
        sql`coalesce(${closureRequests.closedAt}, ${memberOperations.createdAt}) desc nulls last`,
        desc(members.id),
      )
      .limit(exportLimit + 1);

    return {
      filename: filename('archived-members', rows.length),
      csv: buildCsv(
        ['用户编号', '用户邮箱', '归档操作人', '中转核对结果', '归档时间(UTC)'],
        rows.map((r) => [r.id, r.email, r.operator, r.outcome, r.closed_at]),
      ),
    };
  }

  if (kind === 'cards') {
    const available =
      query.get('available') === '1'
        ? and(eq(cards.enabled, true), isNull(cards.activated), isNull(members.id))
        : undefined;
    const rows = await db
      .select({
        id: cards.id,
        email: sql<string>`coalesce(${members.email}, '')`,
        days: cards.days,
        state: sql<string>`case when ${cards.revokedAt} is not null then 'deleted' when not ${cards.enabled} then 'disabled' when ${cards.activated} is null then 'unused' when ${expires}<=statement_timestamp() then 'expired' else 'active' end`,
        pending: pendingLicense,
        activated_at: sql<string>`coalesce(${timestamp(cards.activated)}, '')`,
        expires_at: sql<string>`coalesce(${timestamp(expires)}, '')`,
        created_at: timestamp(cards.createdAt),
      })
      .from(cards)
      .leftJoin(members, eq(members.cardId, cards.id))
      .where(and(isNull(cards.revokedAt), available, search(query, cards.id, members.email)))
      .orderBy(desc(cards.createdAt), desc(cards.id))
      .limit(exportLimit + 1);

    return {
      filename: filename('cards', rows.length),
      csv: buildCsv(
        [
          '卡编号',
          '绑定用户',
          '授权总天数',
          '授权状态',
          '中转同步',
          '起算时间(UTC)',
          '到期时间(UTC)',
          '签发时间(UTC)',
        ],
        rows.map((r) => [
          r.id,
          r.email,
          r.days,
          cardStateText[r.state] ?? r.state,
          r.email ? (r.pending ? '待同步' : '已确认') : '待绑用户',
          r.activated_at,
          r.expires_at,
          r.created_at,
        ]),
      ),
    };
  }

  const rows = await db
    .select({
      id: orders.id,
      email: members.email,
      points: orders.points,
      rate: orders.rate,
      amount: orders.amount,
      state: orders.state,
      receipt: sql<string>`coalesce(${orders.receipt}, '')`,
      created_at: timestamp(orders.createdAt),
    })
    .from(orders)
    .innerJoin(members, eq(orders.memberId, members.id))
    .where(search(query, orders.id, orders.receipt, members.email))
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(exportLimit + 1);

  return {
    filename: filename('orders', rows.length),
    csv: buildCsv(
      [
        '充值单号',
        '用户邮箱',
        '下单积分',
        '执行汇率(分/元)',
        '结算金额(元)',
        '入账状态',
        '中转收据号',
        '创建时间(UTC)',
      ],
      rows.map((r) => [
        r.id,
        r.email,
        canonical(r.points),
        canonical(r.rate),
        canonical(r.amount),
        orderStateText[r.state] ?? r.state,
        r.receipt,
        r.created_at,
      ]),
    ),
  };
}
