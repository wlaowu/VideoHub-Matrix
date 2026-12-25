import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, unlink } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { desc, eq, sql } from 'drizzle-orm';
import {
  certificateCommand,
  certificateReceipt,
  certificateSnapshot,
  type CertificateCommand,
  type CertificateJob,
  type CertificateStatus,
} from '../../../packages/business-contracts/src/admin-certificates.ts';
import type { Db } from '../../db/client.ts';
import { certificateOperations } from '../../db/schema/certificates.ts';
import { HttpFailure } from '../../http/failure.ts';
import { parseJson } from '../../http/json.ts';

const dispatchWindow = 60 * 60 * 1000;
type Record = typeof certificateOperations.$inferSelect;
export type CertificateConfig = { statusDirectory: string; queueDirectory?: string };

export function certificateConfig(
  env: NodeJS.ProcessEnv,
  origin: string,
): CertificateConfig | undefined {
  const statusDirectory = env.YOUTUBE_CERTIFICATE_STATUS_DIR || '';
  const queueDirectory = env.YOUTUBE_CERTIFICATE_QUEUE_DIR || undefined;
  if (!statusDirectory && !queueDirectory) return undefined;
  if (
    !isAbsolute(statusDirectory) ||
    (queueDirectory && (!isAbsolute(queueDirectory) || queueDirectory === statusDirectory)) ||
    new URL(origin).protocol !== 'https:'
  )
    throw new Error('CERTIFICATE_CONFIG_INVALID');
  return { statusDirectory, queueDirectory };
}

async function readBounded(file: string, limit: number) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw new Error('CERTIFICATE_FILE_INVALID');
    const bytes = Buffer.alloc(limit + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== info.size) throw new Error('CERTIFICATE_FILE_INVALID');
    return parseJson(bytes.subarray(0, bytesRead).toString('utf8'));
  } finally {
    await handle.close();
  }
}

async function queueHas(config: CertificateConfig, id: string) {
  if (!config.queueDirectory) return false;
  try {
    return (await lstat(join(config.queueDirectory, id + '.json'))).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function receiptFor(config: CertificateConfig, record: Record) {
  try {
    const receipt = certificateReceipt.parse(
      await readBounded(join(config.statusDirectory, 'jobs', record.id + '.json'), 4096),
    );
    if (
      receipt.id !== record.id ||
      receipt.requestedAt !== record.requestedAt.toISOString() ||
      receipt.operation !== record.body.operation
    )
      throw new Error('CERTIFICATE_RECEIPT_INVALID');
    return receipt;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function jobFor(
  config: CertificateConfig,
  record: Record,
  now: number,
): Promise<CertificateJob> {
  const base = { source: 'admin' as const, reason: record.body.reason };
  const receipt = await receiptFor(config, record);
  if (receipt) return { ...receipt, ...base };
  return {
    ...base,
    id: record.id,
    operation: record.body.operation,
    requestedAt: record.requestedAt.toISOString(),
    state:
      now - record.requestedAt.getTime() >= dispatchWindow
        ? 'expired'
        : (await queueHas(config, record.id))
          ? 'queued'
          : 'awaiting_dispatch',
    startedAt: null,
    finishedAt: null,
    error: null,
  };
}

export function certificateAdmin(db: Db, domain: string, config?: CertificateConfig) {
  async function snapshot() {
    if (!config) return { state: 'not_configured' as const, worker: null };
    try {
      const worker = certificateSnapshot.parse(
        await readBounded(join(config.statusDirectory, 'status.json'), 65536),
      );
      if (worker.domain !== domain) return { state: 'unavailable' as const, worker: null };
      const age = Date.now() - Date.parse(worker.checkedAt);
      return {
        state: age > 120_000 || age < -10_000 ? ('stale' as const) : ('ready' as const),
        worker,
      };
    } catch {
      return { state: 'unavailable' as const, worker: null };
    }
  }

  async function status(): Promise<CertificateStatus> {
    const observed = await snapshot();
    const { worker, state } = observed;
    const now = Date.now();
    const remainingSeconds = worker?.managed
      ? Math.floor((Date.parse(worker.managed.validUntil) - now) / 1000)
      : null;
    let severity: CertificateStatus['severity'] = 'unknown';
    if (state === 'ready' && remainingSeconds !== null && worker?.managed) {
      if (Date.parse(worker.managed.validFrom) > now) severity = 'attention';
      else if (remainingSeconds <= 0) severity = 'expired';
      else if (remainingSeconds <= worker.thresholds.criticalDays * 86400) severity = 'critical';
      else if (
        worker.error ||
        worker.servedFingerprint !== worker.managed.fingerprint ||
        !worker.managed.hostnameMatches
      )
        severity = 'attention';
      else if (remainingSeconds <= worker.thresholds.warningDays * 86400) severity = 'warning';
      else severity = 'healthy';
    }
    const manual = config
      ? await Promise.all(
          (
            await db
              .select()
              .from(certificateOperations)
              .orderBy(desc(certificateOperations.requestedAt), desc(certificateOperations.id))
              .limit(20)
          ).map((record) => jobFor(config, record, now)),
        )
      : [];
    const automatic = (worker?.automatic ?? []).map((row) => ({
      ...row,
      reason: null,
      source: 'automatic' as const,
    }));
    return {
      ...observed,
      severity,
      remainingSeconds,
      canManage: Boolean(
        config?.queueDirectory &&
        state === 'ready' &&
        worker?.managed &&
        (await lstat(config.queueDirectory).catch(() => null))?.isDirectory(),
      ),
      serverNow: new Date(now).toISOString(),
      jobs: [...manual, ...automatic]
        .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
        .slice(0, 20),
    };
  }

  function unavailable(code = 'CERTIFICATE_UNAVAILABLE') {
    return new HttpFailure(503, code, undefined, '证书管理未就绪，请核对宿主机巡检状态。');
  }
  async function get(id: string) {
    if (!config) throw unavailable();
    const [record] = await db
      .select()
      .from(certificateOperations)
      .where(eq(certificateOperations.id, id));
    if (!record)
      throw new HttpFailure(404, 'CERTIFICATE_OPERATION_MISSING', undefined, '未找到该证书任务。');
    return jobFor(config, record, Date.now());
  }

  async function submit(input: unknown) {
    const command = certificateCommand.parse(input);
    if (!config?.queueDirectory) throw unavailable();
    const queueDirectory = config.queueDirectory;
    // Replays can read the durable result even while the host is stale.
    const [existing] = await db
      .select()
      .from(certificateOperations)
      .where(eq(certificateOperations.id, command.requestId));
    if (!existing) {
      const observed = await snapshot();
      if (observed.state !== 'ready' || !observed.worker?.managed) throw unavailable();
    }
    const record = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('videobuddy-youtube-certificates', 0))`,
      );
      const [current] = await tx
        .select()
        .from(certificateOperations)
        .where(eq(certificateOperations.id, command.requestId));
      if (current) {
        const normalized = certificateCommand.parse(current.body);
        if (JSON.stringify(normalized) !== JSON.stringify(command))
          throw new HttpFailure(
            409,
            'CERTIFICATE_COMMAND_CONFLICT',
            undefined,
            '该任务编号已用于其他操作。',
          );
        return current;
      }
      const active = await tx
        .select({ id: certificateOperations.id })
        .from(certificateOperations)
        .where(sql`${certificateOperations.requestedAt} > now() - interval '1 minute'`)
        .limit(1);
      if (active.length)
        throw new HttpFailure(429, 'CERTIFICATE_COMMAND_LIMIT', 60, '请等待一分钟后再提交。');
      const [created] = await tx
        .insert(certificateOperations)
        .values({ id: command.requestId, body: command })
        .returning();
      return created;
    });
    let result = await jobFor(config, record, Date.now());
    if (result.state === 'awaiting_dispatch') {
      const observed = await snapshot();
      if (observed.state !== 'ready' || !observed.worker?.managed)
        throw new HttpFailure(
          503,
          'CERTIFICATE_DISPATCH_PENDING',
          undefined,
          '任务已记录，请用原编号重试提交。',
        );
      await enqueue(queueDirectory, command, record.requestedAt);
      result = await jobFor(config, record, Date.now());
    }
    return result;
  }

  async function retry(id: string) {
    if (!config?.queueDirectory) throw unavailable();
    const [record] = await db
      .select()
      .from(certificateOperations)
      .where(eq(certificateOperations.id, id));
    if (!record)
      throw new HttpFailure(404, 'CERTIFICATE_OPERATION_MISSING', undefined, '未找到该证书任务。');
    return submit(record.body);
  }

  return { status, get, submit, retry };
}

async function enqueue(directory: string, command: CertificateCommand, requestedAt: Date) {
  const temporary = join(directory, '.' + randomUUID());
  try {
    if (!(await lstat(directory)).isDirectory()) throw new Error('QUEUE_NOT_DIRECTORY');
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(
        JSON.stringify({ ...command, requestedAt: requestedAt.toISOString() }) + '\n',
      );
      await file.sync();
    } finally {
      await file.close();
    }
    // Link atomically with no replacement. An already delivered ID is safe to observe.
    await link(temporary, join(directory, command.requestId + '.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
      throw new HttpFailure(
        503,
        'CERTIFICATE_DISPATCH_PENDING',
        undefined,
        '任务已记录，请用原编号重试提交。',
      );
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
