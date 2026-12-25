import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cycle, validateConfig } from '../../deploy/certificates/worker.mjs';

async function fixture(t, autoRenew = false, renewalMode) {
  const root = await mkdtemp(join(tmpdir(), 'youtube-cert-worker-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = validateConfig({
    domain: 'certificate.example.test',
    lineage: 'certificate-example-staging',
    queueDirectory: join(root, 'queue'),
    statusDirectory: join(root, 'public'),
    stateDirectory: join(root, 'private'),
    appUid: process.getuid() || 33,
    autoRenew,
    renewalMode,
  });
  await Promise.all([
    mkdir(config.queueDirectory),
    mkdir(config.stateDirectory),
    mkdir(join(config.statusDirectory, 'jobs'), { recursive: true }),
  ]);
  // Direct adapter tests may run under a root-owned CI sandbox.
  config.appUid = process.getuid();
  const time = { now: Date.now() };
  const calls = [];
  const leaf = {
    issuer: 'Synthetic CA',
    serial: 'A1',
    fingerprint: 'a'.repeat(64),
    validFrom: new Date(time.now - 1000).toISOString(),
    validUntil: new Date(time.now + 90 * 86400_000).toISOString(),
    hostnameMatches: true,
  };
  let active = leaf.fingerprint;
  const adapter = {
    clock: () => time.now,
    certificate: async () => ({ ...leaf }),
    probe: async () => active,
    run: async (file, args) => {
      calls.push([file, args]);
      if (file.endsWith('systemctl')) active = leaf.fingerprint;
    },
  };
  const run = () => cycle(config, adapter);
  const read = async (name) =>
    JSON.parse(await readFile(join(config.statusDirectory, name), 'utf8'));
  const enqueue = async (operation, fields = {}) => {
    const body = {
      requestId: randomUUID(),
      requestedAt: new Date(time.now).toISOString(),
      operation,
      reason: '合成用例',
      ...fields,
    };
    await writeFile(join(config.queueDirectory, body.requestId + '.json'), JSON.stringify(body), {
      mode: 0o600,
    });
    return body;
  };
  return { config, time, calls, leaf, adapter, run, read, enqueue };
}

test('test renewal stays in ACME staging, records the original ID and deduplicates replays', async (t) => {
  const f = await fixture(t);
  const cmd = await f.enqueue('test');
  await f.run();
  assert.equal((await f.read('jobs/' + cmd.requestId + '.json')).state, 'succeeded');
  assert.deepEqual(
    f.calls.map(([file]) => file),
    ['/usr/bin/certbot'],
  );
  assert.ok(f.calls[0][1].includes('--dry-run'));
  assert.ok(f.calls[0][1].includes(f.config.lineage));
  await f.enqueue('test', cmd);
  await f.run();
  assert.equal(f.calls.length, 1);
  const next = await f.enqueue('renew');
  await f.run();
  assert.equal((await f.read('jobs/' + next.requestId + '.json')).state, 'throttled');
});

const gatewayHelper = join(import.meta.dirname, '../../deploy/certificates/renew-gateway.sh');

test('gateway dry run uses only the configured lineage and never accepts a changed leaf', async (t) => {
  const f = await fixture(t, false, 'gateway');
  const testJob = await f.enqueue('test', { reason: '操作原因不会传给脚本' });
  await f.run();
  assert.deepEqual(f.calls, [[gatewayHelper, ['--cert-name', f.config.lineage, '--dry-run']]]);
  assert.equal((await f.read('jobs/' + testJob.requestId + '.json')).state, 'succeeded');
  f.time.now += 600_000;
  f.adapter.run = async () => {
    f.leaf.fingerprint = 'b'.repeat(64);
  };
  f.adapter.probe = async () => f.leaf.fingerprint;
  const changed = await f.enqueue('test');
  await f.run();
  assert.equal((await f.read('jobs/' + changed.requestId + '.json')).state, 'failed');
});

test('gateway automatic checks track deployment without calling host nginx', async (t) => {
  const f = await fixture(t, true, 'gateway');
  await f.run();
  assert.deepEqual(f.calls, [[gatewayHelper, ['--cert-name', f.config.lineage]]]);
  assert.equal((await f.read('status.json')).automatic[0].state, 'not_due');
  const invoke = f.adapter.run;
  f.adapter.run = async (...args) => {
    await invoke(...args);
    f.leaf.fingerprint = 'b'.repeat(64);
  };
  f.time.now += 6 * 3600_000;
  await f.run();
  assert.equal((await f.read('status.json')).automatic[0].error, 'CERTIFICATE_NOT_DEPLOYED');
  f.time.now += 6 * 3600_000;
  f.adapter.run = async (...args) => {
    await invoke(...args);
    f.leaf.fingerprint = 'c'.repeat(64);
  };
  f.adapter.probe = async () => f.leaf.fingerprint;
  await f.run();
  const result = await f.read('status.json');
  assert.equal(result.automatic[0].state, 'succeeded');
  assert.equal(result.error, null);
  assert.deepEqual(
    f.calls.map(([file]) => file),
    Array(3).fill(gatewayHelper),
  );
});

test('unsupported renewal modes cannot select a command or fall back to native', async (t) => {
  await assert.rejects(fixture(t, true, '/tmp/script'), /CERTIFICATE_CONFIG_INVALID/);
});

test('deployed cert is rechecked after reload, current matching cert skips unnecessary reload', async (t) => {
  const f = await fixture(t);
  const cmd = await f.enqueue('renew');
  await f.run();
  assert.equal((await f.read('jobs/' + cmd.requestId + '.json')).state, 'not_due');
  assert.equal(f.calls.length, 1);
  f.time.now += 600_000;
  const nativeRun = f.adapter.run;
  f.adapter.run = async (file, args) => {
    if (file.endsWith('certbot')) f.leaf.fingerprint = 'b'.repeat(64);
    await nativeRun(file, args);
  };
  const renewed = await f.enqueue('renew');
  await f.run();
  assert.equal((await f.read('jobs/' + renewed.requestId + '.json')).state, 'succeeded');
  const status = await f.read('status.json');
  assert.equal(status.servedFingerprint, f.leaf.fingerprint);
  assert.deepEqual(f.calls.slice(2), [
    ['/usr/sbin/nginx', ['-t']],
    ['/usr/bin/systemctl', ['reload', 'nginx.service']],
  ]);
});

test('a durable running receipt is quarantined after interruption and survives replay', async (t) => {
  const f = await fixture(t);
  const request = await f.enqueue('renew');
  const file = 'jobs/' + request.requestId + '.json';
  await writeFile(
    join(f.config.statusDirectory, file),
    JSON.stringify({
      id: request.requestId,
      operation: 'renew',
      requestedAt: request.requestedAt,
      startedAt: request.requestedAt,
      finishedAt: null,
      state: 'running',
      error: null,
    }),
  );
  await f.run();
  assert.equal((await f.read(file)).error, 'CERTIFICATE_OPERATION_INTERRUPTED');
  assert.deepEqual(f.calls, []);
  await f.enqueue('renew', request);
  await f.run();
  assert.deepEqual(f.calls, []);
});

test('thresholds persist and invalid policy fields or symlinks are ignored', async (t) => {
  const f = await fixture(t);
  await f.enqueue('settings', { warningDays: 25, criticalDays: 5 });
  const invalid = await f.enqueue('renew', { domain: 'outside.example.test' });
  await symlink(
    join(f.config.queueDirectory, invalid.requestId + '.json'),
    join(f.config.queueDirectory, randomUUID() + '.json'),
  );
  await f.run();
  assert.deepEqual((await f.read('status.json')).thresholds, { warningDays: 25, criticalDays: 5 });
  assert.deepEqual(await readdir(f.config.queueDirectory), []);
  assert.deepEqual(f.calls, []);
});

test('single automatic schedule publishes its result and next check without extra renewal', async (t) => {
  const f = await fixture(t, true);
  await f.run();
  const first = await f.read('status.json');
  assert.equal(first.autoRenewEnabled, true);
  assert.equal(first.automatic[0].state, 'not_due');
  assert.equal(Date.parse(first.nextAutoRenewAt), f.time.now + 6 * 3600_000);
  f.time.now += 30_000;
  await f.run();
  assert.equal(f.calls.length, 1);
});

const queueId = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('junk names, UUID directories and malformed JSON do not consume the 32 valid slots', async (t) => {
  const f = await fixture(t);
  const queue = f.config.queueDirectory;
  for (let n = 0; n < 32; n++) {
    await writeFile(join(queue, '-' + n + '.json'), '{}');
    await mkdir(join(queue, queueId(n) + '.json'));
    await writeFile(join(queue, queueId(32 + n) + '.json'), '{', { mode: 0o600 });
  }
  for (let n = 0; n < 33; n++) {
    await f.enqueue('settings', {
      requestId: queueId(64 + n),
      requestedAt: new Date(f.time.now - n * 1000).toISOString(),
      warningDays: 10 + n,
      criticalDays: 5,
    });
  }
  const jobs = join(f.config.statusDirectory, 'jobs');
  await f.run();
  assert.equal((await readdir(jobs)).length, 32);
  assert.equal((await f.read('status.json')).thresholds.warningDays, 10);
  assert.equal((await readdir(queue)).filter((name) => name.startsWith('0')).length, 33);
  await f.run();
  assert.equal((await readdir(jobs)).length, 33);
  assert.equal((await f.read('jobs/' + queueId(96) + '.json')).state, 'succeeded');
  assert.ok((await lstat(join(queue, queueId(0) + '.json'))).isDirectory());
  assert.deepEqual(f.calls, []);
});

test('a directory matching a completed ID cannot abort the next job or change the receipt', async (t) => {
  const f = await fixture(t);
  const first = await f.enqueue('test', { requestId: queueId(1) });
  await f.run();
  await mkdir(join(f.config.queueDirectory, first.requestId + '.json'));
  const next = await f.enqueue('settings', { warningDays: 22, criticalDays: 4 });
  await f.run();
  for (const job of [first, next])
    assert.equal((await f.read('jobs/' + job.requestId + '.json')).state, 'succeeded');
  assert.equal(f.calls.length, 1);
});

test('only stale app-owned .UUID files are unlinked, never directories, targets or fresh writes', async (t) => {
  const f = await fixture(t);
  const path = (name) => join(f.config.queueDirectory, name);
  const stale = path('.' + randomUUID());
  const fresh = path('.' + randomUUID());
  const unrelated = path('.backup');
  const directory = path('.' + randomUUID());
  const alias = path('.' + randomUUID());
  const target = join(f.config.stateDirectory, 'untouched');
  const old = new Date(f.time.now - 3600_001);
  await mkdir(directory);
  for (const file of [stale, fresh, target, unrelated])
    await writeFile(file, 'keep', { mode: 0o600 });
  await symlink(target, alias);
  await link(stale, path('published'));
  for (const file of [stale, target, unrelated, directory]) await utimes(file, old, old);
  await f.run();
  await assert.rejects(lstat(stale), { code: 'ENOENT' });
  for (const file of [fresh, target, unrelated, path('published')])
    assert.equal(await readFile(file, 'utf8'), 'keep');
  assert.ok((await lstat(directory)).isDirectory());
  assert.ok((await lstat(alias)).isSymbolicLink());
  f.config.appUid++;
  await utimes(fresh, old, old);
  await f.run();
  assert.equal(await readFile(fresh, 'utf8'), 'keep');
});

test('a receipt symlink cannot authorize replay or stop unrelated commands', async (t) => {
  const f = await fixture(t);
  const request = await f.enqueue('test', { requestId: queueId(1) });
  const path = join(f.config.statusDirectory, 'jobs', request.requestId + '.json');
  const target = join(f.config.stateDirectory, 'decoy');
  await writeFile(target, 'null');
  await symlink(target, path);
  const valid = await f.enqueue('settings', { warningDays: 24, criticalDays: 5 });
  await f.run();
  assert.deepEqual(f.calls, []);
  assert.ok((await lstat(path)).isSymbolicLink());
  assert.equal((await f.read('jobs/' + valid.requestId + '.json')).state, 'succeeded');
});

test('persistent fresh temp files cannot starve requests across bounded scans', async (t) => {
  const f = await fixture(t);
  for (let n = 0; n < 256; n++)
    await writeFile(join(f.config.queueDirectory, '.' + queueId(n)), '', { mode: 0o600 });
  const cmd = await f.enqueue('test');
  for (let cycle = 0; cycle < 2; cycle++) {
    await f.run();
    assert.deepEqual(f.calls, []);
  }
  await f.run();
  assert.equal((await f.read('jobs/' + cmd.requestId + '.json')).state, 'succeeded');
  assert.equal((await readdir(f.config.queueDirectory)).length, 256);
  assert.equal(f.calls.length, 1);
});

test('a JSON array cannot impersonate the UUID string of a queue file', async (t) => {
  const f = await fixture(t);
  await f.enqueue('renew', { requestId: [queueId(1)] });
  await f.run();
  assert.deepEqual(f.calls, []);
  assert.deepEqual(await readdir(f.config.queueDirectory), []);
  assert.deepEqual(await readdir(join(f.config.statusDirectory, 'jobs')), []);
});

test('a request expiring during an earlier operation cannot change thresholds', async (t) => {
  const f = await fixture(t);
  await f.enqueue('test', { requestedAt: new Date(f.time.now - 3599_000).toISOString() });
  const next = await f.enqueue('settings', {
    requestedAt: new Date(f.time.now - 3598_000).toISOString(),
    warningDays: 24,
    criticalDays: 4,
  });
  const command = f.adapter.run;
  f.adapter.run = async (...args) => {
    await command(...args);
    f.time.now += 3000;
  };
  await f.run();
  assert.equal(f.calls.length, 1);
  assert.deepEqual((await f.read('status.json')).thresholds, { warningDays: 30, criticalDays: 7 });
  await assert.rejects(f.read('jobs/' + next.requestId + '.json'), { code: 'ENOENT' });
  assert.deepEqual(await readdir(f.config.queueDirectory), []);
});
