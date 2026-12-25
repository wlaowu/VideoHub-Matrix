import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { bootstrapAdmin } from '../../src/modules/auth/admin.ts';
import { createApp } from '../../src/app.ts';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

import { testDatabase } from './database.mjs';
test('empty PG17: singleton admin, authenticated CSRF session, rotation, logout and rate limit', async (t) => {
  const { db, pool } = await testDatabase(t);
  const version = await pool.query('show server_version_num');
  assert.equal(Math.trunc(Number(version.rows[0].server_version_num) / 10000), 17);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const password = 'a fixture password';
  await bootstrapAdmin(db, password);
  await assert.rejects(bootstrapAdmin(db, 'second fixture password'));
  const origin = 'http://127.0.0.1:8230';
  const app = createApp({
    db,
    origin,
    csrfSecret: Buffer.alloc(32, 3),
    resourceVault: Buffer.alloc(32, 5),
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const base = 'http://127.0.0.1:' + app.address().port;
  const send = (url, options = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request(url, options, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            json: () => JSON.parse(Buffer.concat(chunks)),
          }),
        );
      });
      req.once('error', reject);
      req.end(options.body);
    });
  const get = (url, headers = {}) =>
    send(base + url, { headers: { host: new URL(origin).host, ...headers } });
  const post = (path, body, more = {}) =>
    send(base + '/admin-api/auth/' + path, {
      method: 'POST',
      headers: { host: new URL(origin).host, origin, 'content-type': 'application/json', ...more },
      body: JSON.stringify(body),
    });
  assert.equal((await get('/health')).status, 200);
  assert.equal((await get('/unknown/api/status')).status, 404);
  assert.equal((await get('/health', { host: 'elsewhere.test' })).status, 403);
  assert.equal((await get('/admin-api/auth/session')).status, 401);
  assert.equal(
    (await post('login', { password }, { origin: 'https://elsewhere.test' })).status,
    403,
  );
  const login = async (password) => {
    const res = await post('login', { password });
    assert.equal(res.status, 200);
    const cookie = res.headers['set-cookie'][0];
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Path=\/admin-api/);
    return { cookie: cookie.split(';')[0], 'x-csrf-token': (await res.json()).csrf };
  };
  const resourceStatus =
    '/admin-api/resource-library/status?theater=zh&includeContext=1&includeAutomation=2';
  assert.equal((await get(resourceStatus)).status, 401);
  const auth = await login(password);
  const library = await get(resourceStatus, { cookie: auth.cookie });
  assert.equal(library.status, 200);
  assert.match(library.headers['x-resource-library-namespace'], /^28:[a-f0-9]{64}$/);
  assert.equal(
    library.headers['x-resource-library-versions'],
    'catalog=2;settings=3;rules=4;jobs=3',
  );
  const status = library.json();
  assert.equal(status.data.settings.maxChannels, 500);
  assert.equal(status.data.settings.discoverySearchReserve, 20);
  assert.equal(status.data.state, 'disabled');
  assert.ok(status.data.rules.length >= 3);
  const { randomUUID } = await import('node:crypto');
  const command = (data, headers = auth) =>
    send(base + '/admin-api/resource-library/commands', {
      method: 'POST',
      headers: {
        origin,
        host: new URL(origin).host,
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(data),
    });
  const save = {
    requestId: randomUUID(),
    reason: 'fixture setup',
    theater: 'global',
    action: 'credential.save',
    apiKey: 'test-api-key-01234567890123456789',
  };
  assert.equal((await command(save, { cookie: auth.cookie })).status, 403);
  const credential = await command(save);
  assert.equal(credential.status, 200);
  assert.deepEqual((await command(save)).json(), credential.json());
  assert.equal((await command({ ...save, reason: 'different payload' })).status, 409);
  const config = {
    requestId: randomUUID(),
    theater: 'zh',
    action: 'settings.save',
    reason: 'fixture setup',
    expectedRevision: status.data.settingsRevision + 1,
    settings: { ...status.data.settings, enabled: true },
  };
  const race = await Promise.all([
    command(config),
    command({ ...config, requestId: randomUUID() }),
  ]);
  assert.deepEqual(race.map((x) => x.status).sort(), [200, 409]);
  const persisted = (
    await pool.query('select encrypted_credential from resource_library_connection')
  ).rows[0].encrypted_credential;
  assert.ok(!persisted.includes(Buffer.from(save.apiKey)));
  const fresh = (await get(resourceStatus, { cookie: auth.cookie })).json();
  assert.equal(fresh.data.state, 'ready');
  assert.equal(fresh.data.settingsRevision, status.data.settingsRevision + 2);
  const remove = {
    requestId: randomUUID(),
    theater: 'global',
    action: 'credential.delete',
    reason: 'remove fixture',
    expectedRevision: 1,
  };
  assert.equal((await command(remove)).status, 200);
  assert.equal((await get(resourceStatus, { cookie: auth.cookie })).json().data.state, 'disabled');
  assert.equal((await get('/admin-api/auth/session', { cookie: auth.cookie })).status, 200);
  assert.equal((await post('logout', {}, { cookie: auth.cookie })).status, 403);
  assert.equal((await post('logout', {}, auth)).status, 200);
  assert.equal((await get('/admin-api/auth/session', { cookie: auth.cookie })).status, 401);
  const previous = await login(password);
  const rotated = 'changed fixture password';
  const change = (currentPassword, headers) =>
    post('password', { currentPassword, newPassword: rotated }, headers);
  assert.equal((await change(password, { cookie: previous.cookie })).status, 403);
  assert.equal((await change('incorrect current', previous)).status, 401);
  assert.equal((await change(password, previous)).status, 200);
  assert.equal((await get('/admin-api/auth/session', { cookie: previous.cookie })).status, 401);
  const another = await login(rotated);
  await bootstrapAdmin(db, 'new fixture password', { reset: true });
  assert.equal((await get('/admin-api/auth/session', { cookie: another.cookie })).status, 401);
  await login('new fixture password');
  for (let i = 0; i < 12; i++) await post('login', { password: 'incorrect' });
  assert.equal((await post('login', { password: 'incorrect' })).status, 429);
});
