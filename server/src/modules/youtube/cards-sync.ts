import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { cards, closureRequests } from '../../db/schema/youtube.ts';
import { HttpFailure } from '../../http/failure.ts';
import { PowerFailure } from '../../infra/powertokens.ts';
import { lockCard, problem, type CardState } from './member-state.ts';
import type { Tx } from '../../db/client.ts';
import type { YoutubeContext } from './context.ts';

const wireInt = z.union([z.bigint(), z.number().int().safe().transform(BigInt)]);
const status = z.object({
  external_user_id: z.string(),
  key_id: z.string(),
  generation: wireInt.pipe(z.bigint().positive()),
  active: z.boolean(),
  account_state: z.string().optional(),
  license_revision: wireInt.optional(),
  license_enabled: z.boolean().optional(),
  license_expires_at: z
    .union([z.literal(''), z.iso.datetime({ offset: true })])
    .nullable()
    .optional(),
});
type Receipt = z.infer<typeof status>;
function ownedReceipt(value: unknown, card: CardState) {
  const result = status.safeParse(value);
  if (
    !result.success ||
    result.data.external_user_id !== card.member ||
    result.data.key_id !== card.key ||
    (result.data.active && ['disabled', 'deleted'].includes(result.data.account_state ?? ''))
  )
    throw problem(503, 'LICENSE_BINDING_MISMATCH', '中转回执未确认当前会员归属');
  return result.data;
}
// JS Date compares milliseconds. Preserve the fractional tail for microsecond PG expirations.
function sameInstant(a: string, b: string) {
  const fraction = (s: string) => (/\.(\d+)/.exec(s)?.[1] ?? '').padEnd(9, '0');
  return Date.parse(a) === Date.parse(b) && fraction(a) === fraction(b);
}
function licenseEnabled(card: CardState) {
  return card.enabled && card.review === 'approved' && !!card.device;
}
export function matchesLicense(
  receipt: Pick<Receipt, 'active' | 'license_revision' | 'license_enabled' | 'license_expires_at'>,
  revision: bigint,
  expires: string | null,
  enabled: boolean,
) {
  const expiryMatches =
    !enabled && expires === null
      ? receipt.license_expires_at === null || receipt.license_expires_at === ''
      : !!receipt.license_expires_at &&
        !!expires &&
        sameInstant(receipt.license_expires_at, expires);
  return (
    receipt.license_revision === revision &&
    receipt.license_enabled === enabled &&
    (enabled || !receipt.active) &&
    expiryMatches
  );
}
function matches(receipt: Receipt, card: CardState) {
  return matchesLicense(receipt, card.revision, card.expires, licenseEnabled(card));
}
async function lockBinding(tx: Tx, cardId: string, preparedKey?: string) {
  const card = await lockCard(tx, cardId);
  if (!card.closing && !preparedKey) return card;
  if (
    preparedKey &&
    card.closing &&
    card.key === preparedKey &&
    !card.enabled &&
    card.state === 'deleted'
  ) {
    const [request] = await tx
      .select()
      .from(closureRequests)
      .where(eq(closureRequests.memberId, card.closing));
    if (
      request?.bindingState === 'present' &&
      request.resolvedKeyId === preparedKey &&
      !request.closedAt
    )
      return card;
  }
  throw problem(409, 'MEMBER_CLOSING', '会员删除处理中，等待中转核对绑定');
}
export async function syncCardLicense(
  ctx: YoutubeContext,
  cardId: string,
  verify = false,
  preparedKey?: string,
): Promise<boolean> {
  let snapshot = await ctx.db.transaction((tx) => lockBinding(tx, cardId, preparedKey));
  if (!snapshot.key && snapshot.attempted)
    throw problem(503, 'LICENSE_SYNC_PENDING', '中转开户结果待核对');
  if (!snapshot.key) return false;
  if (!verify && !snapshot.syncError && snapshot.confirmed === snapshot.revision) return false;
  const key = snapshot.key;
  let dispatched = false;

  let receipt: Receipt | undefined;
  let failure: HttpFailure | undefined;
  try {
    if (!ctx.power) throw problem(503, 'POWER_NOT_CONFIGURED', '尚未配置中转服务');
    const power = ctx.power;
    const pair = { key_id: key, external_user_id: snapshot.member };
    const probe = async () => ownedReceipt(await power.request('status', pair), snapshot);
    receipt = await probe();
    if (!matches(receipt, snapshot)) {
      const remoteRevision = receipt.license_revision ?? 0n;
      if (!preparedKey && remoteRevision >= snapshot.revision) {
        if (remoteRevision >= 2n ** 63n - 1n)
          throw problem(409, 'LICENSE_REVISION_LIMIT', '授权版本已达到上限');
        const revision = remoteRevision + 1n;
        snapshot = await ctx.db.transaction(async (tx) => {
          const current = await lockBinding(tx, cardId);
          if (
            current.key !== snapshot.key ||
            current.member !== snapshot.member ||
            current.revision !== snapshot.revision
          )
            throw problem(409, 'LICENSE_CHANGED', '授权已变更，请刷新后核对');
          await tx.update(cards).set({ revision }).where(eq(cards.id, cardId));
          return { ...current, revision };
        });
      }
      dispatched = true;
      try {
        receipt = ownedReceipt(
          await power.request('set-license', {
            ...pair,
            enabled: licenseEnabled(snapshot),
            expires_at: snapshot.expires,
            revision: snapshot.revision,
          }),
          snapshot,
        );
      } catch (error) {
        if (
          error instanceof PowerFailure &&
          error.status === 403 &&
          error.code === 'license_not_allowed'
        )
          throw problem(
            403,
            'LICENSE_NOT_ALLOWED',
            '中转接入凭据缺少授权同步权限（license_not_allowed）',
          );
        if (!(error instanceof PowerFailure && error.status === 409)) throw error;
        receipt = await probe();
      }
    }
    if (!matches(receipt, snapshot))
      throw problem(503, 'LICENSE_RECEIPT_MISMATCH', '中转回执与当前会员授权不一致');
  } catch (error) {
    failure =
      error instanceof HttpFailure ? error : problem(503, 'LICENSE_SYNC_PENDING', '中转状态待核对');
  }

  await ctx.db.transaction(async (tx) => {
    const current = await lockBinding(tx, cardId, preparedKey);
    if (
      current.key !== snapshot.key ||
      current.member !== snapshot.member ||
      current.revision !== snapshot.revision
    )
      throw problem(409, 'LICENSE_CHANGED', '授权已变更，请刷新后核对');
    if (failure) {
      if (current.confirmed !== current.revision || verify) {
        const syncError =
          failure.message === 'LICENSE_NOT_ALLOWED' ? failure.publicMessage : '中转状态待核对';
        await tx.update(cards).set({ syncError }).where(eq(cards.id, cardId));
      }
    } else {
      await tx
        .update(cards)
        .set({ syncError: null, confirmedRevision: snapshot.revision })
        .where(eq(cards.id, cardId));
    }
  });
  if (failure) throw failure;
  if (dispatched || snapshot.revision !== snapshot.confirmed) ctx.power?.invalidateWallet(key);
  return receipt!.active;
}
