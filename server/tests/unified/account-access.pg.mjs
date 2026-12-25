import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { openPowerRelay } from './power-support.mjs';
import { issueAccountSession, requireAccount } from '../../src/modules/account/session.ts';
import {
  accountLogout,
  accountModelAccess,
  accountStatus,
  activateAccountCard,
  logoutOtherAccounts,
  requireActiveAccount,
} from '../../src/modules/account/access.ts';
import { handleMemberAdmin } from '../../src/modules/youtube/admin.ts';
import {
  recoverMemberDevice,
  releaseMemberDevice,
  reviewMember,
} from '../../src/modules/youtube/member-admin.ts';

import { recoveryCode, recoveryInterval } from '../../src/modules/account/device-recovery.ts';

const hash = (value) => createHash('sha256').update(value).digest('hex');
function device() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const public_key = publicKey
    .export({ format: 'der', type: 'spki' })
    .subarray(-32)
    .toString('hex');
  return {
    public_key,
    proof(session, domain = 'videobuddy-device-v1:') {
      return {
        public_key,
        signature: sign(null, Buffer.from(domain + session), privateKey).toString('hex'),
      };
    },
  };
}

async function setup(t) {
  const { db, pool } = await testDatabase(t);
  assert.match((await pool.query('show server_version')).rows[0].server_version, /^17\./);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const ctx = { db, origin: 'https://youtube.example.test', secret: randomBytes(32) };
  async function member(review = 'approved') {
    const email = randomUUID() + '@example.test';
    const {
      rows: [{ id }],
    } = await pool.query('insert into members(email,review_state) values($1,$2) returning id', [
      email,
      review,
    ]);
    return { id, email };
  }
  async function card() {
    const code = randomBytes(32).toString('base64url');
    const {
      rows: [{ id }],
    } = await pool.query('insert into cards(digest,days) values($1,7) returning id', [hash(code)]);
    return { id, code };
  }
  async function login(who, label) {
    const issued = await db.transaction((tx) => issueAccountSession(tx, who.id, label));
    const auth = 'Bearer ' + issued.session;
    return {
      ...issued,
      auth,
      status: (input = {}) => accountStatus(ctx, auth, input),
      bind: (key) => accountStatus(ctx, auth, key.proof(issued.session)),
      activate: (card) => activateAccountCard(ctx, auth, { code: card.code }),
      active: () => requireActiveAccount(ctx, auth),
    };
  }
  return { ctx, db, pool, member, card, login };
}

test('pending review projects contacts and cheap polling; proofs bind to only one session and key', async (t) => {
  const f = await setup(t);
  const owner = await f.member('pending');
  const session = await f.login(owner);
  const key = device();
  const revisionOnly = { access: 'pending', email: owner.email, review_contacts_revision: 1n };
  assert.deepEqual(await session.status(), revisionOnly);
  const items = [{ label: '客服', image: 'fixture' }];
  await f.pool.query(
    "update review_contacts set revision=2,message='联系管理员',items=$1 where id=1",
    [JSON.stringify(items)],
  );
  assert.deepEqual(await session.status({ access_only: true }), {
    ...revisionOnly,
    review_contacts_revision: 2n,
  });
  await assert.rejects(session.status(key.proof(session.session, 'youtube-v1:')), { status: 403 });
  const initial = await session.bind(key);
  assert.equal(initial.access, 'pending');
  assert.deepEqual(initial.review_contacts, { revision: 2n, message: '联系管理员', items });
  assert.deepEqual(await session.bind(key), initial);
  await assert.rejects(session.bind(device()), { status: 403 });
  const grant = await requireAccount(f.db, session.auth);
  assert.equal(grant.digest, hash(session.session));
  assert.equal(grant.devicePublicKey, key.public_key);
  assert.ok(Math.abs(Date.parse(session.session_expires_at) - Date.now() - 7 * 86400_000) < 3000);
  assert.equal(grant.expires, session.session_expires_at);
  await assert.rejects(session.active(), { status: 403 });
  await assert.rejects(session.activate(await f.card()), { status: 403 });

  await f.pool.query("update members set review_state='rejected' where id=$1", [owner.id]);
  assert.deepEqual(await session.status(), { access: 'rejected', email: owner.email });
  await f.pool.query("update members set review_state='approved' where id=$1", [owner.id]);
  assert.deepEqual(await session.status(), { access: 'activation', email: owner.email });
});

test('active status shows sessions, session expiry bounds the grant, and logout fences only its targets', async (t) => {
  const f = await setup(t);
  const relay = await openPowerRelay(t);
  Object.assign(f.ctx, {
    power: relay.power,
    memberVault: randomBytes(32),
    expectedKeyPrefix: 'fixture_',
  });
  const owner = await f.member();
  const current = await f.login(owner, '工作站');
  const other = await f.login(owner, '笔记本');
  const key = device();
  const c = await f.card();
  await f.pool.query('update cards set days=3 where id=$1', [c.id]);
  await assert.rejects(current.activate({ code: 'absent' }), { status: 403 });
  await assert.rejects(current.activate(c), { status: 403 });
  await current.bind(key);
  await other.bind(device());
  await Promise.all([current.activate(c), current.activate(c)]);
  assert.equal((await other.status()).access, 'other_device');
  const active = await current.status();
  assert.equal(active.member_id, owner.id);
  assert.equal(active.card_id, c.id);
  assert.equal(active.card_state, 'active');
  assert.deepEqual(active.sessions, [
    { device: '工作站', expires: current.session_expires_at, current: true },
    { device: '笔记本', expires: other.session_expires_at, current: false },
  ]);
  assert.deepEqual(await current.status({ access_only: true }), {
    access: 'active',
    email: owner.email,
    member_id: owner.id,
    expires_at: active.expires_at,
  });
  const admitted = await f.db.transaction((tx) => requireActiveAccount({ db: tx }, current.auth), {
    isolationLevel: 'repeatable read',
    accessMode: 'read only',
  });
  assert.equal(admitted.validUntil, active.expires_at);
  await f.pool.query(
    "update account_sessions set expires=now()+interval '2 hours' where digest=$1",
    [admitted.grant.digest],
  );
  const newer = await current.active();
  assert.equal(newer.validUntil, newer.grant.expires);
  await admitted.recheck(f.db);
  await assert.rejects(other.active(), { status: 403 });
  assert.deepEqual(await logoutOtherAccounts(f.ctx, newer, {}), { done: true });
  await assert.rejects(other.status(), { status: 401 });
  assert.deepEqual(await accountLogout(f.ctx, current.auth, {}), { done: true });
  await assert.rejects(newer.recheck(f.db), { status: 401 });
  await assert.rejects(accountModelAccess(f.ctx, newer, {}), { status: 401 });
});

test('logout waits for the member lock and revalidates a session that expires while waiting', async (t) => {
  const f = await setup(t);
  const owner = await f.member();
  const login = await f.login(owner);
  const conn = await f.pool.connect();
  let logout;
  try {
    await conn.query('begin');
    await conn.query('select id from members where id=$1 for update', [owner.id]);
    const {
      rows: [{ pid }],
    } = await conn.query('select pg_backend_pid() as pid');
    logout = assert.rejects(accountLogout(f.ctx, login.auth, {}), { status: 401 });
    const deadline = Date.now() + 3000;
    for (;;) {
      const {
        rows: [{ waiting }],
      } = await f.pool.query(
        'select exists(select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))) as waiting',
        [pid],
      );
      if (waiting) break;
      assert.ok(Date.now() < deadline, 'logout did not wait for the member lock');
      await delay(10);
    }
    assert.equal((await requireAccount(f.db, login.auth)).memberId, owner.id);
    await conn.query(
      "update account_sessions set expires=now()-interval '1 second' where member_id=$1",
      [owner.id],
    );
    await conn.query('commit');
  } catch (err) {
    await conn.query('rollback');
    throw err;
  } finally {
    conn.release();
    await logout;
  }
  assert.equal((await f.pool.query('select count(*) from account_sessions')).rows[0].count, '1');
});

test('release, review and renewal invalidate old account grants while rebind preserves activation', async (t) => {
  const f = await setup(t);
  const owner = await f.member();
  const key = device();
  const login = await f.login(owner);
  const first = await f.card();
  await login.bind(key);
  await login.activate(first);
  const admitted = await login.active();
  const before = await login.status();
  const route = new URL('/admin-api/members/' + owner.id, f.ctx.origin);
  const profile = await handleMemberAdmin(f.ctx, 'GET', route);
  route.pathname += '/edit';
  await handleMemberAdmin(f.ctx, 'POST', route, {
    label: '普通备注',
    profile_revision: profile.profile_revision,
  });
  await admitted.recheck(f.db);

  assert.deepEqual(await releaseMemberDevice(f.ctx, owner.id, {}), { released: true });
  assert.equal((await login.status()).access, 'activation');
  await assert.rejects(admitted.recheck(f.db), { status: 403 });
  await login.bind(key);
  await login.activate(first);
  const rebound = await login.status();
  assert.equal(rebound.activated_at, before.activated_at);
  assert.equal(rebound.expires_at, before.expires_at);
  assert.equal(rebound.balance_error, '积分查询暂不可用，请稍后重试。');
  const reboundGrant = await login.active();
  await reviewMember(f.ctx, owner.id, { state: 'rejected' });
  assert.equal((await login.status()).access, 'rejected');
  await assert.rejects(reboundGrant.recheck(f.db), { status: 403 });
  await reviewMember(f.ctx, owner.id, { state: 'approved' });
  const prior = await login.active();
  const replacement = await f.card();
  await assert.rejects(login.activate(replacement), { status: 409 });
  await f.pool.query("update cards set activated=now()-interval '8 days' where id=$1", [first.id]);
  assert.equal((await login.status()).access, 'expired');
  await f.pool.query('update cards set revoked_at=now() where id=$1', [first.id]);
  assert.equal((await login.status()).access, 'disabled');
  await Promise.all([login.activate(replacement), login.activate(replacement)]);
  assert.equal((await login.status()).card_id, replacement.id);
  await assert.rejects(prior.recheck(f.db), { status: 403 });
  assert.equal(
    (await f.pool.query('select enabled from cards where id=$1', [first.id])).rows[0].enabled,
    false,
  );
});

test('concurrent claimants can bind a card only once and cannot wait on or modify the winning member', async (t) => {
  const f = await setup(t);
  const owners = await Promise.all([f.member(), f.member()]);
  const sessions = await Promise.all(owners.map((m) => f.login(m)));
  await Promise.all(sessions.map((session) => session.bind(device())));
  const c = await f.card();
  const claims = await Promise.allSettled(sessions.map((session) => session.activate(c)));
  const won = claims.findIndex((claim) => claim.status === 'fulfilled');
  assert.ok(won >= 0);
  assert.equal(claims[1 - won].reason.status, 409);
  const lock = await f.pool.connect();
  try {
    await lock.query('begin');
    await lock.query('select id from members where id=$1 for update', [owners[won].id]);
    // The losing transaction must only lock its own member and the card.
    await assert.rejects(sessions[1 - won].activate(c), { status: 409 });
  } finally {
    await lock.query('rollback');
    lock.release();
  }
  assert.equal((await sessions[won].status()).card_id, c.id);
  assert.equal((await sessions[1 - won].status()).access, 'activation');
});

test('activation limits persist after rejected attempts and are scoped by member', async (t) => {
  const f = await setup(t);
  const owner = await f.login(await f.member());
  const other = await f.login(await f.member());
  await owner.bind(device());
  await other.bind(device());
  for (let attempt = 0; attempt < 20; attempt++)
    await assert.rejects(owner.activate({ code: 'absent' }), {
      status: 400,
      message: 'CARD_INVALID',
    });
  await assert.rejects(owner.activate(await f.card()), {
    status: 429,
    message: 'ACCOUNT_RATE_LIMITED',
  });
  assert.deepEqual(await other.activate(await f.card()), { activated: true });
});

test('admin recovery pairs only the proven session once without opening or extending the card', async (t) => {
  const f = await setup(t);
  const relay = await openPowerRelay(t);
  Object.assign(f.ctx, {
    power: relay.power,
    memberVault: randomBytes(32),
    expectedKeyPrefix: 'fixture_',
  });
  const owner = await f.member();
  const previous = await f.login(owner);
  const target = await f.login(owner);
  const extra = await f.login(owner);
  const card = await f.card();
  await previous.bind(device());
  await previous.activate(card);
  const first = await previous.status();
  const oldModel = await accountModelAccess(f.ctx, await previous.active(), {});
  const key = device();
  const pair = async () => {
    const result = await target.bind(key);
    assert.equal(result.access, 'other_device');
    assert.match(result.recovery_code, /^[A-F0-9]{12}$/);
    return result.recovery_code;
  };
  const recover = (code, id = owner.id) => recoverMemberDevice(f.ctx, id, { code });
  const original = await pair();
  const {
    rows: [bound],
  } = await f.pool.query('select revision from cards where id=$1', [card.id]);
  const tooOld = recoveryCode(
    f.ctx.secret,
    owner.id,
    card.id,
    BigInt(bound.revision),
    hash(target.session),
    key.public_key,
    Date.now() - 3 * recoveryInterval,
  );
  await assert.rejects(recover(tooOld), { status: 409 });
  await f.pool.query('update cards set enabled=false where id=$1', [card.id]);
  await assert.rejects(recover(original), { status: 409 });
  await f.pool.query('update cards set enabled=true where id=$1', [card.id]);
  await f.pool.query("update members set review_state='rejected' where id=$1", [owner.id]);
  await assert.rejects(recover(original), { status: 409 });
  await f.pool.query("update members set review_state='approved' where id=$1", [owner.id]);
  assert.equal((await target.status()).recovery_code, undefined);
  await assert.rejects(target.activate(card), { status: 409 });
  await assert.rejects(recover(original, (await f.member()).id), { status: 409 });
  await assert.rejects(recover('FFFFFFFFFFFF'), { status: 409 });
  await f.pool.query('update cards set revision=revision+1 where id=$1', [card.id]);
  await assert.rejects(recover(original), { status: 409 });
  const expired = (await extra.bind(device())).recovery_code;
  await accountLogout(f.ctx, extra.auth, {});
  await assert.rejects(recover(expired), { status: 409 });
  const code = await pair();
  const results = await Promise.allSettled([recover(code), recover(code)]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(results.find((x) => x.status === 'rejected').reason.status, 409);
  await assert.rejects(previous.active(), { status: 401 });
  const current = await target.status();
  assert.equal(current.access, 'active');
  assert.equal(current.expires_at, first.expires_at);
  assert.equal(current.activated_at, first.activated_at);
  assert.equal(current.card_id, first.card_id);
  assert.notEqual(
    (await accountModelAccess(f.ctx, await target.active(), {})).api_key,
    oldModel.api_key,
  );
  await assert.rejects(recover(code), { status: 409 });
  const operations = await f.pool.query(
    "select detail from member_operations where member_id=$1 and action='device_recovered'",
    [owner.id],
  );
  assert.equal(operations.rowCount, 1);
  assert.ok(!JSON.stringify(operations.rows).includes(code));
  assert.match(operations.rows[0].detail.details, /^[0-9a-f]{12} → [0-9a-f]{12}$/);
});

test('handover prioritizes a pending rotation even when license sync finished first', async (t) => {
  const f = await setup(t);
  const { reconcileAccess } = await import('../../src/modules/youtube/provision.ts');
  const relay = await openPowerRelay(t);
  Object.assign(f.ctx, {
    power: relay.power,
    memberVault: randomBytes(32),
    expectedKeyPrefix: 'fixture_',
  });
  const owner = await f.member(),
    a = await f.login(owner),
    b = await f.login(owner);
  await a.bind(device());
  await a.activate(await f.card());
  const old = await accountModelAccess(f.ctx, await a.active(), {});
  const { recovery_code: code } = await b.bind(device());
  relay.unavailable.add('rotate');
  const result = await handleMemberAdmin(
    f.ctx,
    'POST',
    new URL('/admin-api/members/' + owner.id + '/recover-device', f.ctx.origin),
    { code },
    'fixture',
  );
  assert.equal(result.sync_pending, true);
  await assert.rejects(a.active(), { status: 401 });
  relay.unavailable.delete('rotate');
  const { syncCardLicense } = await import('../../src/modules/youtube/cards-sync.ts');
  await syncCardLicense(f.ctx, (await b.status()).card_id);
  const start = relay.calls.length;
  await reconcileAccess(f.ctx, undefined, 'revoke');
  assert.equal(relay.calls.slice(start).filter((c) => c.action === 'rotate').length, 1);
  await reconcileAccess(f.ctx, undefined, 'remaining');
  assert.equal(relay.calls.slice(start).filter((c) => c.action === 'rotate').length, 1);
  assert.notEqual((await accountModelAccess(f.ctx, await b.active(), {})).api_key, old.api_key);
});

test('invalid recovery attempts are bounded per admin session and member', async (t) => {
  const f = await setup(t);
  const m = await f.member();
  const tryCode = (session, id = m.id) =>
    handleMemberAdmin(
      f.ctx,
      'POST',
      new URL('/admin-api/members/' + id + '/recover-device', f.ctx.origin),
      { code: 'A123456789BC' },
      session,
    );
  for (let i = 0; i < 5; i++) await assert.rejects(tryCode('session-a'), { status: 409 });
  await assert.rejects(tryCode('session-a'), { status: 429 });
  await assert.rejects(tryCode('session-b'), { status: 409 });
  await assert.rejects(tryCode('session-a', (await f.member()).id), { status: 409 });
});
