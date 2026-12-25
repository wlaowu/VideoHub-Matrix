import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { adminSessions } from '../../db/schema/admin.ts';
import { adminEvents } from '../../db/schema/operations.ts';
import { accountCodes, accountLimits, accountSessions } from '../../db/schema/youtube.ts';
import { HttpFailure } from '../../http/failure.ts';
import { logFailure } from '../../infra/failure-log.ts';

type Limit = { key: string; limit: number; seconds: number };
type Window = { bucket: string; expires: string };

export async function accountLimit(ctx: { db: Db }, buckets: Limit[]) {
  const windows = new Map<string, Window>();
  const expired = sql`${accountLimits.expires} <= statement_timestamp()`;
  const ordered = [...buckets].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return ctx.db.transaction(async (tx) => {
    for (const { key, limit, seconds } of ordered) {
      const bucket = createHash('sha256').update(key).digest('hex');
      const [row] = await tx
        .insert(accountLimits)
        .values({
          bucket,
          count: 1,
          expires: sql`statement_timestamp() + ${seconds} * interval '1 second'`,
        })
        .onConflictDoUpdate({
          target: accountLimits.bucket,
          set: {
            count: sql`case when ${expired} then 1 else ${accountLimits.count} + 1 end`,
            expires: sql`case when ${expired} then excluded.expires else ${accountLimits.expires} end`,
          },
          setWhere: sql`${expired} or ${accountLimits.count} < ${limit}`,
        })
        .returning({
          bucket: accountLimits.bucket,
          expires: sql<string>`${accountLimits.expires}::text`,
        });
      if (!row) {
        const [current] = await tx
          .select({
            seconds: sql<number>`greatest(1, ceil(extract(epoch from (${accountLimits.expires} - clock_timestamp()))))::int`,
          })
          .from(accountLimits)
          .where(eq(accountLimits.bucket, bucket));
        throw new HttpFailure(
          429,
          'ACCOUNT_RATE_LIMITED',
          current?.seconds,
          '操作过于频繁，请稍后再试。',
        );
      }
      windows.set(key, row);
    }
    return windows;
  });
}

const cleanupBatchSize = 100;
const expires = sql`statement_timestamp()`;
const expiredRows = [
  { table: adminSessions, key: adminSessions.digest, time: adminSessions.expires, before: expires },
  { table: accountLimits, key: accountLimits.bucket, time: accountLimits.expires, before: expires },
  {
    table: accountCodes,
    key: accountCodes.email,
    time: accountCodes.sentAt,
    before: sql`${expires} - interval '10 minutes'`,
  },
  {
    table: accountSessions,
    key: accountSessions.digest,
    time: accountSessions.expires,
    before: expires,
  },
];

const oldEvents = {
  table: adminEvents,
  key: adminEvents.id,
  time: adminEvents.createdAt,
  before: sql`${expires} - interval '180 days'`,
};

export async function sweepExpiredAccountState(ctx: { db: Db }, includeEvents = true) {
  const targets = includeEvents ? [...expiredRows, oldEvents] : expiredRows;
  for (const { table, key, time, before } of targets) {
    const limit = table === adminEvents ? 500 : cleanupBatchSize;
    await ctx.db.execute(sql`delete from ${table} where ${key} in (
      select ${key} from ${table} where ${time} <= ${before}
      order by ${time} limit ${limit} for update skip locked
    )`);
  }
}

export function startAccountCleanup(ctx: { db: Db }) {
  let pending: Promise<void> | undefined;
  let nextEventSweep = 0;
  function tick() {
    if (pending) return;
    const now = performance.now();
    const includeEvents = now >= nextEventSweep;
    if (includeEvents) nextEventSweep = now + 10 * 60_000;
    pending = sweepExpiredAccountState(ctx, includeEvents)
      .catch((error: unknown) => logFailure('ACCOUNT_CLEANUP_FAILED', error))
      .finally(() => {
        pending = undefined;
      });
  }
  const timer = setInterval(tick, 60_000).unref();
  tick();
  return async () => {
    clearInterval(timer);
    await pending;
  };
}
