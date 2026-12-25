import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { members } from '../../db/schema/youtube.ts';
import type { Db } from '../../db/client.ts';
import { HttpFailure } from '../../http/failure.ts';
import { PowerTokens, PowerFailure } from '../../infra/powertokens.ts';
import type { YoutubeContext } from './context.ts';

export function accountReadRoute(path: string) {
  const match = /^\/admin-api\/members\/(archives\/)?([0-9a-fA-F-]{36})\/(wallet|entries)$/.exec(
    path,
  );
  if (!match || !z.uuid().safeParse(match[2]).success || (match[1] && match[3] === 'wallet'))
    return null;
  return { member: match[2], archive: Boolean(match[1]), wallet: match[3] === 'wallet' };
}
export async function readAccount(
  db: Db,
  power: PowerTokens | undefined,
  rate: string,
  route: NonNullable<ReturnType<typeof accountReadRoute>>,
  query: URLSearchParams,
) {
  if (
    [...query.keys()].some((key) => key !== 'before' || route.wallet) ||
    query.getAll('before').length > 1
  )
    throw new HttpFailure(400, 'INVALID_QUERY');
  const before = query.get('before') ?? '';
  if (before.length > 2048) throw new HttpFailure(400, 'INVALID_QUERY');
  if (route.wallet)
    return withAccount(db, power, route.member, route.archive, (relay, id, key) =>
      relay.wallet(id, key, rate),
    );
  return withAccount(db, power, route.member, route.archive, (relay, id, key) =>
    relay.entries(id, key, before, rate),
  );
}

export async function readMemberEntries(ctx: YoutubeContext, member: string, before: string) {
  return withAccount(ctx.db, ctx.power, member, false, (relay, id, key) =>
    relay.entries(id, key, before, ctx.pointsPerYuan ?? '10'),
  );
}

async function withAccount<T>(
  db: Db,
  power: PowerTokens | undefined,
  member: string,
  archive: boolean,
  read: (relay: PowerTokens, memberId: string, keyId: string) => Promise<T>,
) {
  const [record] = await db
    .select({ id: members.id, key: members.keyId })
    .from(members)
    .where(and(eq(members.id, member), eq(members.archived, archive)));
  if (!record) throw new HttpFailure(404, 'MEMBER_NOT_FOUND');
  if (!record.key) throw new HttpFailure(409, 'KEY_NOT_PROVISIONED');
  if (!power) throw new HttpFailure(503, 'POWER_NOT_CONFIGURED');
  // A plain SELECT releases the pool connection before performing either upstream call.
  try {
    return await read(power, record.id, record.key);
  } catch (error) {
    if (error instanceof PowerFailure && [400, 404, 409].includes(error.status))
      throw new HttpFailure(error.status, 'POWER_' + error.code.toUpperCase());
    throw new HttpFailure(503, 'POWER_READ_UNAVAILABLE');
  }
}
