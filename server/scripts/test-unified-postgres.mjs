import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { readdir } from 'node:fs/promises';
import pg from 'pg';

const exec = promisify(execFile);
const controller = new AbortController();
const signal = controller.signal;
const abort = () => controller.abort();
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
let container;

async function temporaryServer() {
  const password = randomBytes(24).toString('hex');
  const create = await exec(
    'docker',
    [
      'create',
      '--rm',
      '--publish',
      '127.0.0.1::5432',
      '--env',
      'POSTGRES_PASSWORD',
      'postgres:17.11-bookworm',
    ],
    {
      env: { ...process.env, POSTGRES_PASSWORD: password },
    },
  );
  container = create.stdout.trim();
  await exec('docker', ['start', container], { signal });
  const mapping = await exec('docker', ['port', container, '5432/tcp'], { signal });
  const port = /127\.0\.0\.1:(\d+)/.exec(mapping.stdout)?.[1];
  if (!port) throw new Error('PostgreSQL test port unavailable');
  const url = 'postgresql://postgres:' + password + '@127.0.0.1:' + port + '/postgres';
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 1000 });
    try {
      await client.connect();
      await client.query('select 1');
      return url;
    } catch {
      await delay(200, undefined, { signal });
    } finally {
      await client.end().catch(() => {});
    }
  }
  throw new Error('PostgreSQL 17 test instance did not start');
}
async function run(args, url) {
  signal.throwIfAborted();
  const proc = spawn(process.execPath, args, {
    stdio: 'inherit',
    env: { ...process.env, YOUTUBE_TEST_DATABASE_URL: url },
  });
  const stop = () => proc.kill('SIGTERM');
  signal.addEventListener('abort', stop, { once: true });
  try {
    const [code] = await once(proc, 'exit');
    if (code !== 0) throw new Error('PostgreSQL integration suite failed');
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
try {
  const url = process.env.YOUTUBE_TEST_DATABASE_URL || (await temporaryServer());
  const files = (await readdir('tests/unified'))
    .filter((f) => f.endsWith('.pg.mjs'))
    .sort()
    .map((f) => 'tests/unified/' + f);
  await run(['--test', '--test-concurrency=4', ...files], url);
  for (const file of (await readdir('tests/unified'))
    .filter((f) => f.endsWith('.fixture.mjs'))
    .sort()) {
    await run(['scripts/with-youtube-release2-fixtures.mjs', 'tests/unified/' + file], url);
  }
} finally {
  if (container) await exec('docker', ['rm', '--force', container]);
  process.off('SIGTERM', abort);
  process.off('SIGINT', abort);
}
