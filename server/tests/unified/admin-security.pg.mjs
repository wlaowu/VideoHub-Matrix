import assert from 'node:assert/strict';
import { code } from './admin-totp.mjs';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { admin } from '../../src/db/schema/admin.ts';
import { adminEvents } from '../../src/db/schema/operations.ts';
import { bootstrapAdmin, changePassword, login, session } from '../../src/modules/auth/admin.ts';
import { adminSecurity, readAdminSecurity } from '../../src/modules/auth/security.ts';
import { base32, matchStep } from '../../src/modules/auth/totp.ts';

const password = 'security fixture password';
const secret = randomBytes(32);

test('RFC 6238 SHA-1 vectors, window and monotonic step', () => {
  const seed = Buffer.from('12345678901234567890');
  assert.equal(base32(seed), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(matchStep(seed, '287082', null, 59000), 1);
  assert.equal(matchStep(seed, '287082', 1, 59000), null);
  assert.equal(matchStep(seed, '287082', null, 90000), null);
  assert.equal(matchStep(seed, '081804', null, 1111111109000), 37037036);
});

async function fixture(t) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  await bootstrapAdmin(db, password);
  const token = await login(db, password);
  const send = (action, second_factor) =>
    adminSecurity(db, secret, token, { action, password, ...(second_factor && { second_factor }) });
  const { setupKey } = await send('setup');
  return { db, pool, token, send, setupKey };
}

test('enrollment binds session, requires password and fresh code, revokes peers and never rereads secrets', async (t) => {
  const { db, token, send, setupKey } = await fixture(t);
  const peer = await login(db, password);
  assert.equal((await readAdminSecurity(db)).enabled, false);
  await assert.rejects(
    adminSecurity(db, secret, peer, { action: 'enable', password, second_factor: code(setupKey) }),
    /SETUP_EXPIRED/,
  );
  await assert.rejects(
    adminSecurity(db, secret, token, { action: 'setup', password: 'incorrect' }),
    /SECURITY_REJECTED/,
  );
  await assert.rejects(send('enable', 'invalid'), /SECURITY_REJECTED/);
  await db.update(admin).set({ totpPendingUntil: new Date(0) });
  await assert.rejects(send('enable', code(setupKey)), /SETUP_EXPIRED/);
  const { setupKey: key } = await send('setup');
  const first = code(key);
  const { recoveryCodes } = await send('enable', first);
  assert.equal(new Set(recoveryCodes).size, 8);
  assert.equal(await session(db, peer), false);
  assert.equal(await session(db, token), true);
  await assert.rejects(send('setup'), /SECURITY_CHANGED/);
  assert.equal(await login(db, 'bad password'), null);
  await assert.rejects(login(db, password), { status: 401, message: 'SECOND_FACTOR_REQUIRED' });
  assert.equal(await login(db, password, first, secret), null);
  const [stored] = await db.select().from(admin);
  assert.equal(stored.totpPending, null);
  assert.equal(stored.totpSecret.length, 68);
  assert.ok(stored.recoveryHashes.every((h) => /^[a-f0-9]{64}$/.test(h)));
  await db.insert(adminEvents).values(
    Array.from({ length: 51 }, (_, i) => ({
      action: 'login',
      result: 'success',
      createdAt: new Date(i * 1000),
    })),
  );
  const view = await readAdminSecurity(db);
  assert.deepEqual(Object.keys(view).sort(), ['enabled', 'events', 'remaining']);
  assert.equal(view.events.length, 50);
  assert.equal(view.events[0].createdAt.getTime(), 50000);
  assert.equal(view.remaining, 8);
  assert.equal(view.enabled, true);
  assert.ok(view.events.every((e) => e.action === 'login' && e.result === 'success'));
  for (const value of [key, password, token, ...recoveryCodes])
    assert.ok(!JSON.stringify(view).includes(value));
});

test('concurrent use of TOTP and recovery codes succeeds once, reissue and password changes preserve protection', async (t) => {
  const { db, send, setupKey, token } = await fixture(t);
  const { recoveryCodes } = await send('enable', code(setupKey));
  const step = Math.floor(Date.now() / 30000) + 1;
  for (const value of [code(setupKey, step), recoveryCodes[0]]) {
    const attempts = await Promise.all([
      login(db, password, value, secret),
      login(db, password, value, secret),
    ]);
    assert.equal(attempts.filter(Boolean).length, 1);
  }
  assert.equal((await readAdminSecurity(db)).remaining, 7);
  const { recoveryCodes: fresh } = await send('regenerate', recoveryCodes[1]);
  assert.equal(await login(db, password, recoveryCodes[2], secret), null);
  const next = 'new fixture password';
  await assert.rejects(changePassword(db, token, password, next), /SECOND_FACTOR_REQUIRED/);
  assert.equal(await changePassword(db, token, password, next, fresh[0], secret), true);
  assert.equal(await session(db, token), false);
  await assert.rejects(login(db, next), /SECOND_FACTOR_REQUIRED/);
  assert.equal(await login(db, next, fresh[0], secret), null);
  const renewed = await login(db, next, fresh[1], secret);
  await assert.rejects(
    adminSecurity(db, secret, renewed, {
      action: 'disable',
      password: next,
      second_factor: fresh[1],
    }),
    /SECURITY_REJECTED/,
  );
  await adminSecurity(db, secret, renewed, {
    action: 'disable',
    password: next,
    second_factor: fresh[2],
  });
  assert.equal((await readAdminSecurity(db)).remaining, 0);
  assert.ok(await login(db, next));
});

test('failed verification commits across routes, bootstrap reset clears lockout, factors and sessions', async (t) => {
  const { db, pool, send, setupKey, token } = await fixture(t);
  const { recoveryCodes } = await send('enable', code(setupKey));
  for (let i = 0; i < 4; i++) assert.equal(await login(db, password, 'invalid', secret), null);
  await assert.rejects(send('disable', 'invalid'), /SECURITY_REJECTED/);
  await assert.rejects(login(db, password, recoveryCodes[0], secret), { status: 429 });
  await assert.rejects(send('regenerate', recoveryCodes[0]), { status: 429 });
  const reset = spawnSync(process.execPath, ['src/cli.ts', 'bootstrap-admin', '--reset'], {
    env: { ...process.env, DATABASE_URL: pool.options.connectionString },
    input: 'emergency fixture password\n',
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(reset.status, 0);
  assert.ok(!reset.stdout && !reset.stderr);
  assert.equal(await session(db, token), false);
  assert.equal(await login(db, password, recoveryCodes[0], secret), null);
  assert.ok(await login(db, 'emergency fixture password'));
  const [row] = await db.select().from(admin);
  assert.equal(row.securityFailures, 0);
  assert.equal(row.totpSecret, null);
  assert.equal(row.totpLastStep, null);
  assert.deepEqual(row.recoveryHashes, []);
});
