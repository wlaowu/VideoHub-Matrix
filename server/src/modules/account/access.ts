import { and, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { Db, Tx } from '../../db/client.ts';
import {
  accountSessions,
  cards,
  closureRequests,
  memberOperations,
  members,
  reviewContacts,
} from '../../db/schema/youtube.ts';
import { verifyDeviceSignature } from '../../infra/crypto.ts';
import { readReviewContacts } from '../settings/review-contacts.ts';
import type { YoutubeContext } from '../youtube/context.ts';
import { pendingLicense, problem } from '../youtube/member-state.ts';
import { modelConnection, reconcileMember } from '../youtube/provision.ts';
import { readMemberEntries } from '../youtube/account-read.ts';
import { logFailure } from '../../infra/failure-log.ts';
import { recoveryCode } from './device-recovery.ts';
import { accountLimit } from './limits.ts';
import {
  accountDigest,
  accountExpired,
  accountTimestamp,
  accountToken,
  grantFields,
  liveAccountSession,
  requireAccount,
  type AccountGrant,
} from './session.ts';

type Reader = Pick<Db, 'select'>;
type CardState = 'disabled' | 'unused' | 'expired' | 'active';
const expiresAt = sql`${cards.activated} + ${cards.days} * interval '24 hours'`;
const cardState = sql<CardState>`case
  when ${cards.revokedAt} is not null or not ${cards.enabled} then 'disabled'
  when ${cards.activated} is null then 'unused'
  when ${expiresAt} <= clock_timestamp() then 'expired'
  else 'active' end`;
const statusInput = z.strictObject({
  public_key: z.string().optional(),
  signature: z.string().optional(),
  access_only: z.boolean().default(false),
});
const empty = z.strictObject({});
const invalidProof = () => problem(403, 'DEVICE_PROOF_INVALID', '本机验证失败，请重新登录。');
const inactive = () => problem(403, 'ACCOUNT_ACCESS_REQUIRED', '请先完成审核并激活本机。');

async function admission(db: Reader, digest: string) {
  const [row] = await db
    .select({
      grant: grantFields,
      email: members.email,
      review: members.reviewState,
      createdAt: accountTimestamp(members.createdAt),
      key: members.keyId,
      provisioned: sql<boolean>`${members.encryptedKey} is not null`,
      card: {
        id: cards.id,
        state: cardState,
        device: cards.device,
        revision: cards.revision,
        activatedAt: accountTimestamp(cards.activated),
        expiresAt: accountTimestamp(expiresAt),
        pending: pendingLicense,
      },
      validUntil: accountTimestamp(sql`least(${accountSessions.expires}, ${expiresAt})`),
    })
    .from(accountSessions)
    .innerJoin(members, eq(members.id, accountSessions.memberId))
    .leftJoin(cards, eq(cards.id, members.cardId))
    .where(liveAccountSession(digest));
  if (!row) throw accountExpired();
  return row;
}

function desktopAccess({ review, card, grant }: Awaited<ReturnType<typeof admission>>) {
  if (review !== 'approved') return review;
  if (card?.state === 'expired' || card?.state === 'disabled') return card.state;
  if (!card || card.state !== 'active' || !card.device) return 'activation';
  if (card.device !== grant.devicePublicKey) return 'other_device';
  return 'active';
}

export type ActiveAccount = {
  memberId: string;
  grant: AccountGrant & { devicePublicKey: string };
  validUntil: string;
  recheck(db: Reader): Promise<void>;
};

export async function requireActiveAccount(
  ctx: { db: Reader },
  authorization: string | undefined,
): Promise<ActiveAccount> {
  const row = await admission(ctx.db, accountDigest(accountToken(authorization)));
  const { grant } = row;
  if (desktopAccess(row) !== 'active' || !row.card || !grant.devicePublicKey) throw inactive();
  const cardId = row.card.id;
  const devicePublicKey = grant.devicePublicKey;
  return {
    memberId: grant.memberId,
    grant: { ...grant, devicePublicKey },
    validUntil: row.validUntil,
    async recheck(db) {
      const current = await admission(db, grant.digest);
      if (
        desktopAccess(current) !== 'active' ||
        current.grant.memberId !== grant.memberId ||
        current.grant.devicePublicKey !== devicePublicKey ||
        current.card?.id !== cardId
      )
        throw inactive();
    },
  };
}

async function lockMember(tx: Tx, memberId: string) {
  const [member] = await tx
    .select({
      cardId: members.cardId,
      review: members.reviewState,
      archived: members.archived,
      closing: closureRequests.memberId,
    })
    .from(members)
    .leftJoin(closureRequests, eq(closureRequests.memberId, members.id))
    .where(eq(members.id, memberId))
    .for('update', { of: members });
  if (!member || member.archived || member.closing) throw accountExpired();
  return member;
}

async function bindSession(
  ctx: YoutubeContext,
  authorization: string | undefined,
  grant: AccountGrant,
  key: string,
) {
  await ctx.db.transaction(async (tx) => {
    await lockMember(tx, grant.memberId);
    const current = await requireAccount(tx, authorization);
    if (current.devicePublicKey === key) return;
    if (current.devicePublicKey)
      throw problem(403, 'DEVICE_BINDING_CHANGED', '登录设备已改变，请重新登录。');
    const [bound] = await tx
      .update(accountSessions)
      .set({ devicePublicKey: key })
      .where(
        and(
          eq(accountSessions.digest, current.digest),
          isNull(accountSessions.devicePublicKey),
          gt(accountSessions.expires, sql`clock_timestamp()`),
        ),
      )
      .returning({ digest: accountSessions.digest });
    if (!bound) throw accountExpired();
  });
}

export async function accountStatus(
  ctx: YoutubeContext,
  authorization: string | undefined,
  input: unknown,
) {
  const token = accountToken(authorization);
  const digest = accountDigest(token);
  let row = await admission(ctx.db, digest);
  const parsed = statusInput.parse(input);
  if (parsed.public_key !== undefined || parsed.signature !== undefined) {
    const key = parsed.public_key?.toLowerCase();
    if (
      !key ||
      !parsed.signature ||
      !verifyDeviceSignature(key, 'videobuddy-device-v1:' + token, parsed.signature)
    )
      throw invalidProof();
    if (key !== row.grant.devicePublicKey) {
      await bindSession(ctx, authorization, row.grant, key);
      row = await admission(ctx.db, digest);
    }
  }

  const access = desktopAccess(row);
  const view = { access, email: row.email };
  if (access === 'pending') {
    if (parsed.access_only) {
      const [contacts] = await ctx.db
        .select({ revision: reviewContacts.revision })
        .from(reviewContacts)
        .where(eq(reviewContacts.id, 1));
      return { ...view, review_contacts_revision: contacts.revision };
    }
    const contacts = await readReviewContacts(ctx.db);
    return {
      ...view,
      review_contacts_revision: contacts.revision,
      ...(contacts.items.length ? { review_contacts: contacts } : {}),
    };
  }
  if (access === 'other_device' && parsed.signature && row.card && row.grant.devicePublicKey) {
    return {
      ...view,
      recovery_code: recoveryCode(
        ctx.secret,
        row.grant.memberId,
        row.card.id,
        row.card.revision,
        digest,
        row.grant.devicePublicKey,
      ),
    };
  }
  if (access !== 'active' || !row.card) return view;
  const membership = { ...view, member_id: row.grant.memberId, expires_at: row.card.expiresAt };
  if (parsed.access_only) return membership;

  const current = sql<boolean>`${accountSessions.digest} = ${digest}`;
  const sessions = await ctx.db
    .select({
      device: accountSessions.deviceLabel,
      expires: accountTimestamp(accountSessions.expires),
      current,
    })
    .from(accountSessions)
    .where(
      and(
        eq(accountSessions.memberId, row.grant.memberId),
        gt(accountSessions.expires, sql`clock_timestamp()`),
      ),
    )
    .orderBy(desc(current), desc(accountSessions.expires), desc(accountSessions.digest))
    .limit(50);
  const unavailable = { balance_error: '积分查询暂不可用，请稍后重试。' };
  let balance:
    Awaited<ReturnType<NonNullable<YoutubeContext['power']>['wallet']>> | typeof unavailable =
    unavailable;
  if (ctx.power && row.key) {
    try {
      balance = await Promise.race([
        ctx.power.wallet(row.grant.memberId, row.key, ctx.pointsPerYuan ?? '10'),
        delay(6000, unavailable, { ref: false }),
      ]);
    } catch (error) {
      logFailure('POWER_BALANCE_UNAVAILABLE', error);
    }
  }
  return {
    ...membership,
    registered: true,
    card_id: row.card.id,
    card_state: row.card.state,
    activated_at: row.card.activatedAt,
    ...balance,
    provisioned: row.provisioned,
    sync_pending: !row.provisioned || row.card.pending,
    sessions,
    created_at: row.createdAt,
  };
}

export async function activateAccountCard(
  ctx: YoutubeContext,
  authorization: string | undefined,
  input: unknown,
) {
  const { memberId } = await requireAccount(ctx.db, authorization);
  const { code } = z.strictObject({ code: z.string().trim().min(1) }).parse(input);
  const invalidCard = () => problem(400, 'CARD_INVALID', '卡密无效，请检查后重试。');
  if (Buffer.byteLength(code) > 256) throw invalidCard();
  await accountLimit(ctx, [{ key: 'activate:' + memberId, limit: 20, seconds: 600 }]);
  await ctx.db.transaction(async (tx) => {
    const member = await lockMember(tx, memberId);
    if (member.review !== 'approved')
      throw problem(403, 'ACCOUNT_REVIEW_REQUIRED', '账号尚未通过审核。');
    const { devicePublicKey: device } = await requireAccount(tx, authorization);
    if (!device) throw problem(403, 'ACCOUNT_DEVICE_REQUIRED', '请先登录并验证本机。');
    const [target] = await tx
      .select({ id: cards.id })
      .from(cards)
      .where(eq(cards.digest, accountDigest(code)));
    if (!target) throw invalidCard();
    const cardIds = member.cardId === null ? [target.id] : [member.cardId, target.id];
    await tx
      .select({ id: cards.id })
      .from(cards)
      .where(inArray(cards.id, cardIds))
      .orderBy(cards.id)
      .for('update');
    // Acquiring a shared target card can wait long enough for the session to expire.
    await requireAccount(tx, authorization);
    const locked = await tx
      .select({
        id: cards.id,
        revision: cards.revision,
        device: cards.device,
        state: cardState,
      })
      .from(cards)
      .where(inArray(cards.id, cardIds));
    const card = locked.find((candidate) => candidate.id === target.id);
    if (!card) throw invalidCard();
    if (card.state === 'disabled' || card.state === 'expired')
      throw problem(403, 'CARD_INACTIVE', '这张卡密已停用或到期。');

    const newCard = member.cardId !== card.id;
    if (newCard) {
      // Assignments serialize on the card. Reading the other owner without
      // locking their member row avoids inversion during competing transfers.
      const [owner] = await tx
        .select({ id: members.id })
        .from(members)
        .where(eq(members.cardId, card.id));
      if (owner || card.state !== 'unused')
        throw problem(409, 'CARD_IN_USE', '请选择一张尚未激活且未绑定账号的卡密。');
    }
    if (card.device && card.device !== device)
      throw problem(409, 'CARD_DEVICE_CONFLICT', '卡密已绑定其他设备，请联系管理员解绑。');
    const previous = newCard
      ? locked.find((candidate) => candidate.id === member.cardId)
      : undefined;
    if (previous?.state === 'active')
      throw problem(409, 'ACTIVE_CARD_EXISTS', '账号已有有效卡密，请使用原卡密。');

    if (card.device !== device) {
      const activated = sql`coalesce(${cards.activated}, statement_timestamp())`;
      const [bound] = await tx
        .update(cards)
        .set({
          activated,
          device,
          // The upstream revision belongs to the key, so it must advance when cards change.
          revision: sql`greatest(${cards.revision}, ${previous?.revision ?? 0n}::bigint) + 1`,
        })
        .where(
          and(
            eq(cards.id, card.id),
            sql`${activated} + ${cards.days} * interval '24 hours' < timestamptz '10000-01-01 UTC'`,
          ),
        )
        .returning({ id: cards.id });
      if (!bound) throw problem(400, 'INVALID_DAYS', '授权到期日期超出支持范围。');
    }
    if (previous) {
      await tx
        .update(cards)
        .set({ enabled: false, revision: sql`${cards.revision} + 1` })
        .where(eq(cards.id, previous.id));
      await tx.insert(memberOperations).values({
        memberId,
        operator: '用户',
        action: 'card_changed',
        detail: { previous_card_id: previous.id, card_id: card.id },
      });
    }
    if (newCard)
      await tx
        .update(members)
        .set({ cardId: card.id, revision: sql`${members.revision} + 1` })
        .where(eq(members.id, memberId));
  });
  const result = await reconcileMember(ctx, memberId);
  return { activated: true, ...(ctx.power && !result.key_ready ? { sync_pending: true } : {}) };
}

export async function accountLogout(
  ctx: YoutubeContext,
  authorization: string | undefined,
  input: unknown,
) {
  const grant = await requireAccount(ctx.db, authorization);
  empty.parse(input);
  return ctx.db.transaction(async (tx) => {
    await lockMember(tx, grant.memberId);
    await requireAccount(tx, authorization);
    await tx.delete(accountSessions).where(eq(accountSessions.digest, grant.digest));
    return { done: true };
  });
}

export async function logoutOtherAccounts(
  ctx: YoutubeContext,
  access: ActiveAccount,
  input: unknown,
) {
  empty.parse(input);
  return ctx.db.transaction(async (tx) => {
    await lockMember(tx, access.memberId);
    await access.recheck(tx);
    await tx
      .delete(accountSessions)
      .where(
        and(
          eq(accountSessions.memberId, access.memberId),
          ne(accountSessions.digest, access.grant.digest),
        ),
      );
    return { done: true };
  });
}

export async function accountModelAccess(
  ctx: YoutubeContext,
  access: ActiveAccount,
  input: unknown,
) {
  empty.parse(input);
  return modelConnection(ctx, access.memberId, () => access.recheck(ctx.db));
}

export async function accountEntries(ctx: YoutubeContext, access: ActiveAccount, input: unknown) {
  const { before } = z.strictObject({ before: z.string().max(2048).default('') }).parse(input);
  const page = await readMemberEntries(ctx, access.memberId, before);
  await access.recheck(ctx.db);
  return {
    ...page,
    entries: page.entries.map(({ amount_micro_cny: _amount, ...entry }) => entry),
  };
}
