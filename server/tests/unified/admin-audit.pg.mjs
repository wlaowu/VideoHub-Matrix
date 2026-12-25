import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { PgDialect } from 'drizzle-orm/pg-core';
import { createApp } from '../../src/app.ts';
import { ServiceWork } from '../../src/http/drain.ts';
import { bootstrapAdmin, login } from '../../src/modules/auth/admin.ts';
import { adminSecurity, readAdminSecurity } from '../../src/modules/auth/security.ts';
import { startAccountCleanup, sweepExpiredAccountState } from '../../src/modules/account/limits.ts';
import { exportAdminCsv } from '../../src/modules/youtube/admin-export.ts';
import { code } from './admin-totp.mjs';
import { testDatabase } from './database.mjs';

const password = 'audit fixture password';
async function fixture(t) {
  const ctx = await testDatabase(t);
  await migrate(ctx.db, { migrationsFolder: 'src/db/migrations' });
  await bootstrapAdmin(ctx.db, password);
  return ctx;
}

test('distributed password failures share a budget, preserve factor audits and give identical errors', async (t) => {
  const { db, pool } = await fixture(t);
  const secret = Buffer.alloc(32, 8);
  const token = await login(db, password);
  const change = (action, second_factor) =>
    adminSecurity(db, secret, token, { action, password, second_factor });
  const { setupKey } = await adminSecurity(db, secret, token, { action: 'setup', password });
  const { recoveryCodes } = await change('enable', code(setupKey));
  const origin = 'https://audit.example.test';
  const work = new ServiceWork();
  const app = createApp({ db, origin, csrfSecret: secret, work });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => new Promise((resolve) => app.close(resolve)));
  let ip = 0;
  async function attempt(password, second_factor) {
    const req = http.request({
      hostname: '127.0.0.1',
      port: app.address().port,
      path: '/admin-api/auth/login',
      method: 'POST',
      headers: {
        host: new URL(origin).host,
        origin,
        'x-real-ip': '192.0.2.' + ++ip,
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
      },
    });
    req.end(JSON.stringify({ password, second_factor }));
    const [response] = await once(req, 'response');
    let body = '';
    for await (const part of response) body += part;
    return { status: response.statusCode, body: JSON.parse(body) };
  }
  const rejected = await attempt('bad', 'invalid');
  assert.equal(rejected.status, 401);
  assert.equal(rejected.body.code, 'LOGIN_REJECTED');
  for (let i = 1; i < 10; i++) assert.deepEqual(await attempt('bad', 'invalid'), rejected);
  const warnings = [];
  t.mock.method(console, 'warn', (value) => warnings.push(JSON.parse(value)));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (let i = 0; i < 3; i++) assert.deepEqual(await attempt('bad', 'invalid'), rejected);
  t.mock.timers.tick(60_000);
  t.mock.timers.reset();
  assert.deepEqual(warnings, [
    { level: 'warn', event: 'LOGIN_AUDIT_SUPPRESSED', action: 'login', suppressed: 3 },
  ]);
  assert.equal((await attempt(password)).body.code, 'SECOND_FACTOR_REQUIRED');
  assert.deepEqual(await attempt(password, 'invalid'), rejected);
  assert.equal((await attempt(password, recoveryCodes[0])).status, 200);
  await work.drain([], () => {});
  const { rows } = await pool.query(
    'select action,result,count(*)::int as n from admin_events group by action,result order by action,result',
  );
  assert.deepEqual(rows, [
    { action: 'login', result: 'failure', n: 10 },
    { action: 'login', result: 'success', n: 1 },
    { action: 'login_2fa', result: 'failure', n: 1 },
  ]);
});

test('recent events fill remaining slots with security actions, including legacy login floods', async (t) => {
  const { db, pool } = await fixture(t);
  await pool.query(`insert into admin_events(action,result,created_at)
    select 'security','success',now()-i*interval '1 minute' from generate_series(1,60) i;
    insert into admin_events(action,result) select 'login','failure' from generate_series(1,80);
    insert into admin_events(action,result,created_at) values ('login_2fa','failure',now()-interval '1 second')`);
  const { events } = await readAdminSecurity(db);
  assert.equal(events.length, 50);
  assert.equal(events.filter((e) => e.action === 'login').length, 10);
  assert.equal(events[10].action, 'login_2fa');
  assert.ok(events.slice(11).every((e) => e.action === 'security'));
  assert.deepEqual(
    events.slice(0, 10).map((e) => e.id),
    (
      await pool.query("select id from admin_events where action='login' order by id desc limit 10")
    ).rows.map((e) => e.id),
  );
});

test('cleanup skips locked rows, bounds each batch and retains current sessions and recent events', async (t) => {
  const ctx = await fixture(t);
  const { pool } = ctx;
  await pool.query(`insert into admin_sessions(digest,admin_id,expires)
    select i::text,1,now()-interval '1 day' from generate_series(1,102) i;
    insert into admin_sessions values('live',1,now()+interval '1 day');
    insert into admin_events(action,result,created_at)
    select 'login','failure',now()-interval '181 days' from generate_series(1,501);
    insert into admin_events(action,result,created_at) values ('security','success',now()-interval '179 days')`);
  const counts = async () =>
    (
      await pool.query(
        'select (select count(*)::int from admin_sessions) sessions,(select count(*)::int from admin_events) events',
      )
    ).rows[0];
  const lock = await pool.connect();
  try {
    await lock.query(
      "begin;select * from admin_sessions where digest='1' for update;select * from admin_events where action='login' limit 1 for update",
    );
    await sweepExpiredAccountState(ctx, false);
    assert.deepEqual(await counts(), { sessions: 3, events: 502 });
    await sweepExpiredAccountState(ctx);
    assert.deepEqual(await counts(), { sessions: 2, events: 2 });
    await sweepExpiredAccountState(ctx);
    assert.deepEqual(await counts(), { sessions: 2, events: 2 });
  } finally {
    await lock.query('rollback');
    lock.release();
  }
  await sweepExpiredAccountState(ctx);
  assert.deepEqual((await pool.query('select digest from admin_sessions')).rows, [
    { digest: 'live' },
  ]);
  assert.deepEqual((await pool.query('select action from admin_events')).rows, [
    { action: 'security' },
  ]);
});

test('session cleanup runs every minute and event retention only every ten minutes', async (t) => {
  const dialect = new PgDialect();
  const statements = [];
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const stop = startAccountCleanup({
    db: { execute: async (query) => statements.push(dialect.sqlToQuery(query).sql) },
  });
  const count = (table) => statements.filter((sql) => sql.includes(table)).length;
  for (let minute = 0; minute <= 10; minute++) {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(count('admin_sessions'), minute + 1);
    assert.equal(count('admin_events'), minute === 10 ? 2 : 1);
    if (minute === 10) await stop();
    now += 60_000;
    t.mock.timers.tick(60_000);
  }
  assert.equal(count('admin_sessions'), 11);
});

test('CSV escapes hidden formula prefixes and counts encoded bytes including quotes and BOM', async (t) => {
  const { db, pool } = await fixture(t);
  const labels = [' =1', '\u200b+1+1', '\ufeff@x', '\n-1+2', ' ＝1', '\ttext', '-12.50', 'a,"b'];
  await pool.query(
    "insert into members(email,label) select i || '@example.test',v from unnest($1::text[]) with ordinality as u(v,i)",
    [labels],
  );
  const run = () => exportAdminCsv(db, new URLSearchParams('kind=members'));
  const { csv } = await run();
  assert.ok(csv.startsWith('\ufeff'));
  for (const label of labels.slice(0, 6)) assert.ok(csv.includes("'" + label));
  assert.ok(csv.includes(',-12.50,'));
  assert.ok(csv.includes(',"a,""b",'));
  await pool.query("update members set label=repeat('中',340000)");
  const room = 8 * 1024 * 1024 - Buffer.byteLength((await run()).csv);
  // One double quote adds four bytes after escaping and enclosing the field.
  await pool.query(
    `update members set label=label || repeat('x',$1) || '"' where email='1@example.test'`,
    [room - 4],
  );
  assert.equal(Buffer.byteLength((await run()).csv), 8 * 1024 * 1024);
  await pool.query("update members set label=label || 'x' where email='1@example.test'");
  await assert.rejects(run(), { status: 413, message: 'CSV_TOO_LARGE' });
});
