import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { adminMemberRoute, handleMemberAdmin } from '../../src/modules/youtube/admin.ts';
import { accountStatus, requireActiveAccount } from '../../src/modules/account/access.ts';
import { financeRoute, handleFinance } from '../../src/modules/youtube/finance.ts';

async function setup(t) {
  const { db, pool } = await testDatabase(t);
  assert.equal(
    Math.trunc(
      Number((await pool.query('SHOW server_version_num')).rows[0].server_version_num) / 10000,
    ),
    17,
  );
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const ctx = {
    db,
    secret: Buffer.alloc(32),
    origin: 'https://youtube.test',
  };
  const call = (method, path, body) => {
    const url = new URL('/admin-api' + path, 'https://admin.test');
    if (financeRoute(method, url.pathname)) return handleFinance(ctx, method, url, body);
    assert.equal(adminMemberRoute(method, url.pathname), true);
    return handleMemberAdmin(ctx, method, url, body);
  };
  return {
    pool,
    ctx,
    get: (path) => call('GET', path),
    post: (path, body) => call('POST', path, body),
  };
}

test('single and batch issuance, literal searches, available pagination and private fields', async (t) => {
  const { get, post, pool } = await setup(t);
  const single = await post('/cards', { days: 2 });
  const { items } = await post('/cards', { days: 1, count: 21 });
  assert.equal(new Set(items.map((x) => x.code)).size, 21);
  assert.match(single.code, /^[\w-]{43}$/);
  assert.equal(
    (await pool.query('select digest from cards where id=$1', [single.id])).rows[0].digest,
    createHash('sha256').update(single.code).digest('hex'),
  );
  assert.equal((await get('/cards?available=1')).has_next, true);
  assert.equal((await get('/cards?page=2')).items.length, 2);
  assert.equal((await get('/cards?page=2e0')).items.length, 20);
  assert.equal((await get('/cards?q=%25')).items.length, 0);
  const card = await get('/cards/' + single.id);
  assert.equal(card.state, 'unused');
  assert.equal(card.activated_at, '');
  assert.equal(card.expires_at, '');
  assert.equal(card.digest, undefined);
  await assert.rejects(post('/cards', { days: 3652058 }));
  await assert.rejects(post('/cards', { days: 1, count: 0 }));
  assert.equal((await pool.query('select count(*) from cards')).rows[0].count, '22');
  assert.equal(
    adminMemberRoute('POST', '/admin-api/members/archives/' + single.id + '/entries'),
    false,
  );
});

test('precreating members serializes email claims, and fences profile and card updates', async (t) => {
  const { get, post, pool } = await setup(t);
  const [a, b] = await Promise.all([post('/cards', { days: 7 }), post('/cards', { days: 7 })]);
  const record = { email: ' Me@Example.Test ', card_id: a.id };
  const [owner, replay] = await Promise.all([post('/members', record), post('/members', record)]);
  assert.deepEqual(owner, replay);
  await assert.rejects(post('/members', { ...record, card_id: b.id }), { status: 409 });
  const path = '/members/' + owner.id;
  const initial = await get(path);
  assert.equal(initial.email, 'me@example.test');
  assert.equal(initial.review, 'approved');
  assert.equal(initial.card.state, 'active');
  assert.equal(initial.card.device_bound, false);
  const edits = await Promise.allSettled(
    ['a', 'b'].map((label) =>
      post(path + '/edit', { label, profile_revision: initial.profile_revision }),
    ),
  );
  assert.equal(edits.filter((r) => r.status === 'fulfilled').length, 1);
  await assert.rejects(post(path + '/delete', { profile_revision: initial.profile_revision }), {
    status: 409,
  });
  const revision = 9007199254740993n;
  await pool.query('update cards set revision=$1 where id=$2', [revision, a.id]);
  await post('/cards/' + a.id, { days: 8, enabled: false, revision });
  await assert.rejects(post('/cards/' + a.id + '/delete', { revision: 1 }), { status: 409 });
  const updated = await get(path);
  assert.equal(updated.card.revision, revision + 1n);
  const input = { profile_revision: updated.profile_revision, revision: updated.card.revision };
  await Promise.all([post(path + '/delete', input), post(path + '/delete', input)]);
  assert.equal((await get(path)).archived, true);
  assert.equal((await get('/members/archives?q=me%40example.test')).items.length, 1);
  const audit = (await get('/members/operations?q=' + owner.id)).items;
  assert.deepEqual(audit.map((x) => x.action).sort(), [
    'created',
    'deleted',
    'disabled',
    'duration_changed',
    'label_changed',
  ]);
  assert.equal((await get('/members')).items.length, 0);
  await assert.rejects(
    post(path + '/edit', { label: 'archive', profile_revision: updated.profile_revision + 1n }),
    { status: 409 },
  );
  assert.notEqual((await post('/members', { ...record, card_id: b.id })).id, owner.id);
});

test('an unbound card edit detects an owner that commits while the card lock is blocked', async (t) => {
  const { get, post, pool } = await setup(t);
  const card = await post('/cards', { days: 7 });
  const locker = await pool.connect();
  try {
    await locker.query('begin');
    await locker.query('select id from cards where id=$1 for update', [card.id]);
    const {
      rows: [{ pid }],
    } = await locker.query('select pg_backend_pid() as pid');
    const edit = post('/cards/' + card.id, { days: 14, enabled: false, revision: 1 });
    const outcome = edit.catch((error) => error);
    const deadline = Date.now() + 4000;
    let waiting = false;
    while (!waiting && Date.now() < deadline) {
      const {
        rows: [state],
      } = await pool.query(
        `select exists (
        select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))
      ) as waiting`,
        [pid],
      );
      waiting = state.waiting;
      if (!waiting) await delay(10);
    }
    assert.equal(waiting, true);
    await locker.query(
      "insert into members(email,card_id,review_state) values('late@example.test',$1,'approved')",
      [card.id],
    );
    await locker.query('update cards set activated=clock_timestamp() where id=$1', [card.id]);
    await locker.query('commit');
    assert.equal((await outcome).message, 'CARD_VERSION_CONFLICT');
  } finally {
    await locker.query('rollback');
    locker.release();
  }
  const saved = await get('/cards/' + card.id);
  assert.equal(saved.enabled, true);
  assert.equal(saved.days, 7);
  assert.equal(saved.state, 'active');
});

async function bindAccount(pool, memberId, cardId) {
  const session = randomBytes(32).toString('base64url');
  const device = 'e'.repeat(64);
  const sessionDigest = createHash('sha256').update(session).digest('hex');
  await pool.query('update cards set device=$1 where id=$2', [device, cardId]);
  await pool.query(
    `insert into account_sessions(digest,member_id,device_public_key,expires)
    values($1,$2,$3,now()+interval '7 days')`,
    [sessionDigest, memberId, device],
  );
  return { device, authorization: 'Bearer ' + session, sessionDigest };
}

for (const action of ['archive', 'reject', 'release']) {
  test(`${action} revokes local account admission for a bound device`, async (t) => {
    const { ctx, pool, post, get } = await setup(t);
    const card = await post('/cards', { days: 7 });
    const { id } = await post('/members', { email: 'bound@example.test', card_id: card.id });
    const { authorization, device } = await bindAccount(pool, id, card.id);
    const access = await requireActiveAccount(ctx, authorization);
    const path = '/members/' + id;
    const current = await get(path);
    if (action === 'archive') {
      const archive = () =>
        post(path + '/delete', {
          profile_revision: current.profile_revision,
          revision: current.card.revision,
        });
      await Promise.all([archive(), archive()]);
    } else if (action === 'reject') {
      const reject = () => post(path + '/review', { state: 'rejected' });
      await Promise.all([reject(), reject()]);
    } else {
      assert.deepEqual(await post(path + '/release-device', {}), { released: true });
    }
    await assert.rejects(access.recheck(ctx.db), { status: action === 'archive' ? 401 : 403 });
    const member = await get(path);
    assert.equal(member.archived, action === 'archive');
    assert.equal(member.review, action === 'reject' ? 'rejected' : 'approved');
    assert.equal(member.card.state, action === 'archive' ? 'deleted' : 'active');
    assert.equal(member.card.device_bound, action !== 'release');
    assert.equal(member.profile_revision, current.profile_revision + 1n);
    const sessions = (await pool.query('select device_public_key from account_sessions')).rows;
    assert.deepEqual(
      sessions,
      action === 'archive' ? [] : [{ device_public_key: action === 'release' ? null : device }],
    );
    if (action !== 'archive') {
      const status = await accountStatus(ctx, authorization, {});
      assert.equal(status.access, action === 'reject' ? 'rejected' : 'activation');
    }
    const events = (await pool.query('select action from member_operations')).rows
      .map((row) => row.action)
      .sort();
    const event = { archive: 'deleted', reject: 'review_rejected', release: 'device_released' }[
      action
    ];
    assert.deepEqual(events, ['created', event]);
  });
}

test('members archived before local audit records remain discoverable', async (t) => {
  const { get, post, pool } = await setup(t);
  const card = await post('/cards', { days: 7 });
  const email = 'legacy-archive@example.test';
  const { id } = await post('/members', { email, card_id: card.id });
  await pool.query('update cards set revoked_at=now(),enabled=false where id=$1', [card.id]);
  await pool.query('update members set archived=true where id=$1', [id]);
  const archives = (await get('/members/archives?q=legacy-archive')).items;
  assert.deepEqual(
    archives.map(({ id, email, card_id, closed_at, operator }) => ({
      id,
      email,
      card_id,
      closed_at,
      operator,
    })),
    [{ id, email, card_id: card.id, closed_at: '', operator: '' }],
  );
});

test('cardless members can be filtered, reviewed and archived without retaining credentials', async (t) => {
  const { get, post, pool } = await setup(t);
  const {
    rows: [{ id }],
  } = await pool.query("insert into members(email) values('pending@example.test') returning id");
  const path = '/members/' + id;
  const card = await post('/cards', { days: 5 });
  await assert.rejects(post('/members', { email: 'pending@example.test', card_id: card.id }), {
    status: 409,
  });
  assert.equal((await get('/cards/' + card.id)).state, 'unused');
  const pending = await get(path);
  assert.equal(pending.review, 'pending');
  assert.equal(pending.card, null);
  assert.deepEqual((await get('/members?review=pending&q=pending')).items, [pending]);
  assert.deepEqual((await get('/members?review=approved')).items, []);
  await assert.rejects(post(path + '/release-device', {}), { status: 400 });
  await assert.rejects(post(path + '/review', { state: 'pending' }));
  assert.deepEqual(await post(path + '/review', { state: 'rejected' }), { review: 'rejected' });
  assert.equal((await post(path + '/review', { state: 'approved' })).review, 'approved');
  const reviewed = await get(path);
  assert.equal(reviewed.review, 'approved');
  assert.equal(reviewed.card, null);
  await assert.rejects(post(path + '/delete', { profile_revision: pending.profile_revision }), {
    status: 409,
  });
  await pool.query(
    "insert into account_passwords(member_id,hash,salt) values($1,decode(repeat('00',32),'hex'),decode(repeat('00',16),'hex'))",
    [id],
  );
  await pool.query(
    "insert into account_sessions(digest,member_id,expires) values(repeat('0',64),$1,now()+interval '7 days')",
    [id],
  );
  assert.deepEqual(await post(path + '/delete', { profile_revision: reviewed.profile_revision }), {
    completed: true,
    closed: true,
    outcome: 'never_provisioned',
  });
  assert.equal((await get(path)).card, null);
  assert.equal((await get('/members/archives')).items[0].card_id, null);
  assert.equal((await pool.query('select count(*) from account_passwords')).rows[0].count, '0');
  assert.equal((await pool.query('select count(*) from account_sessions')).rows[0].count, '0');
  await assert.rejects(post(path + '/review', { state: 'approved' }), { status: 409 });
  assert.deepEqual(
    (await get('/members/operations?q=' + id)).items.map((row) => row.action).sort(),
    ['deleted', 'review_approved', 'review_rejected'],
  );
});

test('release-device clears all device bindings while preserving activation and expiry', async (t) => {
  const { get, post, pool } = await setup(t);
  const card = await post('/cards', { days: 7 });
  const { id } = await post('/members', { email: 'release@example.test', card_id: card.id });
  const { sessionDigest } = await bindAccount(pool, id, card.id);
  await pool.query(
    `insert into account_sessions(digest,member_id,device_public_key,expires)
    values(repeat('3',64),$1,repeat('a',64),now()+interval '7 days')`,
    [id],
  );
  const path = '/members/' + id;
  const before = await get(path);
  assert.equal(before.card.device_bound, true);
  assert.equal(before.card.device, undefined);
  assert.deepEqual(await post(path + '/release-device', {}), { released: true });
  const after = await get(path);
  assert.equal(after.card.device_bound, false);
  assert.equal(after.card.activated_at, before.card.activated_at);
  assert.equal(after.card.expires_at, before.card.expires_at);
  assert.equal(after.card.revision, before.card.revision + 1n);
  const { rows } = await pool.query('select digest,device_public_key from account_sessions');
  assert.deepEqual(
    new Map(rows.map((row) => [row.digest, row.device_public_key])),
    new Map([
      [sessionDigest, null],
      ['3'.repeat(64), null],
    ]),
  );
  assert.equal((await get('/members/operations?q=' + id)).items[0].action, 'device_released');
});
