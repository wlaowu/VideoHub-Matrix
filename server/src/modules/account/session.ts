import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lte, sql, type SQLWrapper } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { accountSessions, members } from '../../db/schema/youtube.ts';
import { problem } from '../youtube/member-state.ts';

export type AccountGrant = {
  memberId: string;
  digest: string;
  expires: string;
  devicePublicKey: string | null;
};

export const accountTimestamp = (column: SQLWrapper) =>
  sql<string>`to_char((${column}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export const accountExpired = () =>
  problem(401, 'ACCOUNT_SESSION_EXPIRED', '登录已过期，请重新登录。');
export const accountDigest = (value: string) => createHash('sha256').update(value).digest('hex');

export function accountToken(authorization: string | undefined) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1];
  if (!token) throw accountExpired();
  return token;
}

export const grantFields = {
  memberId: accountSessions.memberId,
  digest: accountSessions.digest,
  expires: accountTimestamp(accountSessions.expires),
  devicePublicKey: accountSessions.devicePublicKey,
};

export function liveAccountSession(digest: string) {
  return and(
    eq(accountSessions.digest, digest),
    gt(accountSessions.expires, sql`clock_timestamp()`),
    eq(members.archived, false),
  );
}

// The caller has locked or just inserted this member.
export async function issueAccountSession(tx: Tx, memberId: string, deviceLabel?: string) {
  const label = deviceLabel?.trim() ?? '';
  const session = randomBytes(32).toString('base64url');
  await tx
    .delete(accountSessions)
    .where(
      and(
        eq(accountSessions.memberId, memberId),
        lte(accountSessions.expires, sql`statement_timestamp()`),
      ),
    );
  const [{ expires }] = await tx
    .insert(accountSessions)
    .values({
      digest: accountDigest(session),
      memberId,
      deviceLabel:
        label && [...label].length <= 80 && label.isWellFormed() && !/\p{Cc}/u.test(label)
          ? label
          : '桌面客户端',
      expires: sql`statement_timestamp() + interval '168 hours'`,
    })
    .returning({ expires: accountTimestamp(accountSessions.expires) });
  return { session, session_expires_at: expires };
}

export async function requireAccount(
  db: Pick<Db, 'select'>,
  authorization: string | undefined,
): Promise<AccountGrant> {
  const [grant] = await db
    .select(grantFields)
    .from(accountSessions)
    .innerJoin(members, eq(members.id, accountSessions.memberId))
    .where(liveAccountSession(accountDigest(accountToken(authorization))));
  if (!grant) throw accountExpired();
  return grant;
}
