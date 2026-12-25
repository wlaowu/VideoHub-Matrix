import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import {
  changeAccountPassword,
  handleAccountAuth,
  issueAccountSession,
} from '../../src/modules/account/auth.ts';
import { requireActiveAccount } from '../../src/modules/account/access.ts';
import { sweepExpiredAccountState } from '../../src/modules/account/limits.ts';
import { testDatabase } from './database.mjs';

const password = 'original account password';
const next = 'replacement account password';
const email = 'member@example.test';
const ip = '192.0.2.1';
const digest = (input) => createHash('sha256').update(input).digest('hex');
const invalidCode = { status: 400, message: 'INVALID_CODE' };
const invalidLogin = { status: 401, message: 'INVALID_LOGIN' };
const otherCode = (code) => (code === '000000' ? '000001' : '000000');

async function fixture(t) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const deliveries = new Map();
  const ctx = {
    db,
    secret: randomBytes(32),
    mailer: {
      async sendCode(email, code) {
        deliveries.set(email, code);
      },
    },
  };
  const auth = (action, input, from = ip) => handleAccountAuth(ctx, action, input, from);
  const send = async (purpose = 'register', to = email) => {
    assert.deepEqual(await auth('send-code', { email: to, purpose }), { sent: true });
    return deliveries.get(to.trim().toLowerCase());
  };
  const register = async () => auth('register', { email, password, code: await send() });
  const expireMailLimit = () =>
    pool.query(
      "update account_limits set expires=clock_timestamp()-interval '1 second' where bucket=$1",
      [digest(`mail:${email}`)],
    );
  return { auth, ctx, pool, send, register, expireMailLimit };
}

test('one code creates one pending member, password and seven-day session', async (t) => {
  const f = await fixture(t);
  const code = await f.send('register', ' Member@Example.Test ');
  assert.match(code, /^\d{6}$/);
  const [stored] = (await f.pool.query('select email, purpose, proof from account_codes')).rows;
  assert.equal(stored.email, email);
  assert.equal(stored.purpose, 'register');
  assert.match(stored.proof, /^[a-f0-9]{64}$/);
  assert.notEqual(stored.proof, digest(code));

  const requests = await Promise.allSettled(
    [1, 2].map(() => f.auth('register', { email, password, code, device: 'Editing workstation' })),
  );
  const successes = requests.filter((r) => r.status === 'fulfilled');
  assert.equal(successes.length, 1);
  assert.equal(requests.find((r) => r.status === 'rejected').reason.message, invalidCode.message);
  const receipt = successes[0].value;
  assert.match(receipt.session, /^[A-Za-z0-9_-]{43}$/);
  const [member] = (
    await f.pool.query(`select m.card_id, m.review_state, m.key_id, s.digest,
      s.device_label, s.device_public_key, extract(epoch from s.expires - s.created_at)::int as ttl,
      octet_length(p.hash) as hash_size, octet_length(p.salt) as salt_size
    from members m
    join account_passwords p on p.member_id=m.id join account_sessions s on s.member_id=m.id`)
  ).rows;
  assert.deepEqual(member, {
    card_id: null,
    review_state: 'pending',
    key_id: null,
    digest: digest(receipt.session),
    device_label: 'Editing workstation',
    device_public_key: null,
    ttl: 7 * 86400,
    hash_size: 32,
    salt_size: 16,
  });
  assert.ok(Date.parse(receipt.session_expires_at) > Date.now() + 6 * 86400_000);
  assert.equal((await f.pool.query('select 1 from account_codes')).rowCount, 0);
  assert.deepEqual(
    (await f.pool.query('select action, operator, detail from member_operations')).rows,
    [{ action: 'registered', operator: '用户', detail: {} }],
  );

  await assert.rejects(f.auth('login', { email, password: next }), invalidLogin);
  await assert.rejects(
    f.auth('login', { email: 'unknown@example.test', password: next }),
    invalidLogin,
  );
  const login = await f.auth('login', { email, password, device: 'x'.repeat(81) });
  assert.notEqual(login.session, receipt.session);
  assert.equal(
    (
      await f.pool.query('select device_label from account_sessions where digest=$1', [
        digest(login.session),
      ])
    ).rows[0].device_label,
    '桌面客户端',
  );
});

test('failed resend retains the prior code; the fifth incorrect attempt removes it', async (t) => {
  const f = await fixture(t);
  const code = await f.send();
  const wrong = { email, password, code: otherCode(code) };
  let hashes = 0;
  const hook = createHook({
    init(_id, type) {
      if (type === 'PBKDF2REQUEST') hashes++;
    },
  });
  hook.enable();
  try {
    await assert.rejects(f.auth('register', { ...wrong, code: 'incorrect' }), invalidCode);
  } finally {
    hook.disable();
  }
  assert.equal(hashes, 0);
  const [before] = (await f.pool.query('select * from account_codes')).rows;
  assert.equal(before.attempts, 1);
  await assert.rejects(f.auth('send-code', { email, purpose: 'reset' }), { status: 429 });
  await f.expireMailLimit();
  f.ctx.mailer.sendCode = async () => {
    throw Error('private SMTP error');
  };
  await assert.rejects(f.auth('send-code', { email, purpose: 'reset' }), {
    status: 503,
    message: 'MAIL_UNCONFIRMED',
  });
  assert.deepEqual((await f.pool.query('select * from account_codes')).rows, [before]);
  const attempts = await Promise.allSettled(
    Array.from({ length: 4 }, () => f.auth('register', wrong)),
  );
  assert.ok(
    attempts.every((r) => r.status === 'rejected' && r.reason.message === invalidCode.message),
  );
  assert.equal((await f.pool.query('select 1 from account_codes')).rowCount, 0);
  await assert.rejects(f.auth('register', { ...wrong, code }), invalidCode);
});

test('concurrent logins enforce both hashed rate buckets and reopen expired windows', async (t) => {
  const f = await fixture(t);
  const mailBucket = digest(`login:${email}`);
  const ipBucket = digest(`login-ip:${ip}`);
  await f.pool.query(
    `insert into account_limits(bucket,count,expires) values
      ($1,14,now()+interval '1 minute'), ($2,99,now()+interval '1 minute')`,
    [mailBucket, ipBucket],
  );
  const attempts = [f.auth('login', { email, password }), f.auth('login', { email, password })];
  const statuses = (await Promise.allSettled(attempts)).map((r) => r.reason?.status).sort();
  assert.deepEqual(statuses, [401, 429]);
  await assert.rejects(f.auth('login', { email, password }, '192.0.2.2'), { status: 429 });
  await assert.rejects(f.auth('login', { email: 'another@example.test', password }), {
    status: 429,
  });
  const counts = () =>
    f.pool.query('select count from account_limits where bucket in ($1,$2) order by count', [
      mailBucket,
      ipBucket,
    ]);
  assert.deepEqual(
    (await counts()).rows.map(({ count }) => count),
    [15, 100],
  );
  await f.pool.query("update account_limits set expires=clock_timestamp()-interval '1 second'");
  await assert.rejects(f.auth('login', { email, password }), invalidLogin);
  assert.deepEqual(
    (await counts()).rows.map(({ count }) => count),
    [1, 1],
  );
});

test('periodic cleanup is bounded, preserves live rows and skips locked records', async (t) => {
  const { ctx, pool } = await fixture(t);
  const locked = digest('expired locked bucket');
  const live = digest('live bucket');
  await pool.query(
    `insert into account_limits(bucket,count,expires) values
      ($1,1,now()-interval '2 hours'), ($2,1,now()+interval '1 hour')`,
    [locked, live],
  );
  await pool.query(`insert into account_limits(bucket,count,expires)
      select lpad(i::text,64,'a'),1,now()-interval '1 hour' from generate_series(1,101) i`);
  await pool.query(`insert into account_codes(email,purpose,proof,sent_at) values
      ('expired@example.test','register',repeat('b',64),now()-interval '11 minutes'),
      ('live@example.test','register',repeat('c',64),now()-interval '9 minutes')`);
  const [{ id }] = (await pool.query('insert into members(email) values($1) returning id', [email]))
    .rows;
  await pool.query(
    `insert into account_sessions(digest,member_id,expires) values
      (repeat('a',64),$1,now()-interval '1 second'),
      (repeat('b',64),$1,now()+interval '1 hour')`,
    [id],
  );
  const locker = await pool.connect();
  try {
    await locker.query('begin');
    await locker.query('select bucket from account_limits where bucket=$1 for update', [locked]);
    await sweepExpiredAccountState(ctx);
    assert.equal((await pool.query('select 1 from account_limits')).rowCount, 3);
    assert.deepEqual((await pool.query('select email from account_codes')).rows, [
      { email: 'live@example.test' },
    ]);
    assert.deepEqual((await pool.query('select digest from account_sessions')).rows, [
      { digest: 'b'.repeat(64) },
    ]);
    assert.equal(
      (await pool.query('select 1 from account_limits where bucket=$1', [locked])).rowCount,
      1,
    );
  } finally {
    await locker.query('rollback');
    locker.release();
  }
  await sweepExpiredAccountState(ctx);
  assert.deepEqual((await pool.query('select bucket from account_limits')).rows, [
    { bucket: live },
  ]);
});

test('an out-of-order delivery cannot republish a code after the newer one is consumed', async (t) => {
  const f = await fixture(t);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let mailed = '';
  f.ctx.mailer.sendCode = async (_to, code) => {
    if (!mailed) {
      mailed = code;
      started.resolve();
      await finish.promise;
    } else {
      mailed = code;
    }
  };
  const first = f.auth('send-code', { email, purpose: 'register' }).catch((e) => e);
  try {
    await Promise.race([
      started.promise,
      first.then((e) => {
        throw e;
      }),
    ]);
    await f.expireMailLimit();
    await f.auth('send-code', { email, purpose: 'register' });
    await f.auth('register', { email, password, code: mailed });
  } finally {
    finish.resolve();
  }
  assert.equal((await first).message, 'MAIL_UNCONFIRMED');
  assert.equal((await f.pool.query('select 1 from account_codes')).rowCount, 0);
});

test('registration CAS preserves a newer code even when the six digits match', async (t) => {
  const f = await fixture(t);
  const code = await f.send();
  const locker = await f.pool.connect();
  await f.pool.query('select 1');
  const started = Promise.withResolvers();
  const hook = createHook({
    init(_id, type) {
      if (type === 'PBKDF2REQUEST') started.resolve();
    },
  });
  hook.enable();
  const register = f.auth('register', { email, password, code });
  const stale = assert.rejects(register, invalidCode);
  try {
    await Promise.race([started.promise, register]);
    hook.disable();
    await locker.query(
      "update account_codes set sent_at=sent_at+interval '1 microsecond' where email=$1",
      [email],
    );
    await stale;
  } finally {
    hook.disable();
    locker.release();
  }
  assert.equal((await f.pool.query('select 1 from members')).rowCount, 0);
  await f.auth('register', { email, password, code });
});

test('reset establishes a first password for a precreated member and revokes every old session', async (t) => {
  const f = await fixture(t);
  const [row] = (
    await f.pool.query(
      "insert into members(email,review_state) values($1,'approved') returning id",
      [email],
    )
  ).rows;
  await f.ctx.db.transaction((tx) => issueAccountSession(tx, row.id));
  await assert.rejects(f.auth('login', { email, password }), invalidLogin);
  const code = await f.send('reset');
  await assert.rejects(f.auth('register', { email, password, code }), invalidCode);
  assert.deepEqual(await f.auth('reset', { email, password, code }), { result: 'ok' });
  assert.equal((await f.pool.query('select 1 from account_sessions')).rowCount, 0);
  await f.auth('login', { email, password });
  await assert.rejects(f.auth('reset', { email, password, code }), invalidCode);

  const unknown = 'unknown@example.test';
  assert.deepEqual(
    await f.auth('reset', { email: unknown, password, code: await f.send('reset', unknown) }),
    { result: 'ok' },
  );
});

test('login holds no transaction during PBKDF2 and rejects a superseded verifier', async (t) => {
  const f = await fixture(t);
  await f.register();
  const writer = await f.pool.connect();
  const started = Promise.withResolvers();
  const hook = createHook({
    init(_id, type) {
      if (type === 'PBKDF2REQUEST') started.resolve();
    },
  });
  let attempt;
  try {
    // Complete PostgreSQL's own SCRAM derivation before observing the app's KDF.
    await f.pool.query('select 1');
    await writer.query('begin');
    await writer.query('select id from members where email=$1 for update', [email]);
    hook.enable();
    attempt = f.auth('login', { email, password }).catch((error) => error);
    await Promise.race([
      started.promise,
      attempt.then((result) => {
        throw result;
      }),
    ]);
    hook.disable();
    const { rowCount } = await writer.query(`select 1 from pg_stat_activity
      where datname=current_database() and pid<>pg_backend_pid() and xact_start is not null`);
    assert.equal(rowCount, 0);
    await writer.query("update account_passwords set hash=decode(repeat('01',32),'hex')");
    await writer.query('delete from account_sessions');
    await writer.query('commit');
  } catch (error) {
    await writer.query('rollback');
    throw error;
  } finally {
    hook.disable();
    writer.release();
    await attempt;
  }
  assert.equal((await attempt).message, invalidLogin.message);
  assert.equal((await f.pool.query('select 1 from account_sessions')).rowCount, 0);
});

test('active password change preserves only the current session and requires its current password', async (t) => {
  const f = await fixture(t);
  const first = await f.register();
  await f.auth('login', { email, password });
  const [user] = (await f.pool.query('select id from members')).rows;
  const grant = { digest: digest(first.session) };
  const key = 'a'.repeat(64);
  const [card] = (
    await f.pool.query(
      "insert into cards(digest,days,activated,device) values('auth-test',30,now(),$1) returning id",
      [key],
    )
  ).rows;
  await f.pool.query("update members set review_state='approved', card_id=$2 where id=$1", [
    user.id,
    card.id,
  ]);
  await f.pool.query('update account_sessions set device_public_key=$1 where digest=$2', [
    key,
    grant.digest,
  ]);
  const access = await requireActiveAccount(f.ctx, 'Bearer ' + first.session);
  await assert.rejects(changeAccountPassword(f.ctx, access, { current: next, next }), {
    status: 403,
  });
  await assert.rejects(
    changeAccountPassword(f.ctx, access, { current: password, next: 'invalid\0password' }),
    {
      status: 400,
      message: 'INVALID_PASSWORD',
    },
  );
  const longPassword = '密'.repeat(85);
  assert.deepEqual(
    await changeAccountPassword(f.ctx, access, { current: password, next: longPassword }),
    {
      done: true,
    },
  );
  assert.deepEqual((await f.pool.query('select digest from account_sessions')).rows, [grant]);
  await assert.rejects(f.auth('login', { email, password }), invalidLogin);
  await f.auth('login', { email, password: longPassword });
});
