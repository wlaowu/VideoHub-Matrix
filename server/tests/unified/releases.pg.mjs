import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { releaseFixture } from './release-support.mjs';
import { openAccountHttp } from './account-support.mjs';
import { ServiceWork } from '../../src/http/drain.ts';
import { trackDesktop } from '../../src/modules/releases/index.ts';

const path = '/desktop-releases';
const latest = '/api/desktop/v1/updates/latest';
async function setup(t, work) {
  const { releases, artifact } = await releaseFixture(t);
  const backupFile = join(releases.directory, 'backup');
  const f = await openAccountHttp(t, { work, releases, monitoring: { backupFile } });
  const admin = await f.asAdmin();
  const login = await f.request('/admin-api/auth/login', {
    password: 'account admin fixture password',
  });
  const headers = {
    cookie: login.headers.getSetCookie()[0].split(';')[0],
    'x-csrf-token': (await login.json()).csrf,
    origin: f.origin,
  };
  const send = ({ bytes, metadata }, overrides = {}) =>
    fetch(f.origin + '/admin-api' + path + '/upload', {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/octet-stream',
        'x-release-metadata': Buffer.from(JSON.stringify(metadata)).toString('base64'),
        ...overrides,
      },
      body: bytes,
    });
  const list = async () => (await admin(path)).json();
  return { ...f, releases, artifact, send, list, admin, backupFile };
}

test('installer upload rejects tampering, untrusted keys, mislabelled versions and stale publication', async (t) => {
  const { admin, send, list, artifact, request, releases } = await setup(t);
  assert.equal((await request(latest)).status, 204);
  assert.equal((await request(latest + '?domain=x')).status, 400);
  assert.equal((await request('/admin-api' + path)).status, 401);
  assert.equal((await admin(path, {})).status, 405);
  const a = artifact('2.1.0');
  for (const [headers, status] of [
    [{ origin: 'https://example.test' }, 403],
    [{ cookie: '' }, 401],
    [{ 'x-csrf-token': '' }, 403],
    [{ 'content-type': 'application/json' }, 415],
  ])
    assert.equal((await send(a, headers)).status, status);
  for (const fields of [
    { version: '2.1.1' },
    { product: 'other' },
    { identifier: 'qa' },
    { sha256: 'a'.repeat(64) },
    { signature: '' },
    { schema_min: 4 },
    { schema_max: 98 },
    { schema_max: 100 },
    { size: 200 },
  ])
    assert.equal((await send({ ...a, metadata: { ...a.metadata, ...fields } })).status, 400);
  assert.equal((await send((await releaseFixture(t)).artifact('2.1.0'))).status, 400);
  assert.deepEqual(await readdir(releases.directory), []);
  assert.equal((await send(a)).status, 200);
  assert.equal((await send(a)).status, 200);
  assert.equal((await send(artifact('2.1.0'))).status, 409);
  const {
    items: [draft],
  } = await list();
  const file = join(releases.directory, draft.sha256 + '.exe');
  const publish = () =>
    admin(path + '/' + draft.id + '/publish', {
      notes: '稳定性改进',
      mandatory: true,
      revision: 0,
    });
  await writeFile(file, Buffer.alloc(a.bytes.length));
  assert.equal((await publish()).status, 400);
  assert.equal((await request(latest)).status, 204);
  await writeFile(file, a.bytes);
  assert.deepEqual(
    (await Promise.all([publish(), publish()])).map((r) => r.status).sort(),
    [200, 409],
  );
  const response = await request(latest);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const manifest = await response.json();
  assert.equal(manifest.minimum_version, '2.1.0');
  const win = manifest.platforms['windows-x86_64'];
  assert.equal(win.signature, a.metadata.signature);
  await writeFile(file, Buffer.alloc(a.bytes.length));
  assert.equal((await request(latest)).status, 503);
  assert.equal((await fetch(win.url)).status, 503);
  assert.equal((await fetch(win.url + '.blocks')).status, 503);
  await writeFile(file, a.bytes);
  assert.equal((await request(latest)).status, 200);
  const blocks = await fetch(win.url + '.blocks', { headers: { 'X-VideoHub-Accel': '1' } });
  assert.equal(blocks.status, 200);
  assert.equal(blocks.headers.get('x-accel-redirect'), null);
  const index = Buffer.from(await blocks.arrayBuffer());
  assert.equal(index.length, 72);
  assert.equal(index.subarray(0, 4).toString(), 'VHB1');
  assert.equal(index.subarray(4, 36).toString('hex'), draft.sha256);
  assert.equal(index.readUInt32LE(36), a.bytes.length);
  assert.equal(index.subarray(40).toString('hex'), draft.sha256);
  assert.equal((await fetch(win.url + '.blocks?x')).status, 404);
  assert.equal(win.url.endsWith('/downloads/desktop/2.1.0/' + draft.sha256 + '.exe'), true);
  assert.equal(
    (await fetch(win.url, { method: 'HEAD' })).headers.get('content-length'),
    String(a.bytes.length),
  );
  assert.deepEqual(Buffer.from(await (await fetch(win.url)).arrayBuffer()), a.bytes);
  const chunk = await fetch(win.url, { headers: { range: 'bytes=7-' } });
  assert.equal(chunk.status, 206);
  assert.equal(chunk.headers.get('content-range'), 'bytes 7-201/202');
  assert.deepEqual(Buffer.from(await chunk.arrayBuffer()), a.bytes.subarray(7));
  assert.equal((await fetch(win.url, { headers: { range: 'bytes=202-' } })).status, 416);
  assert.equal((await fetch(win.url + '?bypass')).status, 404);
  assert.equal(
    (await fetch(win.url, { headers: { 'X-VideoHub-Accel': '1' } })).headers.get(
      'x-accel-redirect',
    ),
    '/_videohub_installer/' + draft.sha256 + '.exe',
  );
  assert.equal((await admin(path + '/' + draft.id + '/withdraw', { revision: 0 })).status, 409);
  assert.equal((await admin(path + '/' + draft.id + '/withdraw', { revision: 1 })).status, 200);
  assert.equal((await fetch(win.url)).status, 404);
  assert.equal((await fetch(win.url + '.blocks')).status, 404);
  assert.equal((await request(latest)).status, 204);
  assert.equal((await publish()).status, 409);
  assert.equal((await list()).items[0].state, 'withdrawn');
});

test('release compatibility covers every shipped workspace even after withdrawal', async (t) => {
  const { admin, send, list, artifact } = await setup(t);
  assert.equal((await send(artifact('2.0.1', 23))).status, 400);
  const publish = async (version, schema, revision) => {
    assert.equal((await send(artifact(version, schema))).status, 200);
    const { id } = (await list()).items.find((r) => r.version === version);
    return admin(path + '/' + id + '/publish', { notes: '测试', mandatory: true, revision });
  };
  assert.equal((await publish('2.1.0', 24, 0)).status, 200);
  assert.equal((await publish('2.2.0', 25, 1)).status, 200);
  const current = (await list()).items.find((r) => r.state === 'current');
  assert.equal((await admin(path + '/' + current.id + '/withdraw', { revision: 2 })).status, 200);
  const denied = await publish('2.3.0', 24, 3);
  assert.equal(denied.status, 409);
  assert.equal((await denied.json()).code, 'WORKSPACE_INCOMPATIBLE');
  assert.equal((await list()).current, '2.1.0');
  assert.equal((await publish('2.4.0', 25, 3)).status, 200);
});

test('readiness, operations, version counters and audit never reveal inputs', async (t) => {
  const work = new ServiceWork();
  const { admin, request, pool, db, backupFile } = await setup(t, work);
  assert.equal((await request('/ready')).status, 200);
  assert.equal((await request('/admin-api/operations')).status, 401);
  const now = new Date().toISOString();
  await writeFile(backupFile, now);
  const view = await (await admin('/operations')).json();
  assert.equal(view.schema, '0015_source_policy');
  assert.deepEqual(view.backup, { at: now, state: 'recent' });
  assert.equal(view.power, false);
  assert.equal(view.updates, true);
  assert.equal(view.licenses, 0);
  await writeFile(backupFile, 'not a timestamp');
  assert.equal((await (await admin('/operations')).json()).backup.state, 'unknown');
  const {
    rows: [{ id }],
  } = await pool.query("insert into members(email) values('report@example.test') returning id");
  await trackDesktop(db, id, '2.0.0');
  await trackDesktop(db, id, '2.0.1');
  await trackDesktop(db, id, 'bad key');
  assert.deepEqual(await (await admin(path + '/statistics')).json(), {
    items: [{ version: '2.0.1', count: 1 }],
  });
  assert.equal((await request('/admin-api/auth/login', { password: 'DO_NOT_LOG_ME' })).status, 401);
  // Audit writes are tracked asynchronously after the HTTP response finishes.
  await work.drain([], () => {});
  const { events } = await (await admin('/security')).json();
  assert.ok(events.some((e) => e.action === 'login' && e.result === 'failure'));
  assert.doesNotMatch(JSON.stringify(events), /DO_NOT_LOG|password|cookie|csrf|example.test/i);
});

test('readiness fails closed on a missing security column while health stays available', async (t) => {
  const { pool, request } = await openAccountHttp(t);
  await pool.query('alter table super_admin drop column recovery_hashes');
  const response = await request('/ready');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: 'SERVICE_UNAVAILABLE' });
  assert.equal((await request('/health')).status, 200);
});

test('delete-draft requires admin authorization and removes only the confirmed draft, never a replacement', async (t) => {
  const { admin, send, list, artifact, request, releases, pool } = await setup(t);
  const a = artifact('2.0.0');
  const b = artifact('2.0.1');
  for (const file of [a, b]) assert.equal((await send(file)).status, 200);
  const before = await list();
  const draft = before.items.find((item) => item.version === '2.0.0');
  const url = path + '/' + draft.id + '/delete-draft';
  const body = { revision: 0 };
  for (const [headers, status] of [
    [{ cookie: '' }, 401],
    [{ 'x-csrf-token': '' }, 403],
    [{ origin: 'https://elsewhere.test' }, 403],
  ])
    assert.equal((await admin(url, body, headers)).status, status);
  assert.equal((await admin(url, { revision: 1 })).status, 409);
  assert.deepEqual(await list(), before);
  assert.equal((await admin(url, body)).status, 200);
  assert.deepEqual(await list(), {
    ...before,
    items: before.items.filter((row) => row.id !== draft.id),
  });
  assert.deepEqual(await readdir(releases.directory), [b.metadata.sha256 + '.exe']);
  assert.equal((await request(latest)).status, 204);
  assert.equal((await send(artifact('2.0.0'))).status, 200);
  const replacement = await list();
  assert.equal((await admin(url, body)).status, 409);
  assert.deepEqual(await list(), replacement);
  assert.equal(
    (
      await pool.query(
        "select 1 from admin_events where action='desktop-releases/delete-draft/2.0.0' and result='success'",
      )
    ).rowCount,
    1,
  );
});

test('delete-draft cannot remove current, historical or withdrawn versions', async (t) => {
  const { admin, send, list, artifact, request, releases } = await setup(t);
  for (const [revision, version] of ['2.0.0', '2.0.1'].entries()) {
    assert.equal((await send(artifact(version))).status, 200);
    const draft = (await list()).items.find((item) => item.state === 'draft');
    assert.equal(
      (
        await admin(path + '/' + draft.id + '/publish', {
          revision,
          mandatory: true,
          notes: '验证',
        })
      ).status,
      200,
    );
  }
  const before = await list();
  for (const item of before.items)
    assert.equal(
      (await admin(path + '/' + item.id + '/delete-draft', { revision: 2 })).status,
      409,
    );
  assert.deepEqual(await list(), before);
  const current = before.items.find((item) => item.state === 'current');
  assert.equal((await admin(path + '/' + current.id + '/withdraw', { revision: 2 })).status, 200);
  assert.equal(
    (await admin(path + '/' + current.id + '/delete-draft', { revision: 3 })).status,
    409,
  );
  assert.equal((await (await request(latest)).json()).version, '2.0.0');
  assert.equal((await readdir(releases.directory)).length, 2);
});
