import { requireReady } from './db/readiness.ts';
import { releaseConfig } from './modules/releases/index.ts';
import type { Monitoring } from './modules/operations.ts';
import type { IncomingMessage, ServerResponse, Server } from 'node:http';
import { hkdfSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { logFailure } from './infra/failure-log.ts';
import { ServiceWork, drainHttp } from './http/drain.ts';
import { certificateConfig } from './modules/certificates/index.ts';
import { startAccountCleanup } from './modules/account/limits.ts';
import { startFinanceWorker } from './modules/youtube/finance.ts';
import { startCollector } from './modules/resources/collector.ts';
import { createApp } from './app.ts';
import { createHttpsFetcher } from './infra/https-fetcher.ts';
import { PowerTokens } from './infra/powertokens.ts';
import { readFile } from 'node:fs/promises';
import { rateUnits } from './infra/decimal.ts';
import { createDatabase } from './db/client.ts';
import type { YoutubeContext } from './modules/youtube/context.ts';
type ServeWeb = (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
type DevWeb = { serve: ServeWeb; close: () => Promise<void> };

export async function startService(
  attachDevWeb?: (server: Server) => Promise<DevWeb>,
  mailer?: YoutubeContext['mailer'],
) {
  const port = Number(process.env.PORT ?? 8230);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT_INVALID');
  const origin = process.env.YOUTUBE_ORIGIN ?? 'http://127.0.0.1:' + port;
  const secret = process.env.YOUTUBE_CSRF_SECRET ?? '';
  if (!/^[a-f\d]{64}$/i.test(secret))
    throw new Error('YOUTUBE_CSRF_SECRET must be 32 hex-encoded bytes');
  if (
    attachDevWeb &&
    (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname) ||
      new URL(origin).protocol !== 'http:')
  )
    throw new Error('DEV_WEB_REQUIRES_LOOPBACK');
  const power =
    process.env.YOUTUBE_POWER_BASE ||
    process.env.YOUTUBE_POWER_TOKEN ||
    process.env.YOUTUBE_POWER_TOKEN_FILE
      ? await PowerTokens.fromEnv(process.env)
      : undefined;
  const releases = await releaseConfig(process.env, origin);
  const monitoring: Monitoring = { backupFile: process.env.YOUTUBE_BACKUP_STATUS_FILE };
  const certificates = certificateConfig(process.env, origin);
  const resourceHttp = createHttpsFetcher(process.env);
  const pointsPerYuan = process.env.YOUTUBE_POINTS_PER_YUAN ?? '10';
  rateUnits(pointsPerYuan);
  const secretBytes = Buffer.from(secret, 'hex');
  async function vault(file: string | undefined, purpose: string) {
    const key = file
      ? await readFile(file)
      : Buffer.from(hkdfSync('sha256', secretBytes, '', purpose, 32));
    if (key.length !== 32) throw new Error('VAULT_REQUIRES_32_BYTES');
    return key;
  }
  const resourceVault = await vault(process.env.YOUTUBE_RESOURCE_VAULT_FILE, 'resource-credential');
  const memberVault = await vault(process.env.YOUTUBE_MEMBER_VAULT_FILE, 'member-key');
  const { db, pool } = createDatabase(process.env.DATABASE_URL ?? '');
  const smtpEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => name.startsWith('YOUTUBE_SMTP_') || name === 'YOUTUBE_FROM',
    ),
  );
  const work = new ServiceWork();
  const youtube = {
    work,
    db,
    power,
    memberVault,
    pointsPerYuan,
    expectedKeyPrefix: process.env.YOUTUBE_EXPECTED_KEY_PREFIX ?? '',
    secret: secretBytes,
    smtpEnv,
    mailer,
    origin,
  };
  let web: DevWeb | undefined;
  const server = createApp({
    ...youtube,
    origin,
    resourceVault,
    webRoot: process.env.YOUTUBE_WEB_DIR ?? fileURLToPath(new URL('./admin/', import.meta.url)),
    csrfSecret: secretBytes,
    certificates,
    releases,
    monitoring,
    devWeb: attachDevWeb ? (req, res) => web!.serve(req, res) : undefined,
  });
  try {
    await requireReady(db);
    if (attachDevWeb) web = await attachDevWeb(server);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    resourceHttp.close();
    await web?.close();
    await pool.end();
    throw error;
  }
  console.log('VIDEOBUDDY_YOUTUBE_READY', origin);
  const stopAccountCleanup = startAccountCleanup(youtube);
  const stopCollector = startCollector(db, resourceVault, resourceHttp.fetcher, () => {
    monitoring.collector = Date.now();
  });
  const stopFinance = power
    ? startFinanceWorker(youtube, (health) => {
        monitoring.finance = Date.now();
        monitoring.financeHealth = health;
        if (health === 'ok') monitoring.financeSuccess = monitoring.finance;
      })
    : undefined;
  let stopping: Promise<void> | undefined;
  function stop() {
    stopping ??= work
      .drain(
        [
          drainHttp(server),
          stopCollector().finally(() => resourceHttp.close()),
          stopFinance?.(),
          stopAccountCleanup(),
          web?.close(),
        ],
        () => power?.stop(),
      )
      .catch((error) => {
        logFailure('SERVICE_STOP_INCOMPLETE', error);
        process.exitCode = 1;
      })
      .finally(() => pool.end());
    return stopping;
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return stop;
}
