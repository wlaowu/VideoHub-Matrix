import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { bootstrapAdmin } from '../../src/modules/auth/admin.ts';
import { createApp } from '../../src/app.ts';

test('authenticated admin issues cards and archives unprovisioned members locally', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const password = 'fixture admin password';
  await bootstrapAdmin(db, password);
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const origin = 'http://127.0.0.1:' + listener.address().port;
  t.after(() => new Promise((resolve) => listener.close(resolve)));
  const app = createApp({
    db,
    origin,
    csrfSecret: randomBytes(32),
  });
  listener.on('request', (req, res) => app.emit('request', req, res));
  const request = (route, body, headers = {}) =>
    fetch(origin + '/admin-api' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  assert.equal((await request('/members')).status, 401);
  const login = await request('/auth/login', { password });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const headers = { cookie, 'x-csrf-token': (await login.json()).csrf };
  assert.equal((await request('/cards', { days: 2 }, { cookie })).status, 403);
  assert.equal(
    (await request('/cards', { days: 2 }, { ...headers, origin: 'https://other.test' })).status,
    403,
  );
  const api = async (route, body) => {
    const response = await request(route, body, headers);
    assert.equal(response.status, 200, route);
    return response.json();
  };
  const card = await api('/cards', { days: 7 });
  const email = randomUUID() + '@example.test';
  const member = await api('/members', { card_id: card.id, email });
  const path = '/members/' + member.id;
  const details = await api(path);
  assert.equal(details.review, 'approved');
  assert.equal(details.card.device_bound, false);
  const disabled = await api('/cards/' + card.id, { revision: 1, enabled: false, days: 14 });
  assert.equal(disabled.state, 'disabled');
  assert.deepEqual(
    await api(path + '/delete', {
      profile_revision: details.profile_revision,
      revision: disabled.revision,
    }),
    { completed: true, closed: true, outcome: 'never_provisioned' },
  );
  assert.equal((await api(path)).archived, true);
  assert.equal((await api('/members/archives?q=' + email)).items[0].id, member.id);
  assert.equal((await api('/cards?q=' + card.id)).items.length, 0);
  assert.equal((await api('/members?q=' + email)).items.length, 0);

  const pendingEmail = randomUUID() + '@example.test';
  const {
    rows: [pending],
  } = await pool.query('insert into members(email) values($1) returning id', [pendingEmail]);
  const reviewPath = '/members/' + pending.id + '/review';
  assert.equal((await request(reviewPath, { state: 'approved' }, { cookie })).status, 403);
  assert.equal((await api('/members?review=pending')).items[0].card, null);
  assert.equal((await api(reviewPath, { state: 'approved' })).review, 'approved');
  const approved = await api('/members/' + pending.id);
  assert.equal(approved.review, 'approved');
  assert.equal(approved.card, null);
  assert.equal((await api('/members?review=pending')).items.length, 0);
  assert.deepEqual(
    await api('/members/' + pending.id + '/delete', {
      profile_revision: approved.profile_revision,
    }),
    { completed: true, closed: true, outcome: 'never_provisioned' },
  );
  assert.equal((await api('/members/' + pending.id)).archived, true);
});
