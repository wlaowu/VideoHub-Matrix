import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
require('ts-node').register({
  project: fileURLToPath(new URL('../apps/backend/tsconfig.json', import.meta.url)),
  compilerOptions: { strictNullChecks: true, incremental: false },
});
const {
  afterLibraryReceipt,
} = require('../libraries/nestjs-libraries/src/matrix/library/index.ts');
const ref = { matrixId: 'org-a', dramaId: 'show-1', receiptId: 'receipt-v2' };
const video = 'old-video',
  cover = 'old-cover';
const keys = { [video]: 'org-a/show-1/v1/episode.mp4', [cover]: 'org-a/show-1/v1/cover.jpg' };

function setup() {
  const receipt = {
    ...ref,
    manifestId: 'v2',
    version: 2,
    current: true,
    state: 'admitted',
    videoKey: 'org-a/show-1/v2/episode.mp4',
    coverKey: 'org-a/show-1/v2/cover.jpg',
    bucket: 'test-library',
  };
  const old = {
    matrixId: ref.matrixId,
    dramaId: ref.dramaId,
    manifestId: 'v1',
    version: 1,
    supersededBy: 'v2',
    reason: 'supplement',
    receiptId: null,
  };
  const rows = {};
  for (const [id, key] of Object.entries(keys)) {
    rows[id] = {
      old,
      receipt,
      verified: true,
      sealed: true,
      references: 0,
      pending: 0,
      retained: false,
      intent: null,
      object: {
        id,
        key,
        kind: id === video ? 'video' : 'cover',
        ownerManifestId: 'v1',
        bucket: receipt.bucket,
        bytes: 128,
        sha256: 'a'.repeat(64),
        etag: '"' + 'b'.repeat(32) + '"',
      },
    };
  }
  const files = new Set(Object.values(keys));
  const reads = [],
    deletes = [];
  const ledger = {
    async candidates() {
      return Object.keys(rows);
    },
    async locked(event, id, decide) {
      const row = rows[id];
      let saved;
      const result = decide(structuredClone(row ?? null), (intent) => {
        saved = structuredClone(intent);
      });
      assert.ok(!(result instanceof Promise));
      if (saved) row.intent = saved;
      return result;
    },
  };
  const bucket = {
    name: receipt.bucket,
    async inspect(file) {
      reads.push(file.id);
      return files.has(file.key) ? 'same' : 'missing';
    },
    async remove(file) {
      assert.equal(rows[file.id].intent.state, 'deleting');
      deletes.push(file.key);
      files.delete(file.key);
    },
  };
  return {
    rows,
    receipt,
    old,
    files,
    reads,
    deletes,
    ledger,
    bucket,
    run: () => afterLibraryReceipt(ref, ledger, bucket),
  };
}

test('同剧新版回执到达，逐项清理已废弃的旧成片和封面，重复投递没有额外删除', async () => {
  const f = setup();
  await f.run();
  await f.run();
  assert.deepEqual(f.deletes, Object.values(keys));
  for (const row of Object.values(f.rows)) assert.equal(row.intent.state, 'removed');
});

test('当前版本直接复用封面时，即使引用计数延迟也必须保留封面', async () => {
  const f = setup();
  f.receipt.coverKey = keys[cover];
  await f.run();
  assert.deepEqual(f.deletes, [keys[video]]);
  assert.ok(f.files.has(keys[cover]));
});

test('无正式替代回执、错剧错矩阵、已入库或其他原因失效，均不触碰桶', async () => {
  for (const change of [
    (f) => {
      for (const row of Object.values(f.rows)) row.receipt = null;
    },
    ...[
      { state: 'pending' },
      { current: false },
      { receiptId: 'other' },
      { matrixId: 'other' },
      { dramaId: 'other' },
      { version: 1 },
      { manifestId: 'v1' },
      { videoKey: '' },
      { coverKey: '' },
      { bucket: 'other' },
    ].map((v) => (f) => Object.assign(f.receipt, v)),
    ...[
      { matrixId: 'other' },
      { dramaId: 'other' },
      { receiptId: 'admitted-v1' },
      { receiptId: undefined },
      { supersededBy: 'unrelated' },
      { reason: 'other' },
      { version: 9 },
    ].map((v) => (f) => Object.assign(f.old, v)),
  ]) {
    const f = setup();
    change(f);
    await f.run();
    assert.deepEqual(f.reads, []);
    assert.deepEqual(f.deletes, []);
  }
});

test('未决、共享、保留、身份异常只拦本对象，不影响另一独占文件', async () => {
  for (const patch of [
    { references: 1 },
    { references: undefined },
    { references: -1 },
    { pending: 1 },
    { pending: null },
    { retained: true },
    { retained: undefined },
    { verified: false },
    { sealed: false },
  ]) {
    const f = setup();
    Object.assign(f.rows[video], patch);
    await f.run();
    assert.deepEqual(f.deletes, [keys[cover]]);
  }
  for (const patch of [
    { id: video },
    { key: '' },
    { key: 'dir/../image' },
    { bucket: 'other' },
    { kind: 'source' },
    { ownerManifestId: 'other' },
    { sha256: 'bad' },
    { etag: '' },
    { bytes: 0 },
  ]) {
    const f = setup();
    Object.assign(f.rows[cover].object, patch);
    await f.run();
    assert.deepEqual(f.deletes, [keys[video]]);
  }
});

test('对象被替换、查不到或无法核实都不删，缺少原意图不能补记已完成', async () => {
  for (const state of ['changed', 'missing', 'unknown']) {
    const f = setup();
    f.bucket.inspect = async () => state;
    await f.run();
    assert.deepEqual(f.deletes, []);
    for (const row of Object.values(f.rows)) assert.equal(row.intent, null);
  }
});

test('HEAD 与意图落库之间的竞争重新核对，保护后到的引用、回执和版本', async () => {
  for (const mutate of [
    (r) => {
      r.references++;
    },
    (r) => {
      r.pending++;
    },
    (r) => {
      r.old.receiptId = 'late';
    },
    (r) => {
      r.object.key += '-new';
    },
    (r) => {
      r.object.sha256 = 'c'.repeat(64);
    },
    (r) => {
      r.receipt.current = false;
    },
  ]) {
    const f = setup();
    f.ledger.candidates = async () => [video];
    f.bucket.inspect = async () => {
      mutate(f.rows[video]);
      return 'same';
    };
    await f.run();
    assert.deepEqual(f.deletes, []);
  }
});

test('并发处理、重复对象与迟到回执不会二次删除', async () => {
  const f = setup();
  f.ledger.candidates = async () => [video, video, cover];
  await Promise.all([f.run(), f.run(), f.run()]);
  assert.deepEqual(f.deletes.sort(), Object.values(keys).sort());
});

test('删除响应丢失后先查原对象，确认缺失才补记完成，仍存在或未知绝不盲发', async () => {
  for (const gone of [true, false]) {
    const f = setup();
    f.ledger.candidates = async () => [video];
    f.bucket.remove = async (file) => {
      f.deletes.push(file.id);
      if (gone) f.files.delete(file.key);
      throw Error('lost');
    };
    await f.run();
    await f.run();
    assert.deepEqual(f.deletes, [video]);
    assert.equal(f.rows[video].intent.state, gone ? 'removed' : 'deleting');
  }
});

test('意图提交失败不发送，删除后落库失败重启只补证据', async () => {
  for (const phase of ['deleting', 'removed']) {
    const f = setup();
    f.ledger.candidates = async () => [video];
    const orig = f.ledger.locked;
    f.ledger.locked = (ref, id, fn) =>
      orig(ref, id, (row, write) =>
        fn(row, (intent) => {
          if (intent.state === phase) throw Error('fault');
          write(intent);
        }),
      );
    await assert.rejects(f.run(), /fault/);
    assert.equal(f.deletes.length, phase === 'removed' ? 1 : 0);
    f.ledger.locked = orig;
    await f.run();
    assert.equal(f.deletes.length, 1);
    assert.equal(f.rows[video].intent.state, 'removed');
  }
});

test('R2 适配器只用完整键核实同一对象，确认消失才完成，桶中未模拟上传', async (t) => {
  const {
    afterR2LibraryReceipt,
  } = require('../libraries/nestjs-libraries/src/matrix/library/index.ts');
  const { S3Client } = require('@aws-sdk/client-s3');
  const { createServer } = require('node:http');
  const { once } = require('node:events');
  const f = setup();
  f.ledger.candidates = async () => [video];
  const target = f.rows[video].object;
  const requests = [];
  let exists = true;
  const api = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, match: req.headers['if-match'] });
    if (req.method === 'HEAD' && exists)
      res.writeHead(200, {
        'Content-Length': String(target.bytes),
        ETag: target.etag,
        'x-amz-meta-sha256': target.sha256,
        'x-amz-meta-matrix-object-id': target.id,
      });
    else if (req.method === 'HEAD') res.writeHead(404);
    else if (req.method === 'DELETE' && req.headers['if-match'] === target.etag) {
      exists = false;
      res.writeHead(204);
    } else res.writeHead(405);
    res.end();
  });
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  t.after(() => api.close());
  const client = new S3Client({
    forcePathStyle: true,
    region: 'auto',
    endpoint: 'http://127.0.0.1:' + api.address().port,
    maxAttempts: 1,
    credentials: { accessKeyId: 'local-fixture', secretAccessKey: 'local-fixture' },
  });
  t.after(() => client.destroy());
  await afterR2LibraryReceipt(ref, f.ledger, f.bucket.name, client);
  await afterR2LibraryReceipt(ref, f.ledger, f.bucket.name, client);
  assert.equal(f.rows[video].intent?.state, 'removed');
  assert.equal(requests.filter((r) => r.method === 'DELETE').length, 1);
  assert.equal(requests.at(-1).method, 'HEAD');
  assert.equal(requests[0].method, 'HEAD');
  for (const item of requests) {
    assert.equal(item.url.split('?')[0], '/test-library/' + target.key);
    assert.ok(['HEAD', 'DELETE'].includes(item.method));
  }
});

test('R2 HEAD 权限、校验、版本、长度或条件更新异常不改文件，SDK 重发必须关闭', async () => {
  const {
    afterR2LibraryReceipt,
  } = require('../libraries/nestjs-libraries/src/matrix/library/index.ts');
  const { HeadObjectCommand } = require('@aws-sdk/client-s3');
  for (const bad of [
    { ContentLength: 3 },
    { ETag: '"other"' },
    { Metadata: { sha256: 'c'.repeat(64), 'matrix-object-id': video } },
    { Metadata: { sha256: 'a'.repeat(64), 'matrix-object-id': cover } },
    { Metadata: {} },
    null,
  ]) {
    const f = setup();
    f.ledger.candidates = async () => [video];
    const deletes = [];
    const client = {
      config: { maxAttempts: async () => 1 },
      async send(cmd) {
        if (!(cmd instanceof HeadObjectCommand)) {
          deletes.push(cmd);
          return {};
        }
        if (!bad) throw Object.assign(Error('forbidden'), { $metadata: { httpStatusCode: 403 } });
        return {
          $metadata: { httpStatusCode: 200 },
          ContentLength: 128,
          ETag: f.rows[video].object.etag,
          Metadata: { sha256: 'a'.repeat(64), 'matrix-object-id': video },
          ...bad,
        };
      },
    };
    const [result] = await afterR2LibraryReceipt(ref, f.ledger, f.bucket.name, client);
    assert.equal(result.reason, bad ? 'changed' : 'unknown');
    assert.deepEqual(deletes, []);
    assert.equal(f.rows[video].intent, null);
  }
  const f = setup();
  await assert.rejects(
    afterR2LibraryReceipt(ref, f.ledger, f.bucket.name, { config: { maxAttempts: async () => 3 } }),
    /single_attempt/,
  );
});

test('同一桶键意外对应两个内部对象，拒绝清理整组别名', async () => {
  const f = setup();
  f.rows[video].object.key = keys[cover];
  f.rows[cover].retained = true;
  const report = await f.run();
  assert.deepEqual(f.deletes, []);
  assert.ok(report.every((item) => item.reason === 'ambiguous_key'));
});

test('每个文件都能查到保留原因，原单读取方若复用引用也不会掩盖变化', async () => {
  const f = setup();
  f.rows[cover].references = 1;
  f.ledger.locked = async (event, id, fn) =>
    fn(f.rows[id], (intent) => {
      f.rows[id].intent = intent;
    });
  f.bucket.inspect = async (file) => {
    f.rows[file.id].object.sha256 = 'c'.repeat(64);
    return 'same';
  };
  const result = await f.run();
  assert.deepEqual(f.deletes, []);
  assert.equal(result.find((item) => item.id === cover).reason, 'referenced');
  assert.equal(result.find((item) => item.id === video).reason, 'changed');
});

test('登记后到删除前的保护条件变化立即停止，未知意图不重放', async () => {
  const f = setup();
  f.ledger.candidates = async () => [video];
  const original = f.ledger.locked;
  f.ledger.locked = async (...args) => {
    const result = await original(...args);
    if (f.rows[video].intent) f.rows[video].pending = 1;
    return result;
  };
  await f.run();
  assert.equal(f.deletes.length, 0);
  f.rows[video].pending = 0;
  await f.run();
  assert.equal(f.deletes.length, 0);
});

test('确认时缺少原意图、意图不匹配或其他桶返回缺失，不得改写清理记录', async () => {
  const f = setup();
  f.ledger.candidates = async () => [video];
  f.bucket.remove = async () => {
    throw Error('interrupted');
  };
  await f.run();
  const pending = f.rows[video].intent;
  pending.receipt.receiptId = 'another';
  f.files.clear();
  await f.run();
  assert.deepEqual(f.rows[video].intent, pending);
});

test('意图提交后对象被替换，禁止发送 DELETE', async () => {
  const f = setup();
  f.ledger.candidates = async () => [video];
  f.bucket.inspect = async () => (f.rows[video].intent ? 'changed' : 'same');
  const [result] = await f.run();
  assert.equal(result.reason, 'changed');
  assert.deepEqual(f.deletes, []);
});

test('迟到的旧单回执不能触发删除，复用和未入库都有可追溯原因', async () => {
  const f = setup();
  f.receipt.coverKey = keys[cover];
  const [movie, image] = await f.run();
  assert.equal(movie.reason, 'confirmed_missing');
  assert.equal(image.reason, 'reused');
  const stale = setup();
  stale.old.receiptId = 'old-receipt';
  for (const result of await stale.run()) assert.equal(result.reason, 'already_admitted');
  assert.equal(stale.deletes.length, 0);
  const wait = setup();
  wait.receipt.state = 'pending';
  for (const result of await wait.run()) assert.equal(result.reason, 'awaiting_receipt');
  assert.deepEqual(wait.reads, []);
});

test('意图提交成功后客户端中断，重新调用只核对，不能推断第一次未发送', async () => {
  const f = setup();
  f.ledger.candidates = async () => [cover];
  const locked = f.ledger.locked;
  f.ledger.locked = async (...args) => {
    const value = await locked(...args);
    if (f.rows[cover].intent) throw Error('commit reply lost');
    return value;
  };
  await assert.rejects(f.run(), /commit reply lost/);
  f.ledger.locked = locked;
  assert.equal((await f.run())[0].reason, 'verifying_delete');
  assert.deepEqual(f.deletes, []);
});
