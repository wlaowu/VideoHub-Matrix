import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { wire } from './matrix-collection.fixture.mjs';
export async function boundary({ db, base, restart }, a, g, api) {
  const meg = 1048576;
  const path = '/api/account/v1/collection/receipts';
  const body = {
    version: 1,
    requestId: g.requestId,
    orderId: g.orderId,
    executionId: g.executionId,
    receiptId: 'multibyte',
    outcome: 'PAGE',
    ...wire.catalog.first.page,
  };
  const work = (body.items[0] = { ...body.items[0], title: '' });
  const fill = meg - Buffer.byteLength(JSON.stringify(body));
  work.title = '中'.repeat(Math.floor(fill / 3)) + 'a'.repeat(fill % 3);
  const content = JSON.stringify(body);
  assert.equal(Buffer.byteLength(content), meg);
  const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + a.accessToken };
  const post = (url, payload) =>
    fetch(url, { method: 'POST', headers, body: payload, signal: AbortSignal.timeout(7000) });
  const portServer = createServer().listen(0, '127.0.0.1');
  await once(portServer, 'listening');
  const { port } = portServer.address();
  await new Promise((done) => portServer.close(done));
  const dir = mkdtempSync(join(tmpdir(), 'matrix-proxy-'));
  const template = readFileSync(new URL('../var/docker/nginx.conf', import.meta.url), 'utf8');
  const limit = template.match(/client_max_body_size\s+(\d+[mMgG]);/)[1];
  const proxy = 'http://127.0.0.1:' + port + path;
  writeFileSync(
    join(dir, 'nginx.conf'),
    `pid test.pid; error_log stderr; events{} http{access_log off; client_body_temp_path body;proxy_temp_path upstream;client_max_body_size ${limit};server{ listen 127.0.0.1:${port};location / { proxy_pass ${base}; }}}`,
  );
  const child = spawn('nginx', ['-p', dir + '/', '-c', 'nginx.conf', '-g', 'daemon off;'], {
    stdio: 'ignore',
  });
  try {
    await once(child, 'spawn');
    for (let i = 0; i < 50; i++) {
      try {
        await fetch(proxy);
        break;
      } catch {
        await wait(50);
      }
    }
    const stored = () =>
      db.matrixSourceAttempt.findUniqueOrThrow({ where: { executionId: g.executionId } });
    const before = await stored();
    for (const url of [proxy, base + path]) {
      const overflow = await post(url, content + ' ');
      assert.equal(overflow.status, 413);
      assert.deepEqual(await stored(), before);
      assert.equal((await api.lookup(g)).decision, 'WAIT');
      await api.call('receipts/multibyte', undefined, 404);
    }
    assert.equal((await post(base + '/api/account/v1/collection/authorize', content)).status, 413);
    const ok = await post(proxy, content);
    console.log('nginx', limit, 'exact bytes', meg, ok.status);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).estimatedUsdMicros, null);
    await restart();
    assert.equal((await api.lookup(g)).items[0].title, work.title);
    assert.equal((await post(base + path, content)).status, 200);
    assert.equal((await post(proxy, content + ' ')).status, 413);
    assert.equal(await db.matrixSourceReceipt.count({ where: { executionId: g.executionId } }), 1);
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: g.orderId } }), 1);
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    rmSync(dir, { recursive: true, force: true });
  }
}
