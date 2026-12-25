import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { cards, members } from '../../db/schema/youtube.ts';
import type { Tx } from '../../db/client.ts';
import { syncChangedCard } from './provision.ts';
import type { YoutubeContext } from './context.ts';
import { getCard } from './admin-read.ts';
import { problem } from './member-state.ts';
import { recordOperation } from './timeline.ts';

export const profileRevision = z
  .union([z.number().int().safe().transform(BigInt), z.bigint()])
  .pipe(
    z
      .bigint()
      .nonnegative()
      .max(2n ** 63n - 1n),
  );
const revision = profileRevision.pipe(z.bigint().positive());
const days = z.number().int().min(1).max(3652058);
function validateEndDate(start: string, days: number) {
  if ((start ? Date.parse(start) : Date.now()) + days * 86400000 >= Date.UTC(10000, 0, 1))
    throw problem(400, 'INVALID_DAYS', '到期日期超出支持范围');
}
export async function createCards(ctx: YoutubeContext, input: unknown) {
  const request = z
    .strictObject({
      days,
      count: z.number().int().min(1).max(100).optional(),
    })
    .parse(input);
  validateEndDate('', request.days);
  const issued = Array.from({ length: request.count ?? 1 }, () => ({
    id: randomUUID(),
    code: randomBytes(32).toString('base64url'),
  }));
  await ctx.db.insert(cards).values(
    issued.map(({ id, code }) => ({
      id,
      days: request.days,
      digest: createHash('sha256').update(code).digest('hex'),
    })),
  );
  return request.count === undefined ? issued[0] : { items: issued };
}

const cardChanged = () => problem(409, 'CARD_VERSION_CONFLICT', '卡密已被修改，请刷新后核对');

async function lockAdminCard(tx: Tx, id: string) {
  const [owner] = await tx.select({ id: members.id }).from(members).where(eq(members.cardId, id));
  if (owner)
    await tx.select({ id: members.id }).from(members).where(eq(members.id, owner.id)).for('update');
  await tx.select({ id: cards.id }).from(cards).where(eq(cards.id, id)).for('update');
  const card = await getCard(tx, id, true);
  // A concurrent activation may bind this card before we acquire its lock.
  // Conflict instead of taking the newly discovered member lock out of order.
  if (card.member_id !== (owner?.id ?? '')) throw cardChanged();
  if (card.closing_at) throw problem(409, 'MEMBER_CLOSING', '用户删除处理中');
  return { card, memberId: owner?.id ?? null };
}

export async function revokeCard(tx: Tx, id: string) {
  await tx
    .update(cards)
    .set({
      enabled: false,
      revokedAt: sql`statement_timestamp()`,
      revision: sql`${cards.revision}+1`,
    })
    .where(eq(cards.id, id));
}

export async function updateCard(ctx: YoutubeContext, id: string, input: unknown) {
  const change = z.strictObject({ days, enabled: z.boolean(), revision }).parse(input);
  await ctx.db.transaction(async (tx) => {
    const { card: c, memberId } = await lockAdminCard(tx, id);
    if (c.state === 'deleted') throw problem(409, 'CARD_REVOKED', '卡密已永久删除');
    if (c.revision !== change.revision) throw cardChanged();
    validateEndDate(c.activated_at, change.days);
    if (c.days === change.days && c.enabled === change.enabled) return;
    await tx
      .update(cards)
      .set({
        days: change.days,
        enabled: change.enabled,
        revision: sql`${cards.revision}+1`,
      })
      .where(eq(cards.id, id));
    if (c.days !== change.days)
      await recordOperation(
        tx,
        memberId,
        'duration_changed',
        c.days + ' 天 → ' + change.days + ' 天',
      );
    if (c.enabled !== change.enabled)
      await recordOperation(tx, memberId, change.enabled ? 'enabled' : 'disabled');
  });
  const result = await syncChangedCard(ctx, id);
  return { ...(await getCard(ctx.db, id, true)), ...result };
}
export async function deleteCard(ctx: YoutubeContext, id: string, input: unknown) {
  const request = z.strictObject({ revision }).parse(input);
  await ctx.db.transaction(async (tx) => {
    const { card: c, memberId } = await lockAdminCard(tx, id);
    if (c.state === 'deleted') return;
    if (c.revision !== request.revision) throw cardChanged();
    await revokeCard(tx, id);
    if (memberId) await recordOperation(tx, memberId, 'card_deleted');
  });
  const result = await syncChangedCard(ctx, id);
  return { ...(await getCard(ctx.db, id, true)), ...result };
}
