import { createHmac } from 'node:crypto';
import { and, eq, gt, ne, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../../db/client.ts';
import { accountSessions, cards, closureRequests, members } from '../../db/schema/youtube.ts';
import { getCard } from './admin-read.ts';
import type { YoutubeContext } from './context.ts';
import { recoveryCode, recoveryInterval } from '../account/device-recovery.ts';
import { lockCard, problem } from './member-state.ts';
import { reconcileMember, syncChangedCard } from './provision.ts';
import { recordOperation } from './timeline.ts';

export async function precreateMember(ctx: YoutubeContext, email: string, cardId: string | null) {
  const member = await ctx.db.transaction(async (tx) => {
    if (!cardId) {
      const [member] = await tx
        .insert(members)
        .values({ email, reviewState: 'approved' })
        .onConflictDoNothing()
        .returning({ id: members.id });
      if (!member) throw problem(409, 'EMAIL_REGISTERED', '此邮箱已有账号，请在用户管理中查看');
      await recordOperation(tx, member.id, 'created');
      return member;
    }
    // This path can only insert a new member. A bound card is read for replay only.
    await tx.select({ id: cards.id }).from(cards).where(eq(cards.id, cardId)).for('update');
    const c = await getCard(tx, cardId, true);
    if (c.state === 'deleted') throw problem(409, 'CARD_REVOKED', '卡密已永久删除');
    if (c.member_id && c.email === email) return { id: c.member_id };
    if (c.state !== 'unused' || c.member_id || c.device_bound)
      throw problem(409, 'CARD_IN_USE', '请选择启用且未激活的卡密');
    const [member] = await tx
      .insert(members)
      .values({ email, cardId, reviewState: 'approved' })
      .onConflictDoNothing()
      .returning({ id: members.id });
    if (!member) throw problem(409, 'EMAIL_REGISTERED', '此邮箱已有账号，请在用户管理中查看');
    const activated = await tx
      .update(cards)
      .set({ activated: sql`statement_timestamp()` })
      .where(
        and(
          eq(cards.id, cardId),
          sql`statement_timestamp()+${cards.days} * interval '24 hours' < timestamptz '10000-01-01 UTC'`,
        ),
      )
      .returning({ id: cards.id });
    if (!activated.length) throw problem(400, 'INVALID_DAYS', '到期日期超出支持范围');
    await recordOperation(tx, member.id, 'created');
    return member;
  });
  return { ...member, ...(await reconcileMember(ctx, member.id)) };
}

export async function lockAdminMember(tx: Tx, id: string) {
  const [member] = await tx
    .select({
      cardId: members.cardId,
      archived: members.archived,
      label: members.label,
      review: members.reviewState,
      revision: members.revision,
      closing: closureRequests.memberId,
    })
    .from(members)
    .leftJoin(closureRequests, eq(closureRequests.memberId, members.id))
    .where(eq(members.id, id))
    .for('update', { of: members });
  if (!member) throw problem(404, 'MEMBER_NOT_FOUND', '用户不存在');
  return member;
}

function requireUnarchived(member: Awaited<ReturnType<typeof lockAdminMember>>) {
  if (member.archived) throw problem(409, 'MEMBER_ARCHIVED', '用户已归档');
  if (member.closing) throw problem(409, 'MEMBER_CLOSING', '用户删除处理中');
}

export async function reviewMember(ctx: YoutubeContext, id: string, input: unknown) {
  const { state: review } = z
    .strictObject({ state: z.enum(['approved', 'rejected']) })
    .parse(input);
  const card = await ctx.db.transaction(async (tx) => {
    const member = await lockAdminMember(tx, id);
    requireUnarchived(member);
    if (member.review === review) return member.cardId;
    await tx
      .update(members)
      .set({
        reviewState: review,
        revision: sql`${members.revision}+1`,
      })
      .where(eq(members.id, id));
    if (member.cardId)
      await tx
        .update(cards)
        .set({ revision: sql`${cards.revision}+1` })
        .where(eq(cards.id, member.cardId));
    await recordOperation(tx, id, review === 'approved' ? 'review_approved' : 'review_rejected');
    return member.cardId;
  });
  if (review === 'approved') return { review, ...(await reconcileMember(ctx, id)) };
  return { review, ...(card && (await syncChangedCard(ctx, card))) };
}

export async function releaseMemberDevice(ctx: YoutubeContext, id: string, input: unknown) {
  z.strictObject({}).parse(input);
  const card = await ctx.db.transaction(async (tx) => {
    const member = await lockAdminMember(tx, id);
    requireUnarchived(member);
    if (!member.cardId) throw problem(400, 'CARD_NOT_BOUND', '此账号尚未绑定卡密');
    const [released] = await tx
      .update(cards)
      .set({ device: null, revision: sql`${cards.revision}+1` })
      .where(and(eq(cards.id, member.cardId), isNotNull(cards.device)))
      .returning({ id: cards.id });
    await tx
      .update(accountSessions)
      .set({ devicePublicKey: null })
      .where(and(eq(accountSessions.memberId, id), isNotNull(accountSessions.devicePublicKey)));
    await tx
      .update(members)
      .set({
        ...(released ? { encryptedKey: null } : {}),
        revision: sql`${members.revision}+1`,
      })
      .where(eq(members.id, id));
    await recordOperation(tx, id, 'device_released');
    return member.cardId;
  });
  return { released: true, ...(await syncChangedCard(ctx, card)) };
}

export async function recoverMemberDevice(ctx: YoutubeContext, id: string, input: unknown) {
  const { code } = z.strictObject({ code: z.string().regex(/^[A-F0-9]{12}$/) }).parse(input);
  const stale = () =>
    problem(
      409,
      'RECOVERY_CHANGED',
      '恢复码无效或已过期，请核实用户身份和客户端当前显示的恢复码。',
    );
  await ctx.db.transaction(async (tx) => {
    const member = await lockAdminMember(tx, id);
    requireUnarchived(member);
    if (member.review !== 'approved' || !member.cardId) throw stale();
    const card = await lockCard(tx, member.cardId);
    if (card.member !== id || card.state !== 'active' || !card.device) throw stale();
    const sessions = await tx
      .select({ digest: accountSessions.digest, key: accountSessions.devicePublicKey })
      .from(accountSessions)
      .where(
        and(
          eq(accountSessions.memberId, id),
          gt(accountSessions.expires, sql`clock_timestamp()`),
          ne(accountSessions.devicePublicKey, card.device),
        ),
      )
      .for('update');
    const now = Date.now();
    const targets = sessions.filter(
      (s) =>
        s.key &&
        [now, now - recoveryInterval].some(
          (time) =>
            recoveryCode(ctx.secret, id, card.id, card.revision, s.digest, s.key!, time) === code,
        ),
    );
    const target = targets[0];
    if (targets.length !== 1 || !target?.key) throw stale();
    // One atomic handover. A retry, concurrent approval or old code cannot
    // reopen the binding. The license start and duration stay untouched.
    const [changed] = await tx
      .update(cards)
      .set({ device: target.key, revision: sql`${cards.revision}+1` })
      .where(
        and(
          eq(cards.id, card.id),
          eq(cards.revision, card.revision),
          sql`${cards.activated} + ${cards.days} * interval '24 hours' > clock_timestamp()`,
          sql`exists (select 1 from ${accountSessions} where ${accountSessions.digest}=${target.digest} and ${accountSessions.expires}>clock_timestamp())`,
        ),
      )
      .returning({ id: cards.id });
    if (!changed) throw stale();
    await tx
      .delete(accountSessions)
      .where(and(eq(accountSessions.memberId, id), ne(accountSessions.digest, target.digest)));
    await tx
      .update(members)
      .set({ encryptedKey: null, revision: sql`${members.revision}+1` })
      .where(eq(members.id, id));
    const fingerprint = (key: string) =>
      createHmac('sha256', ctx.secret)
        .update('device-audit-v1\0' + id + '\0' + key)
        .digest('hex')
        .slice(0, 12);
    await recordOperation(
      tx,
      id,
      'device_recovered',
      fingerprint(card.device) + ' → ' + fingerprint(target.key),
    );
  });
  return { recovered: true, ...(ctx.power ? await reconcileMember(ctx, id) : {}) };
}
