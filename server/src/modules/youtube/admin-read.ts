import { and, desc, eq, ilike, isNull, or, sql, type SQLWrapper } from 'drizzle-orm';
import { z } from 'zod';
import {
  cards,
  closureRequests,
  memberOperations,
  memberReviewState,
  members,
} from '../../db/schema/youtube.ts';
import type { Db } from '../../db/client.ts';
import { pendingLicense, problem } from './member-state.ts';

type Reader = Pick<Db, 'select'>;
export const pageSize = 20;
export function pageOffset(query: URLSearchParams) {
  const raw = query.get('page') ?? '';
  const page = /^\+?\d+$/.test(raw) ? Number(raw) : 1;
  return Number.isInteger(page) && page >= 1 && page <= 100000 ? (page - 1) * pageSize : 0;
}
export function page<T>(rows: T[]) {
  return { items: rows.slice(0, pageSize), has_next: rows.length > pageSize };
}
export function search(query: URLSearchParams, ...columns: SQLWrapper[]) {
  const value = query.get('q')?.trim();
  if (!value) return undefined;
  const pattern = '%' + value.replace(/[\\%_]/g, '\\$&') + '%';
  return or(...columns.map((column) => ilike(sql`${column}::text`, pattern)));
}
export const timestamp = (column: SQLWrapper) =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const expires = sql`(${cards.activated} + ${cards.days} * interval '24 hours')`;
const cardFields = {
  id: cards.id,
  days: cards.days,
  enabled: cards.enabled,
  revision: cards.revision,
  confirmed_revision: cards.confirmedRevision,
  sync_pending: pendingLicense,
  sync_error: sql<string>`coalesce(${cards.syncError}, '')`,
  device_bound: sql<boolean>`${cards.device} is not null`,
  email: sql<string>`coalesce(${members.email}, '')`,
  member_id: sql<string>`coalesce(${members.id}::text, '')`,
  key_id: sql<string>`coalesce(${members.keyId}::text, '')`,
  closing_at: timestamp(closureRequests.requestedAt),
  deleted_at: timestamp(cards.revokedAt),
  activated_at: sql<string>`coalesce(${timestamp(cards.activated)}, '')`,
  expires_at: sql<string>`coalesce(${timestamp(expires)}, '')`,
  state: sql<string>`case when ${cards.revokedAt} is not null then 'deleted' when not ${cards.enabled} then 'disabled' when ${cards.activated} is null then 'unused' when ${expires}<=statement_timestamp() then 'expired' else 'active' end`,
};
function cardQuery(db: Reader) {
  return db
    .select(cardFields)
    .from(cards)
    .leftJoin(members, eq(members.cardId, cards.id))
    .leftJoin(closureRequests, eq(closureRequests.memberId, members.id));
}
function optionalDeletion<T extends { deleted_at: string }>(row: T) {
  const { deleted_at, ...fields } = row;
  return { ...fields, ...(deleted_at ? { deleted_at } : {}) };
}
export async function getCard(db: Reader, id: string, includeDeleted = false) {
  const [row] = await cardQuery(db).where(eq(cards.id, id));
  if (!row || (!includeDeleted && row.deleted_at))
    throw problem(404, 'CARD_NOT_FOUND', '卡密不存在');
  return optionalDeletion(row);
}
export async function listCards(db: Reader, query: URLSearchParams) {
  const available =
    query.get('available') === '1'
      ? and(eq(cards.enabled, true), isNull(cards.activated), isNull(members.id))
      : undefined;
  const rows = await cardQuery(db)
    .where(and(isNull(cards.revokedAt), available, search(query, cards.id, members.email)))
    .orderBy(desc(cards.createdAt), desc(cards.id))
    .limit(pageSize + 1)
    .offset(pageOffset(query));
  return page(rows.map(optionalDeletion));
}
function memberQuery(db: Reader) {
  return db
    .select({
      id: members.id,
      email: members.email,
      review: members.reviewState,
      label: members.label,
      profile_revision: members.revision,
      created_at: timestamp(members.createdAt),
      archived: members.archived,
      key_id: cardFields.key_id,
      generation: members.generation,
      provisioned: sql<boolean>`${members.encryptedKey} is not null`,
      provisioning_conflict: members.provisionConflict,
      closing_at: timestamp(closureRequests.requestedAt),
      close_issue: closureRequests.issue,
      card: cardFields,
    })
    .from(members)
    .leftJoin(cards, eq(members.cardId, cards.id))
    .leftJoin(closureRequests, eq(closureRequests.memberId, members.id));
}
function memberView(row: Awaited<ReturnType<typeof memberQuery>>[number]) {
  const { card, provisioning_conflict, close_issue, closing_at, ...member } = row;
  return {
    ...member,
    card: card?.id ? optionalDeletion(card) : null,
    sync_pending:
      !row.archived && ((row.review === 'approved' && !row.provisioned) || !!card?.sync_pending),
    ...(provisioning_conflict ? { provisioning_issue: 'binding_conflict' } : {}),
    ...(closing_at ? { closing_at } : {}),
    ...(close_issue ? { close_issue } : {}),
  };
}
export async function getMember(db: Reader, id: string) {
  const [row] = await memberQuery(db).where(eq(members.id, id));
  if (!row) throw problem(404, 'MEMBER_NOT_FOUND', '用户不存在');
  return memberView(row);
}
export async function listMembers(db: Reader, query: URLSearchParams) {
  const review = z
    .enum(memberReviewState.enumValues)
    .optional()
    .parse(query.get('review') || undefined);
  const rows = await memberQuery(db)
    .where(
      and(
        eq(members.archived, false),
        review && eq(members.reviewState, review),
        search(query, members.id, members.email, members.label),
      ),
    )
    .orderBy(desc(members.createdAt), desc(members.id))
    .limit(pageSize + 1)
    .offset(pageOffset(query));
  return page(rows.map(memberView));
}
export async function listArchives(db: Reader, query: URLSearchParams) {
  return page(
    await db
      .select({
        id: members.id,
        email: members.email,
        card_id: members.cardId,
        key_id: cardFields.key_id,
        closed_at: sql<string>`coalesce(${timestamp(closureRequests.closedAt)}, ${timestamp(memberOperations.createdAt)}, '')`,
        operator: sql<string>`coalesce(${closureRequests.requestedBy}, ${memberOperations.operator}, '')`,
        outcome: closureRequests.outcome,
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
      .limit(pageSize + 1)
      .offset(pageOffset(query)),
  );
}
