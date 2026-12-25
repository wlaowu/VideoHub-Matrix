import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { members } from '../../db/schema/youtube.ts';
import type { YoutubeContext } from './context.ts';
import {
  lockAdminMember,
  precreateMember,
  recoverMemberDevice,
  releaseMemberDevice,
  reviewMember,
} from './member-admin.ts';
import { createCards, deleteCard, profileRevision, updateCard } from './cards.ts';
import { getCard, getMember, listArchives, listCards, listMembers } from './admin-read.ts';
import { listOperations, recordOperation } from './timeline.ts';
import { emailAddress, problem, shaId } from './member-state.ts';
import { PowerFailure } from '../../infra/powertokens.ts';
import { retryMemberKey, syncChangedCard } from './provision.ts';

function match(method: string, pathname: string) {
  const [, prefix, group, part, action, ...extra] = pathname.split('/');
  if (!pathname.startsWith('/') || prefix !== 'admin-api' || extra.length) return;
  if (group !== 'members' && group !== 'cards') return;
  if (part === undefined && method === 'GET') return { name: group } as const;
  if (part === undefined && method === 'POST')
    return { name: group === 'cards' ? 'issue' : 'precreate' } as const;
  if (!part) return;
  if (
    group === 'members' &&
    method === 'GET' &&
    action === undefined &&
    (part === 'archives' || part === 'operations')
  )
    return { name: part } as const;
  if (!shaId.safeParse(part).success) return;
  if (group === 'cards') {
    if (method === 'GET' && action === undefined) return { name: 'card', id: part } as const;
    if (method === 'POST' && action === undefined) return { name: 'update', id: part } as const;
    if (method === 'POST' && (action === 'delete' || action === 'sync'))
      return { name: action, id: part } as const;
  } else {
    if (method === 'GET' && action === undefined) return { name: 'member', id: part } as const;
    if (method === 'GET' && action === 'authorization') return { name: action, id: part } as const;
    if (
      method === 'POST' &&
      (action === 'edit' ||
        action === 'review' ||
        action === 'release-device' ||
        action === 'recover-device' ||
        action === 'open')
    )
      return { name: action, id: part } as const;
  }
}
export function adminMemberRoute(method: string, pathname: string): boolean {
  return !!match(method, pathname);
}
async function editMember(ctx: YoutubeContext, id: string, input: unknown) {
  const request = z
    .strictObject({
      label: z
        .string()
        .refine((value) => [...value].length <= 80)
        .transform((value) => value.trim()),
      profile_revision: profileRevision,
    })
    .parse(input);
  return ctx.db.transaction(async (tx) => {
    const current = await lockAdminMember(tx, id);
    if (current.archived) throw problem(409, 'MEMBER_ARCHIVED', '用户已归档');
    if (current.closing) throw problem(409, 'MEMBER_CLOSING', '用户删除处理中');
    if (current.revision !== request.profile_revision)
      throw problem(409, 'PROFILE_VERSION_CONFLICT', '用户资料已更新，请刷新后再编辑');
    if (current.label === request.label) return getMember(tx, id);
    await tx
      .update(members)
      .set({ label: request.label, revision: sql`${members.revision}+1` })
      .where(eq(members.id, id));
    await recordOperation(tx, id, 'label_changed');
    return getMember(tx, id);
  });
}
async function authorization(ctx: YoutubeContext, id: string) {
  const [binding] = await ctx.db
    .select({
      id: members.id,
      key: members.keyId,
      cardId: members.cardId,
      conflict: members.provisionConflict,
    })
    .from(members)
    .where(and(eq(members.id, id), eq(members.archived, false)));
  if (!binding) throw problem(404, 'MEMBER_NOT_FOUND', '用户不存在');
  if (!binding.key) return { state: binding.conflict ? 'binding_conflict' : 'not_provisioned' };
  if (!ctx.power) return { state: 'unavailable' };
  try {
    const remote = await ctx.power.cachedStatus(binding.id, binding.key);
    const expiry = remote.license_expires_at ? Date.parse(remote.license_expires_at) : 0;
    if (!Number.isFinite(expiry)) return { state: 'unavailable' };
    const active = remote.active && Date.now() < expiry;
    return {
      state: active ? 'active' : 'inactive',
      account_state: remote.account_state,
      key_active: active,
      awaiting_card: !binding.cardId,
    };
  } catch (error) {
    if (error instanceof PowerFailure && error.status === 404 && error.code === 'key_not_found')
      return { state: 'missing' };
    return { state: 'unavailable' };
  }
}
// Reserve a slot before awaiting SQL so simultaneous guesses count too.
// No account lockout or storage of codes, CSRF tokens or session credentials.
const attempts = new Map<string, number[]>();
async function limitedRecovery(ctx: YoutubeContext, id: string, input: unknown, session: string) {
  const key = createHash('sha256')
    .update(session + '\0' + id)
    .digest('hex');
  const now = Date.now();
  for (const [k, times] of attempts) if (times[times.length - 1] <= now - 60000) attempts.delete(k);
  const recent = attempts.get(key)?.filter((t) => t > now - 60000) ?? [];
  if (recent.length >= 5 || (!recent.length && attempts.size >= 4096))
    throw problem(429, 'RECOVERY_LIMIT', '尝试次数过多，请稍后再试。');
  recent.push(now);
  attempts.set(key, recent);
  const result = await recoverMemberDevice(ctx, id, input);
  attempts.delete(key);
  return result;
}
export async function handleMemberAdmin(
  ctx: YoutubeContext,
  method: string,
  target: URL,
  input: unknown,
  adminSession?: string,
) {
  const route = match(method, target.pathname);
  if (!route) throw problem(404, 'ROUTE_NOT_FOUND', '管理接口不存在');
  const q = target.searchParams;
  switch (route.name) {
    case 'cards':
      return listCards(ctx.db, q);
    case 'members':
      return listMembers(ctx.db, q);
    case 'archives':
      return listArchives(ctx.db, q);
    case 'operations':
      return listOperations(ctx.db, q);
    case 'issue':
      return createCards(ctx, input);
    case 'precreate': {
      const record = z.strictObject({ email: emailAddress, card_id: shaId.nullish() }).parse(input);
      return precreateMember(ctx, record.email, record.card_id ?? null);
    }
    case 'card':
      return getCard(ctx.db, route.id);
    case 'member':
      return getMember(ctx.db, route.id);
    case 'authorization':
      return authorization(ctx, route.id);
    case 'open':
      z.strictObject({}).parse(input);
      return retryMemberKey(ctx, route.id);
    case 'sync': {
      z.strictObject({}).parse(input);
      const result = await syncChangedCard(ctx, route.id, true);
      return { ...(await getCard(ctx.db, route.id, true)), ...result };
    }
    case 'review':
      return reviewMember(ctx, route.id, input);
    case 'recover-device':
      if (!adminSession) throw problem(401, 'SESSION_EXPIRED', '登录已失效。');
      return limitedRecovery(ctx, route.id, input, adminSession);
    case 'release-device':
      return releaseMemberDevice(ctx, route.id, input);
    case 'update':
      return updateCard(ctx, route.id, input);
    case 'delete':
      return deleteCard(ctx, route.id, input);
    case 'edit':
      return editMember(ctx, route.id, input);
  }
  throw problem(404, 'ROUTE_NOT_FOUND', '管理接口不存在');
}
