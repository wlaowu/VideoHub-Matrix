import { managedScan } from './channel-scans.ts';
import { lockConnection } from './theaters.ts';
import { randomUUID } from 'node:crypto';
import { sql, and, or, eq, lte, gt, inArray, asc } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { resourceJobs, resourceCache } from '../../db/schema/resources.ts';

export async function claimJob(db: Db, kind?: typeof resourceJobs.$inferSelect.kind) {
  return db.transaction(async (tx) => {
    await lockConnection(tx);
    const [job] = await tx
      .select({ id: resourceJobs.id })
      .from(resourceJobs)
      .where(
        and(
          kind ? eq(resourceJobs.kind, kind) : undefined,
          or(
            and(
              inArray(resourceJobs.state, ['queued', 'waiting_quota']),
              sql`(${resourceJobs.state}='queued' or not ${managedScan})`,
              lte(resourceJobs.nextAttemptAt, sql`now()`),
              sql`not (${resourceJobs.cursor} ? 'requestTicket')`,
            ),
            and(
              eq(resourceJobs.state, 'running'),
              lte(resourceJobs.leaseUntil, sql`now()`),
              // Requests with unknown outcomes must go through recoverExpired before a new lease.
              sql`not (${resourceJobs.cursor} ? 'requestTicket')`,
            ),
          ),
        ),
      )
      .orderBy(
        sql`case when ${resourceJobs.kind} in ('test','search') or ${resourceJobs.params}->>'purpose'='channel-preview' then 0 when ${resourceJobs.params}->>'purpose'='statistics-refresh' then 1 else 2 end`,
        sql`coalesce((select sum((q.used-q.interactive)::numeric / case q.bucket when 'search' then c.search_budget else c.data_budget end) from resource_library_quota q cross join resource_library_connection c where q.day=(now() at time zone 'America/Los_Angeles')::date and q.scope=${resourceJobs.theater}),0)`,
        asc(resourceJobs.nextAttemptAt),
        asc(resourceJobs.createdAt),
        asc(resourceJobs.id),
      )
      .limit(1)
      .for('update', { skipLocked: true });
    if (!job) return null;
    const leaseOwner = randomUUID();
    const [task] = await tx
      .update(resourceJobs)
      .set({
        state: 'running',
        leaseOwner,
        leaseUntil: sql`now()+interval '120 seconds'`,
        updatedAt: sql`now()`,
        attempts: sql`${resourceJobs.attempts}+1`,
      })
      .where(eq(resourceJobs.id, job.id))
      .returning();
    await tx
      .update(resourceCache)
      .set({ jobsVersion: sql`${resourceCache.jobsVersion}+1` })
      .where(task.theater === 'global' ? undefined : eq(resourceCache.theater, task.theater));
    return { ...task, leaseOwner };
  });
}
type Lease = { id: string; leaseOwner: string; theater: 'global' | 'zh' | 'en' };
type Settlement = Pick<
  typeof resourceJobs.$inferInsert,
  'state' | 'counts' | 'results' | 'errorCode' | 'cursor' | 'attempts'
> & { nextAttemptAt?: ReturnType<typeof sql> | string };
export async function settleJob(tx: Tx, lease: Lease, settlement: Settlement) {
  const updated = await tx
    .update(resourceJobs)
    .set({ ...settlement, leaseUntil: null, leaseOwner: null, updatedAt: sql`now()` })
    .where(
      and(
        eq(resourceJobs.id, lease.id),
        eq(resourceJobs.state, 'running'),
        eq(resourceJobs.leaseOwner, lease.leaseOwner),
        gt(resourceJobs.leaseUntil, sql`clock_timestamp()`),
      ),
    )
    .returning({ id: resourceJobs.id });
  if (!updated.length) return false;
  await tx
    .update(resourceCache)
    .set({ jobsVersion: sql`${resourceCache.jobsVersion}+1` })
    .where(lease.theater === 'global' ? undefined : eq(resourceCache.theater, lease.theater));
  return true;
}
export async function finishJob(db: Db, lease: Lease, counts: Record<string, number>) {
  return db.transaction(async (tx) => {
    await lockConnection(tx);
    return settleJob(tx, lease, { state: 'succeeded', counts, errorCode: null });
  });
}
