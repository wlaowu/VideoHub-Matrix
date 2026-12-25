import { and, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { cards, closureRequests, members } from '../../db/schema/youtube.ts';
import { HttpFailure } from '../../http/failure.ts';
import { openKey } from '../../infra/crypto.ts';
import { logFailure } from '../../infra/failure-log.ts';
import { PowerFailure } from '../../infra/powertokens.ts';
import type { YoutubeContext } from './context.ts';
import { cardState, pendingLicense, problem } from './member-state.ts';
import { needPower, obtainKey, memberCard } from './binding.ts';
import { scanWindow, batchSize } from './finance-scan.ts';
import { syncCardLicense } from './cards-sync.ts';

export async function modelConnection(
  ctx: YoutubeContext,
  member: string,
  recheck: () => Promise<void>,
) {
  const power = needPower(ctx);
  const card = await memberCard(ctx, member);
  if (!card) throw problem(403, 'CARD_INACTIVE', '请先激活本机。');
  await obtainKey(ctx, member, true);
  if (!(await syncCardLicense(ctx, card, true)))
    throw problem(403, 'KEY_INACTIVE', '模型服务授权暂不可用，请联系管理员');
  const current = await cardState(ctx.db, card);
  await recheck();
  if (
    current.member !== member ||
    current.closing ||
    current.state !== 'active' ||
    current.revision !== current.confirmed
  )
    throw problem(403, 'LICENSE_PENDING', '卡密授权变更待确认');
  let raw: string;
  try {
    raw = openKey(ctx.memberVault!, member, current.encrypted!);
  } catch {
    throw problem(503, 'KEY_UNAVAILABLE', '无法读取密钥，请联系管理员');
  }
  if (!raw || !raw.startsWith(ctx.expectedKeyPrefix ?? ''))
    throw problem(503, 'KEY_PREFIX_MISMATCH', '模型服务暂不可用，请稍后重试');
  return { api_key: raw, base_url: power.modelBase };
}

// Limit only the HTTP wait. The original operation still validates and records its
// receipt under the member lock, even if the caller has already received "pending".
async function waitForSync<T>(ctx: YoutubeContext, work: Promise<T>) {
  ctx.work?.track(work);
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 4000).unref();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function provisionMember(ctx: YoutubeContext, id: string, inspect: boolean) {
  try {
    await obtainKey(ctx, id, inspect);
    const card = await memberCard(ctx, id);
    if (card) await syncCardLicense(ctx, card, inspect);
    return { key_ready: true };
  } catch (error) {
    if (error instanceof PowerFailure)
      throw problem(
        [400, 404, 409].includes(error.status) ? error.status : 503,
        'POWER_UNCONFIRMED',
        '中转开户或授权待确认，请在用户详情重试',
      );
    throw error;
  }
}

export async function retryMemberKey(ctx: YoutubeContext, id: string, inspect = true) {
  return (
    (await waitForSync(ctx, provisionMember(ctx, id, inspect))) ?? {
      key_ready: false,
      sync_pending: true,
      key_error: '中转开户或授权待核对，请稍后刷新用户详情。',
    }
  );
}

export async function reconcileMember(ctx: YoutubeContext, id: string) {
  try {
    return await retryMemberKey(ctx, id, false);
  } catch (error) {
    if (ctx.power) logFailure('POWER_MEMBER_SYNC_PENDING', error);
    const issue = error instanceof HttpFailure ? error : undefined;
    return {
      key_ready: false,
      sync_pending: true,
      key_error:
        (issue?.message === 'LICENSE_NOT_ALLOWED' && issue.publicMessage) ||
        '中转开户或授权待确认，请在用户详情重试',
      ...(issue?.message === 'BINDING_CONFLICT' ? { provisioning_issue: 'binding_conflict' } : {}),
    };
  }
}

export async function syncChangedCard(ctx: YoutubeContext, id: string, verify = false) {
  try {
    if ((await waitForSync(ctx, syncCardLicense(ctx, id, verify))) !== undefined) return {};
  } catch (error) {
    if (verify) throw error;
    if (ctx.power) logFailure('POWER_CARD_SYNC_PENDING', error);
  }
  return { sync_pending: true, key_error: '本地操作已完成，中转授权待核对，请稍后刷新。' };
}

export async function reconcileAccess(
  ctx: YoutubeContext,
  signal?: AbortSignal,
  phase: 'revoke' | 'remaining' = 'remaining',
) {
  if (!ctx.power) return 0;
  const scan = scanWindow(ctx.db, phase, members.createdAt, members.id);
  // A known key is enough to revoke. Device release deliberately clears the
  // encrypted secret. Do not make revocation depend on a successful rotation.
  const revoke = sql<boolean>`(${members.keyId} is not null and ${cards.id} is not null
    and ${pendingLicense} and (not ${cards.enabled} or ${cards.device} is null
      or ${members.reviewState} <> 'approved' or ${cards.revokedAt} is not null))`;
  // Queue selection and revocation have separate semantics. A handover still
  // needs obtainKey even when the license revision is already synchronized.
  const rotate = sql<boolean>`(${members.keyId} is not null and ${members.encryptedKey} is null
    and not ${members.provisionConflict} and ${members.reviewState} = 'approved'
    and ${cards.id} is not null and ${cards.enabled} and ${cards.device} is not null
    and ${cards.revokedAt} is null)`;
  const priority = sql<boolean>`(${revoke} or ${rotate})`;
  const pending = await ctx.db
    .select({
      ...scan.fields,
      revoke,
      id: members.id,
      card: cards.id,
      key: members.keyId,
      conflict: members.provisionConflict,
      needsKey: sql<boolean>`${members.encryptedKey} is null and (
        ${members.reviewState} = 'approved'
        or (${members.keyId} is null and ${members.provisionAttempted})
      )`,
    })
    .from(members)
    .leftJoin(cards, eq(members.cardId, cards.id))
    .leftJoin(closureRequests, eq(closureRequests.memberId, members.id))
    .where(
      and(
        eq(members.archived, false),
        isNull(closureRequests.memberId),
        scan.where,
        phase === 'revoke' ? priority : sql`not ${priority}`,
        or(
          and(
            eq(members.provisionConflict, false),
            isNull(members.encryptedKey),
            or(
              eq(members.reviewState, 'approved'),
              and(isNull(members.keyId), eq(members.provisionAttempted, true)),
            ),
          ),
          and(isNotNull(members.keyId), pendingLicense),
        ),
      ),
    )
    .orderBy(members.createdAt, members.id)
    .limit(batchSize);
  return scan.run(pending, signal, async (row) => {
    if (!row.revoke && row.needsKey && !row.conflict) await obtainKey(ctx, row.id, false, true);
    if (row.card && (row.needsKey || row.key)) await syncCardLicense(ctx, row.card);
  });
}
