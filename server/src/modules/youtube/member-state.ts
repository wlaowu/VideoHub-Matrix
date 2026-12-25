import { z } from 'zod';
import { and, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { cards, closureRequests, members } from '../../db/schema/youtube.ts';
import { HttpFailure } from '../../http/failure.ts';

export const problem = (status: number, code: string, message: string, retryAfter?: number) =>
  new HttpFailure(status, code, retryAfter, message);
export const shaId = z.string().regex(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i);
export { emailAddress } from './mail-code-address.ts';

// A deleted card still owns the upstream license until its revocation is acknowledged.
export const pendingLicense = sql<boolean>`(
  ${members.id} is not null and not ${members.archived}
  and (${members.keyId} is not null or ${members.provisionAttempted}
    or (${members.reviewState} = 'approved' and ${cards.enabled} and ${cards.revokedAt} is null))
  and (${cards.confirmedRevision} < ${cards.revision} or ${cards.syncError} is not null)
)`;

const expires = sql`${cards.activated} + ${cards.days} * interval '24 hours'`;
export async function cardState(db: Pick<Db, 'select'>, id: string) {
  const [card] = await db
    .select({
      id: cards.id,
      enabled: cards.enabled,
      device: cards.device,
      revision: cards.revision,
      confirmed: cards.confirmedRevision,
      syncError: cards.syncError,
      expires: sql<
        string | null
      >`to_char((${expires}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      state: sql<'deleted' | 'disabled' | 'unused' | 'expired' | 'active'>`case
        when ${cards.revokedAt} is not null then 'deleted'
        when not ${cards.enabled} then 'disabled'
        when ${cards.activated} is null then 'unused'
        when ${expires} <= clock_timestamp() then 'expired'
        else 'active' end`,
      member: members.id,
      review: members.reviewState,
      key: members.keyId,
      attempted: members.provisionAttempted,
      encrypted: members.encryptedKey,
      closing: closureRequests.memberId,
    })
    .from(cards)
    .leftJoin(members, and(eq(members.cardId, cards.id), eq(members.archived, false)))
    .leftJoin(closureRequests, eq(closureRequests.memberId, members.id))
    .where(eq(cards.id, id));
  if (!card) throw problem(404, 'CARD_NOT_FOUND', '卡密不存在');
  return card;
}

export type CardState = Awaited<ReturnType<typeof cardState>>;

// All account and finance mutations acquire the member lock before any card lock.
export async function lockCard(tx: Tx, id: string) {
  const [owner] = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.cardId, id), eq(members.archived, false)))
    .for('update');
  await tx.select({ id: cards.id }).from(cards).where(eq(cards.id, id)).for('update');
  const card = await cardState(tx, id);
  if (card.member !== (owner?.id ?? null))
    throw problem(409, 'LICENSE_CHANGED', '授权已变更，请刷新后核对');
  return card;
}
