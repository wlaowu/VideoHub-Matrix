// Explicit local integration run. No existing schema, account or R2 client.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const require = createRequire(import.meta.url);
require('ts-node').register({
  project: fileURLToPath(new URL('../apps/backend/tsconfig.json', import.meta.url)),
  compilerOptions: { strictNullChecks: true, incremental: false },
});
const {
  afterLibraryReceipt,
} = require('../libraries/nestjs-libraries/src/matrix/library/index.ts');
const config = mkdtempSync(join(tmpdir(), 'matrix-cleanup-'));
const password = randomBytes(24).toString('hex');
let container;
function docker(...args) {
  return execFileSync('docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
    env: {
      PATH: process.env.PATH,
      DOCKER_CONFIG: config,
      ...(args[0] === 'run' ? { POSTGRES_PASSWORD: password } : {}),
    },
  }).trim();
}
process.once('SIGINT', () => process.exit(130));
process.once('SIGTERM', () => process.exit(143));
process.once('exit', () => {
  try {
    if (container) docker('stop', '-t', '1', container);
  } finally {
    rmSync(config, { recursive: true, force: true });
  }
});

async function start() {
  const id = docker(
    'run',
    '--pull=never',
    '--rm',
    '-d',
    '--tmpfs',
    '/var/lib/postgresql/data',
    '-p',
    '127.0.0.1::5432',
    '-e',
    'POSTGRES_PASSWORD',
    '-e',
    'POSTGRES_DB=matrix_cleanup',
    'postgres:16-alpine',
  );
  assert.match(id, /^[a-f0-9]{64}$/);
  container = id;
  const addr = docker('port', id, '5432/tcp');
  assert.match(addr, /^127\.0\.0\.1:\d+$/);
  for (let n = 0; ; n++) {
    try {
      docker('exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'matrix_cleanup');
      break;
    } catch (error) {
      if (n >= 70) throw error;
      await delay(200);
    }
  }
  const { PrismaClient } = require('@prisma/client');
  return new PrismaClient({
    datasourceUrl:
      'postgresql://postgres:' + password + '@' + addr + '/matrix_cleanup?connection_limit=5',
  });
}

const db = await start();
try {
  // Test-only tables. Each asset includes its old manifest and reference counters.
  await db.$executeRaw`CREATE TABLE receipt (id text PRIMARY KEY, body jsonb NOT NULL)`;
  await db.$executeRaw`CREATE TABLE asset (
    id text PRIMARY KEY, rid text NOT NULL, payload jsonb NOT NULL,
    bucket text GENERATED ALWAYS AS (payload->'object'->>'bucket') STORED NOT NULL,
    object_key text GENERATED ALWAYS AS (payload->'object'->>'key') STORED NOT NULL,
    ref_count integer NOT NULL DEFAULT 0, intent jsonb,
    UNIQUE (bucket, object_key),
    CHECK (id IS NOT DISTINCT FROM (payload->'object'->>'id')),
    CHECK (intent IS NULL OR ref_count = 0))`;
  await verify();
} finally {
  await db.$disconnect();
}

async function verify() {
  const ref = { matrixId: 'matrix', dramaId: 'series', receiptId: 'receipt-v2' };
  const name = 'mock-library';
  const receipt = {
    ...ref,
    bucket: name,
    manifestId: 'v2',
    version: 2,
    current: true,
    state: 'admitted',
    videoKey: 'matrix/series/v2/movie.mp4',
    coverKey: 'matrix/series/v1/cover.jpg',
  };
  const old = {
    matrixId: ref.matrixId,
    dramaId: ref.dramaId,
    manifestId: 'v1',
    version: 1,
    reason: 'supplement',
    supersededBy: 'v2',
    receiptId: null,
  };
  const files = new Map();
  for (const [id, kind, key] of [
    ['movie', 'video', 'matrix/series/v1/movie.mp4'],
    ['cover', 'cover', receipt.coverKey],
    ['shared', 'video', 'matrix/series/v1/shared.mp4'],
    ['lost', 'cover', 'matrix/series/v1/alternate.jpg'],
  ]) {
    const object = {
      id,
      kind,
      key,
      bucket: name,
      ownerManifestId: old.manifestId,
      bytes: 128,
      sha256: 'a'.repeat(64),
      etag: '"' + 'b'.repeat(32) + '"',
    };
    files.set(key, object);
    const payload = { old, object, verified: true, sealed: true, pending: 0, retained: false };
    await db.$executeRaw`INSERT INTO asset(id,rid,payload) VALUES (${id},${
      ref.receiptId
    },${JSON.stringify(payload)}::jsonb)`;
  }
  // A second object ID must never point at the same physical key, even after removal.
  const rejectAlias = () =>
    assert.rejects(
      db.$executeRaw`INSERT INTO asset(id,rid,payload)
      SELECT 'alias','other-receipt',jsonb_set(payload,'{object,id}','"alias"')
      FROM asset WHERE id='movie'`,
      (err) => err.code === 'P2010' && err.meta?.code === '23505',
    );
  await rejectAlias();
  const ledger = {
    async candidates({ receiptId }) {
      const rows = await db.$queryRaw`SELECT id FROM asset WHERE rid=${receiptId} ORDER BY id`;
      return rows.map((x) => x.id);
    },
    locked({ receiptId }, id, decide) {
      return db.$transaction(async (tx) => {
        const [r] = await tx.$queryRaw`SELECT body FROM receipt WHERE id=${receiptId} FOR UPDATE`;
        const [a] =
          await tx.$queryRaw`SELECT payload,ref_count,intent FROM asset WHERE rid=${receiptId} AND id=${id} FOR UPDATE`;
        const snapshot = a
          ? { ...a.payload, receipt: r?.body ?? null, references: a.ref_count, intent: a.intent }
          : null;
        let saved;
        const result = decide(snapshot, (value) => {
          saved = structuredClone(value);
        });
        assert.ok(!(result instanceof Promise));
        if (saved) {
          assert.equal(saved.object.id, id);
          assert.equal(
            await tx.$executeRaw`UPDATE asset SET intent=${JSON.stringify(
              saved,
            )}::jsonb WHERE id=${id}`,
            1,
          );
        }
        return result;
      });
    },
  };
  const link = async (id) =>
    db.$executeRaw`UPDATE asset SET ref_count=ref_count+1 WHERE id=${id} AND intent IS NULL`;
  const rows = async () =>
    Object.fromEntries(
      (await db.$queryRaw`SELECT id,ref_count,intent->>'state' AS state FROM asset`).map((r) => [
        r.id,
        r,
      ]),
    );
  const reads = [],
    writes = [];
  const both = Promise.withResolvers();
  let sharedLink, lateLink, inFlightState;
  let arrived = 0,
    offline = false,
    concurrent = false;
  const bucket = {
    name,
    async inspect(object) {
      const { id, key } = object;
      reads.push(id);
      if (id === 'lost' && offline) return 'unknown';
      if (!files.has(key)) return 'missing';
      if (!isDeepStrictEqual(files.get(key), object)) return 'changed';
      // Both workers must see the original object before either can acquire the intent.
      if (concurrent && id === 'movie' && arrived < 2) {
        if (++arrived === 2) both.resolve();
        await Promise.race([both.promise, delay(3000, null, { ref: false })]);
      }
      // A reference arrives between the initial check and the write lock.
      if (id === 'shared') await (sharedLink ??= link(id));
      return 'same';
    },
    async remove({ id, key }) {
      writes.push(id);
      // A separate connection must see the committed intent and refuse new references.
      if (id === 'movie') {
        inFlightState = (await rows()).movie.state;
        lateLink = await link(id);
      }
      files.delete(key);
      if (id === 'lost') {
        offline = true;
        throw new Error('simulated lost delete receipt');
      }
    },
  };
  const deliver = () => afterLibraryReceipt(ref, ledger, bucket);
  const admit = (tx) =>
    tx.$executeRaw`INSERT INTO receipt(id,body) VALUES (${receipt.receiptId},${JSON.stringify(
      receipt,
    )}::jsonb)`;
  await assert.rejects(
    db.$transaction(async (tx) => {
      await admit(tx);
      await deliver(); // Simulate a premature event on another connection.
      throw new Error('rollback receipt');
    }),
    /rollback receipt/,
  );
  await deliver();
  assert.deepEqual(reads, []);
  assert.deepEqual(writes, []);
  console.log('PASS 未提交及已回滚的新版入库回执均未触碰模拟桶');

  // The commit is visible, but a failed intent transaction must precede any delete.
  await db.$transaction(admit);
  await db.$executeRaw`ALTER TABLE asset ADD CONSTRAINT fail_intent CHECK (intent IS NULL)`;
  await assert.rejects(deliver(), (err) => err.code === 'P2010' && err.meta?.code === '23514');
  assert.deepEqual(writes, []);
  assert.ok(Object.values(await rows()).every((r) => r.state === null));
  await db.$executeRaw`ALTER TABLE asset DROP CONSTRAINT fail_intent`;
  console.log('PASS 数据库拒绝清理意图时整笔回滚，未发送删除');

  // Simulate two subscribers to the same committed receipt.
  concurrent = true;
  const deliveries = await Promise.all([deliver(), deliver()]);
  assert.ok(
    deliveries.flat().some((item) => item.id === 'lost' && item.reason === 'verifying_delete'),
  );
  assert.ok(deliveries.flat().every((item) => item.id !== 'cover' || item.outcome === 'kept'));
  const first = await rows();
  assert.deepEqual([...writes].sort(), ['lost', 'movie']);
  assert.equal(first.movie.state, 'removed');
  assert.equal(first.cover.state, null);
  assert.ok(files.has(receipt.coverKey));
  assert.equal(first.lost.state, 'deleting');
  assert.equal(first.shared.ref_count, 1);
  assert.equal(first.shared.state, null);
  assert.equal(files.size, 2);
  assert.equal(first.movie.ref_count, 0);
  assert.equal(arrived, 2);
  assert.equal(await sharedLink, 1);
  assert.equal(inFlightState, 'deleting');
  assert.equal(lateLink, 0);
  await rejectAlias();
  console.log('PASS 全局 (bucket, key) 唯一，删除前和删除后均拒绝其他回执复用原键');
  console.log(
    'PASS 回执提交后两个消费者并发，每个废弃对象只删一次。保留复用封面，清理前接纳引用，清理中拒绝新增引用',
  );

  const before = reads.length;
  await db.$disconnect();
  offline = false;
  const recovered = await deliver();
  const reason = Object.fromEntries(recovered.map((item) => [item.id, item.reason]));
  assert.equal(reason.lost, 'confirmed_missing');
  assert.equal(reason.shared, 'referenced');
  assert.equal((await rows()).lost.state, 'removed');
  assert.deepEqual(reads.slice(before), ['lost']);
  await deliver();
  assert.deepEqual(reads.slice(before), ['lost']);
  assert.deepEqual([...writes].sort(), ['lost', 'movie']);
  console.log('PASS 删除回执丢失且查询未知时保留意图，重连查原对象补记完成，重放未再次删除');
}
