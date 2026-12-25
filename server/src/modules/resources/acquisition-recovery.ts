import { lockConnection, settingsFor, saveDiscoveryState } from './theaters.ts';
import { inArray, and, or, eq, lte, sql } from 'drizzle-orm';
import { resourceJobs, resourceCache } from '../../db/schema/resources.ts';
import type { Db, Tx } from '../../db/client.ts';
import { hash, recordFault, type Settings, type Ticket } from './policy.ts';
import { ProviderError } from './provider.ts';

const expired = or(
  and(eq(resourceJobs.state, 'running'), lte(resourceJobs.leaseUntil, sql`clock_timestamp()`)),
  and(
    inArray(resourceJobs.state, ['queued', 'waiting_quota']),
    sql`${resourceJobs.cursor} ? 'requestTicket'`,
  ),
);
export async function recoverExpired(tx: Tx, s: Settings) {
  const expiredJobs = await tx
    .select()
    .from(resourceJobs)
    .where(
      and(
        expired,
        s.theater === 'zh'
          ? inArray(resourceJobs.theater, ['global', 'zh'])
          : eq(resourceJobs.theater, 'en'),
      ),
    )
    .limit(24)
    .for('update', { skipLocked: true });
  for (const j of expiredJobs) {
    const ticket = j.cursor.requestTicket as Ticket | undefined;
    let code = null,
      next = Date.now(),
      state: 'failed' | 'queued' = 'queued';
    if (
      ticket &&
      s.encryptedCredential &&
      hash(s.encryptedCredential.toString('base64')) === ticket.generation
    ) {
      const error = new ProviderError(
        'transient',
        'requestOutcomeUnknown',
        ticket.method,
        ticket.params,
      );
      const fault = recordFault(s, j, error, ticket);
      if (fault) {
        next = fault.nextProbeAt ?? next;
        state = fault.phase === 'backoff' ? 'queued' : 'failed';
        code = error.message;
        j.cursor.blockedBy = fault.id;
      }
    }
    delete j.cursor.requestTicket;
    await tx
      .update(resourceJobs)
      .set({
        state,
        cursor: j.cursor,
        leaseOwner: null,
        leaseUntil: null,
        nextAttemptAt: new Date(next).toISOString(),
        updatedAt: sql`now()`,
        errorCode: code,
      })
      .where(eq(resourceJobs.id, j.id));
  }
  if (expiredJobs.length) {
    await saveDiscoveryState(tx, s);
    await tx
      .update(resourceCache)
      .set({ jobsVersion: sql`${resourceCache.jobsVersion}+1` })
      .where(
        expiredJobs.some((job) => job.theater === 'global')
          ? undefined
          : eq(resourceCache.theater, s.theater),
      );
  }
}
export async function recoverBeforeClaim(db: Db) {
  const [one] = await db.select({ id: resourceJobs.id }).from(resourceJobs).where(expired).limit(1);
  if (one)
    await db.transaction(async (tx) => {
      await lockConnection(tx);
      for (const theater of ['zh', 'en'] as const) {
        const s = await settingsFor(tx, theater);
        await recoverExpired(tx, s);
      }
    });
}
