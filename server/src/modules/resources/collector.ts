import { reviewBacklog } from './automatic-review.ts';
import { registerCollector } from './worker-wakeup.ts';
import { settingsFor, saveDiscoveryState } from './theaters.ts';
import { resourceConnection } from '../../db/schema/resources.ts';
import { logFailure } from '../../infra/failure-log.ts';
import { ZodError } from 'zod';
import { eq, and, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { resourceJobs, resourceSettings, resourceCache } from '../../db/schema/resources.ts';
import { execute } from './acquisition.ts';
import { makeContext } from './acquisition-context.ts';
import { claimJob, settleJob } from './jobs.ts';
import { youtubeProvider, ProviderError, type Fetcher } from './provider.ts';
import {
  checkReady,
  lockLease,
  policy,
  recordFault,
  reserve,
  WorkError,
  type Ticket,
} from './policy.ts';
import { recoverBeforeClaim } from './acquisition-recovery.ts';
import { scheduleResourceJobs } from './scheduler.ts';
export { scheduleResourceJobs };
type Kind = typeof resourceJobs.$inferSelect.kind;
const iso = (n: number) => new Date(n).toISOString();

export async function runResourceJob(
  db: Db,
  vault: Buffer,
  fetcher: Fetcher = fetch,
  signal?: AbortSignal,
  kind?: Kind,
) {
  await recoverBeforeClaim(db);
  const job = await claimJob(db, kind);
  if (!job) return;
  const s = await settingsFor(db, job.theater === 'global' ? 'zh' : job.theater);
  const youtube = youtubeProvider(
    fetcher,
    signal,
    (method, params) => reserve(db, job, s.encryptedCredential, vault, method, params),
    s.theater,
  );
  const w = makeContext(db, job, s, youtube);
  try {
    await execute(w);
    signal?.throwIfAborted();
    await db.transaction(async (tx) => {
      const { settings, job: currentJob } = await lockLease(tx, job);
      await checkReady(tx, settings, job, s.encryptedCredential);
      if (
        job.theater !== 'global' &&
        (s.rulesRevision !== settings.rulesRevision || s.revision !== settings.revision)
      ) {
        delete currentJob.cursor.requestTicket;
        await settleJob(tx, job, {
          state: 'queued',
          cursor: currentJob.cursor,
          errorCode: null,
          nextAttemptAt: sql`now()`,
        });
        return;
      }
      if (Array.isArray(currentJob.counts.relatedJobs))
        w.counts.relatedJobs = [
          ...new Set([
            ...w.counts.relatedJobs,
            ...currentJob.counts.relatedJobs.filter((id): id is string => typeof id === 'string'),
          ]),
        ];
      for (const apply of w.apply) await apply(tx, settings);
      for (const field of ['statisticsRequests', 'explorationUsage'])
        if (currentJob.cursor[field] !== undefined) w.cursor[field] = currentJob.cursor[field];
      const p = policy(settings);
      let sharedEndpointRecovered = false;
      for (const fault of Object.values(p.failureCircuits ?? {}))
        if (fault.leaseOwner === job.leaseOwner && fault.phase === 'half_open') {
          sharedEndpointRecovered ||= fault.scope === 'endpoint';
          fault.epoch = (fault.epoch ?? 0) + 1;
          fault.phase = 'closed';
          fault.probeJobId = null;
          fault.leaseOwner = undefined;
          fault.leaseUntil = undefined;
          // Only wake jobs deferred by this circuit.
          await tx
            .update(resourceJobs)
            .set({ nextAttemptAt: sql`now()`, errorCode: null })
            .where(
              and(
                sql`(${resourceJobs.state}='queued' or
                  (${resourceJobs.state}='waiting_quota' and not (${resourceJobs.cursor} ? 'waitingBudget')))`,
                sql`${resourceJobs.cursor}->>'blockedBy'=${fault.id}`,
              ),
            );
        }
      if (sharedEndpointRecovered)
        await tx.update(resourceCache).set({
          jobsVersion: sql`${resourceCache.jobsVersion}+1`,
          settingsVersion: sql`${resourceCache.settingsVersion}+1`,
        });
      if (job.kind === 'test') {
        await tx
          .update(resourceConnection)
          .set({ verifiedAt: sql`now()` })
          .where(eq(resourceConnection.id, 1));
        await tx
          .update(resourceCache)
          .set({ settingsVersion: sql`${resourceCache.settingsVersion}+1` });
      }
      if (w.done && job.params.purpose === 'scheduled-discovery-v2')
        await tx
          .update(resourceSettings)
          .set({ lastDiscoveryAt: sql`now()` })
          .where(eq(resourceSettings.theater, s.theater));
      if (w.cursor.discoveryEvents) p.trackingStartedAt ??= Date.now();
      await saveDiscoveryState(tx, settings);
      if (!w.error) delete w.cursor.blockedBy;
      delete w.cursor.waitingBudget;
      delete w.cursor.requestTicket;
      if (
        !(await settleJob(tx, job, {
          state: w.done ? 'succeeded' : 'queued',
          counts: w.counts,
          results: w.results,
          cursor: w.cursor,
          attempts: 0,
          errorCode: w.error,
          nextAttemptAt: w.nextAt ? iso(w.nextAt) : sql`now()`,
        }))
      )
        throw new WorkError('RESOURCE_JOB_CANCELLED');
    });
  } catch (cause) {
    if (cause instanceof WorkError && cause.message === 'RESOURCE_JOB_CANCELLED') return;
    if (!signal?.aborted && !(cause instanceof WorkError) && !(cause instanceof ProviderError))
      logFailure('RESOURCE_OPERATION_FAILED', cause);
    await db.transaction(async (tx) => {
      let locked;
      try {
        locked = await lockLease(tx, job);
      } catch (err) {
        if (err instanceof WorkError) return;
        throw err;
      }
      const { settings, job: current } = locked;
      const ticket = current.cursor.requestTicket as Ticket | undefined;
      const e =
        cause instanceof ZodError && ticket
          ? new ProviderError('transient', 'upstreamInvalid', ticket.method, ticket.params)
          : cause;
      let nextAt = e instanceof WorkError ? e.nextAt : undefined;
      let code =
        e instanceof WorkError || e instanceof ProviderError
          ? e.message
          : 'RESOURCE_OPERATION_FAILED';
      let state: 'failed' | 'queued' | 'waiting_quota' | 'succeeded' | 'cancelled' = 'failed';
      if (signal?.aborted) {
        state = 'queued';
        code = 'RESOURCE_WORKER_STOPPED';
      } else if (
        e instanceof ProviderError &&
        settings.encryptedCredential?.equals(s.encryptedCredential!)
      ) {
        const fault = recordFault(
          settings,
          job,
          e,
          current.cursor.requestTicket as Ticket | undefined,
        );
        if (fault) {
          if (fault.scope === 'endpoint' || fault.scope === 'quota')
            await tx.update(resourceCache).set({
              jobsVersion: sql`${resourceCache.jobsVersion}+1`,
              settingsVersion: sql`${resourceCache.settingsVersion}+1`,
            });
          nextAt = fault.nextProbeAt ?? undefined;
          current.cursor.blockedBy = fault.id;
          state =
            fault.category === 'quota'
              ? 'waiting_quota'
              : fault.phase === 'backoff'
                ? 'queued'
                : 'failed';
        } else {
          state = 'queued';
          nextAt = Date.now() + 1000;
        }
        await saveDiscoveryState(tx, settings);
      } else if (nextAt) {
        state = [
          'RESOURCE_CIRCUIT_OPEN',
          'RESOURCE_PROBE_COOLDOWN',
          'RESOURCE_CHANNEL_CAPACITY',
        ].includes(code)
          ? 'queued'
          : 'waiting_quota';
      } else if (code === 'RESOURCE_EXPLORATION_LIMIT' || code === 'RESOURCE_STATISTICS_DAY_CLOSED')
        state = 'succeeded';
      else if (code === 'RESOURCE_POLICY_CHANGED') state = 'cancelled';
      if (job.params.purpose === 'failure-probe' && !['queued', 'waiting_quota'].includes(state)) {
        const probe = policy(settings).failureCircuits?.[String(job.params.failureId)];
        if (probe?.probeJobId === job.id) {
          probe.probeJobId = null;
          if (probe.leaseOwner === job.leaseOwner) {
            probe.phase = 'open';
            probe.leaseOwner = undefined;
            probe.leaseUntil = undefined;
          }
          await saveDiscoveryState(tx, settings);
          if (probe.scope === 'endpoint')
            await tx.update(resourceCache).set({
              jobsVersion: sql`${resourceCache.jobsVersion}+1`,
              settingsVersion: sql`${resourceCache.settingsVersion}+1`,
            });
        }
      }
      if (e instanceof WorkError && e.waitingBudget) current.cursor.waitingBudget = e.waitingBudget;
      if (e instanceof WorkError && e.faultId) current.cursor.blockedBy = e.faultId;
      const fault = policy(settings).failureCircuits?.[String(current.cursor.blockedBy)];
      const counts = { ...current.counts };
      if (fault && ['source', 'input', 'rejected'].includes(fault.category)) {
        const inputs = w.params.inputs ?? [],
          idx = Number(current.cursor.index ?? 0);
        if (job.kind === 'import' && inputs.length > 1 && idx < inputs.length) {
          const deferred = (current.cursor.failureDeferred ??= {}) as Record<
            string,
            { failureId: string }
          >;
          if (!deferred[idx]) counts.deferred = Number(counts.deferred ?? 0) + 1;
          deferred[idx] = { failureId: fault.id };
          delete current.cursor.fetched;
          if (idx + 1 < inputs.length && !current.cursor.scannedInputs) {
            current.cursor.index = idx + 1;
            nextAt = Date.now();
          } else {
            current.cursor.scannedInputs = inputs.length;
            current.cursor.index = Number(Object.keys(deferred)[0]);
            nextAt = Math.max(Date.now() + 60000, fault.nextProbeAt ?? 0);
          }
          state = 'queued';
        }
      }
      delete current.cursor.requestTicket;
      if (
        !(await settleJob(tx, job, {
          state,
          errorCode: code,
          cursor: current.cursor,
          counts,
          nextAttemptAt: nextAt ? iso(nextAt) : sql`now()`,
        }))
      )
        throw new WorkError('RESOURCE_JOB_CANCELLED');
    });
  }
}
export async function resourceProbe(
  db: Db,
  vault: Buffer,
  fetcher: Fetcher = fetch,
  signal?: AbortSignal,
) {
  await runResourceJob(db, vault, fetcher, signal, 'test');
}
export function startCollector(
  db: Db,
  vault: Buffer,
  fetcher: Fetcher = fetch,
  heartbeat?: () => void,
) {
  const controller = new AbortController();
  let pending: Promise<void> | undefined,
    lastSchedule = 0;
  let wakeRequested = false;
  let backlog = new Set<'zh' | 'en'>();
  const tick = () => {
    if (pending || controller.signal.aborted) return;
    pending = (async () => {
      const signal = controller.signal;
      // A failed stage cannot starve existing leases or the other theater.
      // Retry failed maintenance on the next minute, never on every wake-up.
      if (Date.now() - lastSchedule >= 60000) {
        lastSchedule = Date.now();
        backlog = new Set(['zh', 'en']);
        try {
          await scheduleResourceJobs(db);
        } catch (error) {
          if (!signal.aborted) logFailure('RESOURCE_SCHEDULE_FAILED', error);
        }
      }
      if (signal.aborted) return;
      try {
        await runResourceJob(db, vault, fetcher, signal);
        if (!signal.aborted) heartbeat?.();
      } catch (error) {
        if (!signal.aborted) logFailure('RESOURCE_JOB_LOOP_FAILED', error);
      }
      for (const theater of backlog) {
        if (signal.aborted) break;
        try {
          if (!(await reviewBacklog(db, theater))) backlog.delete(theater);
        } catch (error) {
          backlog.delete(theater);
          if (!signal.aborted)
            logFailure(
              theater === 'zh' ? 'RESOURCE_REVIEW_ZH_FAILED' : 'RESOURCE_REVIEW_EN_FAILED',
              error,
            );
        }
      }
    })()
      .catch((error: unknown) => logFailure('RESOURCE_WORKER_FAILED', error))
      .finally(() => {
        pending = undefined;
        if (wakeRequested) {
          wakeRequested = false;
          tick();
        }
      });
  };
  const unregister = registerCollector(db, () => {
    if (pending) wakeRequested = true;
    else tick();
  });
  const timer = setInterval(tick, 2000);
  timer.unref();
  tick();
  return async () => {
    unregister();
    clearInterval(timer);
    controller.abort();
    await pending;
  };
}
