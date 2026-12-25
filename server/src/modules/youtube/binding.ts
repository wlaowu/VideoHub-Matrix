import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../../db/client.ts';
import { members, closureRequests } from '../../db/schema/youtube.ts';
import { sealKey } from '../../infra/crypto.ts';
import { PowerFailure } from '../../infra/powertokens.ts';
import type { YoutubeContext } from './context.ts';
import { problem } from './member-state.ts';

export function needPower(ctx: YoutubeContext) {
  if (!ctx.power) throw problem(503, 'POWER_UNAVAILABLE', '中转服务暂不可用');
  return ctx.power;
}
export async function memberCard(ctx: YoutubeContext, id: string) {
  const [row] = await ctx.db
    .select({ id: members.cardId })
    .from(members)
    .where(and(eq(members.id, id), eq(members.archived, false)));
  if (!row) throw problem(404, 'MEMBER_NOT_FOUND', '记录不存在');
  return row.id;
}
const conflict = () => problem(409, 'BINDING_CONFLICT', '中转账户绑定冲突，请联系管理员核对账户');
async function lockBindingMember(tx: Tx, id: string) {
  const [member] = await tx
    .select({
      archived: members.archived,
      review: members.reviewState,
      email: members.email,
      key: members.keyId,
      generation: members.generation,
      encrypted: members.encryptedKey,
      attempted: members.provisionAttempted,
      conflict: members.provisionConflict,
      closing: closureRequests.memberId,
    })
    .from(members)
    .leftJoin(closureRequests, eq(closureRequests.memberId, members.id))
    .where(eq(members.id, id))
    .for('update', { of: members });
  if (!member || member.archived) throw problem(404, 'MEMBER_NOT_FOUND', '用户不存在');
  if (member.closing) throw problem(409, 'MEMBER_CLOSING', '会员正在删除，等待中转核对绑定');
  return member;
}
async function retireArchived(ctx: YoutubeContext, email: string) {
  const old = await ctx.db
    .select({ member: members.id, key: members.keyId })
    .from(members)
    .innerJoin(closureRequests, eq(closureRequests.memberId, members.id))
    .where(
      and(
        sql`lower(${members.email})=${email}`,
        eq(members.archived, true),
        eq(members.retiredBinding, false),
        eq(closureRequests.outcome, 'shared_account_retained'),
      ),
    );
  for (const row of old) {
    if (!row.key) continue;
    const pair = { key_id: row.key, external_user_id: row.member };
    const result = z
      .object({
        key_id: z.literal(row.key),
        external_user_id: z.literal(row.member),
        binding_state: z.literal('retired'),
        active: z.literal(false),
      })
      .safeParse(await needPower(ctx).request('retire-binding', pair));
    if (!result.success)
      throw problem(503, 'RETIRE_UNCONFIRMED', '中转旧绑定结束回执不完整，请重试');
    await ctx.db
      .update(members)
      .set({ retiredBinding: true })
      .where(
        and(eq(members.id, row.member), eq(members.archived, true), eq(members.keyId, row.key)),
      );
  }
}
export async function obtainKey(
  ctx: YoutubeContext,
  id: string,
  inspect: boolean,
  recover = false,
) {
  const power = needPower(ctx);
  if (!ctx.memberVault || ctx.memberVault.length !== 32)
    throw problem(503, 'KEY_STORAGE_UNAVAILABLE', '无法读取密钥，请联系管理员');
  const c = await ctx.db.transaction(async (tx) => {
    const c = await lockBindingMember(tx, id);
    // Reconciliation can identify a key from an opening attempted before rejection.
    if (c.review !== 'approved' && (!recover || !c.attempted))
      throw problem(403, 'ACCOUNT_REVIEW_REQUIRED', '账号尚未通过审核。');
    if (c.conflict && !inspect) throw conflict();
    if (!c.key && !c.attempted)
      await tx.update(members).set({ provisionAttempted: true }).where(eq(members.id, id));
    return c;
  });
  if (c.key && c.encrypted && !inspect) return;
  let key = c.key,
    raw = '',
    generation = c.generation ?? 0n;
  if (!key) {
    await retireArchived(ctx, c.email);
    try {
      const receipt = await power.provision(id, c.email);
      key = receipt.key_id;
      generation = receipt.generation;
      raw = receipt.api_key;
    } catch (error) {
      if (!(
        error instanceof PowerFailure &&
        error.status === 409 &&
        error.code === 'binding_conflict'
      ))
        throw error;
      await ctx.db.transaction(async (tx) => {
        const current = await lockBindingMember(tx, id);
        if (!current.key)
          await tx.update(members).set({ provisionConflict: true }).where(eq(members.id, id));
      });
      throw conflict();
    }
  }
  const ownedKey = key;
  const status = await power.memberStatus(id, key);
  if (c.key && c.encrypted && c.generation === status.generation) {
    if (['disabled', 'deleted'].includes(status.account_state))
      throw problem(403, 'ACCOUNT_DISABLED', '中转账户已停用或删除');
    return;
  }
  if (!raw || generation !== status.generation) {
    // Save the generation before rotating. A retry after a lost response uses
    // the same generation and therefore the same UUIDv5 Idempotency-Key.
    const from = await ctx.db.transaction(async (tx) => {
      const current = await lockBindingMember(tx, id);
      if (current.key && current.key !== ownedKey)
        throw problem(409, 'KEY_CHANGED', '中转绑定已变更');
      if (
        current.key === ownedKey &&
        current.encrypted &&
        current.generation! >= status.generation &&
        current.generation !== c.generation
      )
        return null;
      const pending = current.key === ownedKey && !current.encrypted && current.generation! > 0n;
      const base = pending ? current.generation! : status.generation;
      await tx
        .update(members)
        .set({ keyId: ownedKey, generation: base, encryptedKey: null, provisionConflict: false })
        .where(eq(members.id, id));
      if (current.review !== 'approved') return null;
      return base;
    });
    if (from === null) return;
    if (['disabled', 'deleted'].includes(status.account_state))
      throw problem(403, 'ACCOUNT_DISABLED', '中转账户已停用或删除');
    const advancePending = async (next: bigint) => {
      await ctx.db.transaction(async (tx) => {
        const current = await lockBindingMember(tx, id);
        if (
          current.key === ownedKey &&
          !current.encrypted &&
          current.generation === from &&
          next > from
        )
          await tx.update(members).set({ generation: next }).where(eq(members.id, id));
      });
    };
    let receipt;
    try {
      receipt = await power.rotate(id, ownedKey, from);
    } catch (error) {
      // Only a definitive conflict can supersede an uncertain rotation.
      if (error instanceof PowerFailure && error.status === 409)
        await advancePending((await power.memberStatus(id, ownedKey)).generation);
      throw error;
    }
    const latest = await power.memberStatus(id, ownedKey);
    if (latest.generation !== receipt.generation) {
      if (latest.generation > receipt.generation) await advancePending(latest.generation);
      throw problem(409, 'GENERATION_CHANGED', '密钥版本已变更，请重试');
    }
    generation = receipt.generation;
    raw = receipt.api_key;
  }
  const encryptedKey =
    raw && raw.startsWith(ctx.expectedKeyPrefix ?? '') ? sealKey(ctx.memberVault, id, raw) : null;
  await ctx.db.transaction(async (tx) => {
    const current = await lockBindingMember(tx, id);
    if (current.key && current.key !== ownedKey)
      throw problem(409, 'KEY_CHANGED', '中转绑定已变更');
    if ((current.generation ?? 0n) > generation)
      throw problem(409, 'GENERATION_CHANGED', '密钥版本已变更，请重试');
    if (current.review === 'approved' && !encryptedKey)
      throw problem(503, 'KEY_PREFIX_MISMATCH', '中转 Key 前缀与当前实例不符');
    // A key discovered after rejection can be disabled without keeping its secret.
    await tx
      .update(members)
      .set({
        keyId: ownedKey,
        encryptedKey: current.review === 'approved' ? encryptedKey : null,
        generation,
        provisionConflict: false,
      })
      .where(eq(members.id, id));
  });
}
