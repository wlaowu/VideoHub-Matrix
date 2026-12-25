import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cycle } from '../../deploy/certificates/worker.mjs';
import { certificateAdmin } from '../../src/modules/certificates/index.ts';
import { testDatabase } from './database.mjs';

test('after 365 days the original intent and receipt still govern history and replay', async (t) => {
  const { db, pool } = await testDatabase(t);
  await pool.query(await readFile('src/db/migrations/0010_admin_certificates.sql', 'utf8'));
  const root = await mkdtemp(join(tmpdir(), 'youtube-certificate-history-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = {
    domain: 'certificate.example.test',
    lineage: 'fixture',
    queueDirectory: join(root, 'queue'),
    statusDirectory: join(root, 'public'),
    stateDirectory: join(root, 'private'),
    appUid: process.getuid(),
    autoRenew: false,
  };
  const jobs = join(config.statusDirectory, 'jobs');
  await mkdir(jobs, { recursive: true });
  await mkdir(config.queueDirectory);
  await mkdir(config.stateDirectory);
  const now = Date.now();
  const old = now - 366 * 86400_000;
  const requestedAt = new Date(old).toISOString();
  const command = () => ({ requestId: randomUUID(), operation: 'test', reason: '历史演练' });
  const completed = command();
  const running = command();
  const undelivered = command();
  for (const body of [completed, running, undelivered])
    await pool.query(
      'insert into certificate_operations(id, body, requested_at) values ($1,$2,$3)',
      [body.requestId, body, requestedAt],
    );
  const receipt = (body) => join(jobs, body.requestId + '.json');
  await writeFile(
    receipt(running),
    JSON.stringify({
      id: running.requestId,
      operation: 'test',
      requestedAt,
      startedAt: requestedAt,
      state: 'running',
      finishedAt: null,
      error: null,
    }),
  );
  let executions = 0;
  const run = (time) =>
    cycle(config, {
      clock: () => time,
      certificate: async () => ({
        issuer: 'Test',
        serial: '01',
        hostnameMatches: true,
        fingerprint: 'a'.repeat(64),
        validFrom: new Date(time - 1000).toISOString(),
        validUntil: new Date(time + 86400_000).toISOString(),
      }),
      probe: async () => 'a'.repeat(64),
      run: async () => {
        executions++;
      },
    });
  const deliver = (time) =>
    writeFile(
      join(config.queueDirectory, completed.requestId + '.json'),
      JSON.stringify({ ...completed, requestedAt: new Date(time).toISOString() }),
      { mode: 0o600 },
    );
  await deliver(old);
  await run(old);
  for (const body of [completed, running])
    await utimes(receipt(body), new Date(old), new Date(old));
  const original = await readFile(receipt(completed), 'utf8');
  // Even a fresh timestamp on an old UUID must not start another operation.
  await deliver(now);
  await run(now);
  assert.equal(executions, 1);
  assert.equal(await readFile(receipt(completed), 'utf8'), original);
  const admin = certificateAdmin(db, config.domain, config);
  const history = await admin.status();
  assert.equal(history.state, 'ready');
  assert.equal(history.jobs.find((job) => job.id === completed.requestId).state, 'succeeded');
  assert.equal((await admin.retry(completed.requestId)).state, 'succeeded');
  assert.equal((await admin.retry(running.requestId)).state, 'running');
  assert.equal((await admin.retry(undelivered.requestId)).state, 'expired');
  await assert.rejects(admin.submit({ ...completed, reason: '改变原意' }), { status: 409 });
  assert.deepEqual(await readdir(config.queueDirectory), []);
  assert.equal(
    (await pool.query('select count(*)::int as n from certificate_operations')).rows[0].n,
    3,
  );
});
