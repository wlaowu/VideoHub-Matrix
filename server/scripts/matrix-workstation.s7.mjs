// Run with matrix-workstation.postgres.mjs --s7. Two real root apps, one disposable lab.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { device, events } from './matrix-workstation.cases.mjs';
import { domain, station, wire } from './matrix-collection.fixture.mjs';

const require = createRequire(import.meta.url);
const { AuthService } = require('../apps/backend/dist/libraries/helpers/src/auth/auth.service');
const list = '/matrix/workstations';
const api = '/api/account/v1/';
const v = { version: 1 };
const bearer = (actor) => ({ authorization: 'Bearer ' + actor.accessToken });
const org = station.organizationId;

export async function stationLab({ base, peer, prefix, db, lab }) {
  const origin = process.env.FRONTEND_URL;
  const password = randomBytes(18).toString('hex');
  const hashed = AuthService.hashPassword(password);
  const accountId = randomUUID();
  await db.matrixSourceAccount.create({
    data: {
      id: accountId,
      keyVersion: 'v1',
      upper: 100n,
      price: 10n,
      balance: 100000n,
      accountRate: 10,
      endpointRate: 1,
      policies: {
        create: { organizationId: org, version: 'p1', batchId: 'batch-1' },
      },
    },
  });
  async function request(path, body, headers = {}, root = base) {
    const res = await fetch(root + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    return { status: res.status, data: await res.json(), headers: res.headers };
  }
  async function expect(path, body, headers, expected = 200, root) {
    const result = await request(path, body, headers, root);
    assert.equal(result.status, expected, path);
    return result.data;
  }
  async function admin(name, organizationId = org) {
    const email = name + '@example.test';
    await db.user.create({
      data: {
        email,
        providerName: 'LOCAL',
        password: hashed,
        activated: true,
        timezone: 0,
        organizations: { create: { role: 'ADMIN', organizationId } },
      },
    });
    const write = { origin, 'x-matrix-csrf': '1' };
    const login = await request('/auth/login', { email, password, provider: 'LOCAL' }, write);
    assert.equal(login.status, 200);
    return {
      ...write,
      cookie: login.headers
        .getSetCookie()
        .find((s) => s.startsWith('auth='))
        .split(';')[0],
    };
  }
  const operator = await admin('station-admin');
  const change = (op, data, code = 200) => expect(list + '/' + op, data, operator, code);
  const pair = (op, data, code = 200) => expect(prefix + 'pairing/' + op, data, {}, code);
  const enroll = async (d) => {
    const { requestId, code } = await pair('apply', d.apply);
    await change('approve', { requestId, code });
    const challenge = await pair('challenge', {
      ...d.identity,
      loginId: randomUUID(),
    });
    return pair('complete', d.proof(challenge));
  };
  const claim = async (actor, uid) =>
    (
      await expect(
        api + 'creators/claim',
        { ...wire.creators.claim.request, creatorUid: uid },
        bearer(actor),
      )
    ).assignment;
  // Only for synthetic UIDs in tests that start after import. A real discovery
  // would skew the dispatch and billing counters those tests measure.
  const claimFixture = async (actor, creatorUid) => {
    assert.equal(process.env.MATRIX_COLLECTION_PROVIDER, 'mock');
    assert.equal(actor.organizationId, org);
    const { platform, source } = wire.creators.claim.request;
    await db.$transaction(async (tx) => {
      await domain('devices/lock').lockOrganization(tx, org);
      const added = await domain('collection/creators').remember(
        tx,
        actor,
        { platform, creatorUid },
        source,
        'v7:mock:fixture:' + creatorUid,
        { kind: 'UID', value: creatorUid },
      );
      assert.equal(added, true);
    });
    return claim(actor, creatorUid);
  };
  const test = {
    base,
    peer,
    db,
    lab,
    origin,
    password,
    operator,
    request,
    expect,
    admin,
    change,
    pair,
    enroll,
    claim,
    claimFixture,
    prefix,
    accountId,
  };
  return test;
}

export async function verifyRegressions(args) {
  const test = await stationLab(args);
  const failed = [];
  for (const [name, fn] of [
    ['S7-01', disabled],
    ['S7-03', issue],
    ['S7-04', handoff],
    ['S7-02', readers],
  ]) {
    try {
      await fn(test);
      console.log(name, 'PASS');
    } catch (error) {
      failed.push(name);
      console.error(
        name,
        'FAIL',
        error.name,
        error.code ?? '',
        error.stack
          .split('\n')
          .filter((l) => l.includes('matrix-workstation.s7.mjs:'))
          .slice(0, 2)
          .join(' '),
      );
    }
  }
  assert.equal(failed.length, 0, failed.join(', '));
}

async function disabled({
  admin,
  enroll,
  change,
  pair,
  base,
  origin,
  password,
  db,
  operator,
  expect,
  prefix,
}) {
  const d = device('原机重申请');
  const a = await enroll(d);
  const workstationId = a.workstationId;
  await change('unbind', { workstationId, revision: '0' });
  const identity = { ...d.identity, requestId: randomUUID() };
  const apply = { ...identity, deviceName: '原机待批' };
  const pending = await pair('apply', apply);
  assert.equal(pending.state, 'PENDING');
  await admin('browser-admin');
  const next = spawn(
    process.execPath,
    [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', new URL(origin).port],
    {
      cwd: fileURLToPath(new URL('../apps/frontend', import.meta.url)),
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
        NOT_SECURED: 'true',
        FRONTEND_URL: origin,
        NEXT_PUBLIC_BACKEND_URL: base,
        BACKEND_INTERNAL_URL: base,
      },
      stdio: 'ignore',
    },
  );
  let browser;
  try {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(origin + '/auth/login')).ok) break;
      } catch {}
      if (i > 80) throw Error('Next startup');
      await wait(160);
    }
    browser = await require('playwright').chromium.launch({
      executablePath: '/usr/bin/chromium',
      headless: true,
    });
    const page = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    });
    page.setDefaultTimeout(9000);
    await page.route('**/*', (r) =>
      [base, origin].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort(),
    );
    const click = (label) => page.getByRole('button', { name: label, exact: true }).click();
    await page.goto(origin + '/auth/login', { waitUntil: 'networkidle' });
    await page.locator('input[type=email]').fill('browser-admin@example.test');
    await page.locator('input[type=password]').fill(password);
    await page.locator('button[type=submit]').click();
    await page.waitForURL('**/overview');
    await page
      .getByRole('navigation', { name: '工作区', exact: true })
      .getByRole('link', { name: '工作站管理', exact: true })
      .click();
    await page.getByLabel('现场核对码').waitFor();
    await click('禁用');
    await click('确认禁用');
    await page.getByRole('button', { name: '解禁' }).waitFor();
    const result = await pair('status', identity);
    const duplicate = await pair('apply', apply);
    const view = (await expect(list, undefined, operator)).applications.find(
      (row) => row.requestId === identity.requestId,
    );
    const approvals = await page.getByRole('button', { name: '批准', exact: true }).count();
    const codes = await page.getByLabel('现场核对码').count();
    console.log(
      'S7-01 status',
      result.state,
      'code shown',
      !!result.code,
      'approval controls',
      approvals,
      'code fields',
      codes,
    );
    for (const code of [pending.code, pending.code === '000000' ? '000001' : '000000']) {
      const refused = await change('approve', { requestId: identity.requestId, code }, 403);
      assert.equal(refused.code, 'STATION_DENIED', '禁用优先，不能引导重复核对码');
    }
    await pair('challenge', { ...identity, loginId: randomUUID() }, 403);
    assert.equal(
      await db.matrixStationAudit.count({
        where: { requestId: identity.requestId, action: 'approve' },
      }),
      0,
    );
    assert.equal(result.state, 'DISABLED');
    assert.equal(result.code, null);
    assert.equal(result.expiresAt, null);
    assert.deepEqual(duplicate, result);
    assert.equal(view.previousWorkstationId, workstationId);
    assert.equal(view.state, 'DISABLED');
    assert.equal(approvals + codes, 0);
    await page.getByText('原工作站已禁用，解禁后才能审批。', { exact: true }).waitFor();
    if (process.argv.includes('--evidence')) {
      await page.screenshot({
        path: fileURLToPath(
          new URL('../../artifacts/PM-20261229-034/s7-disabled.png', import.meta.url),
        ),
      });
    }
    await click('解禁');
    await click('确认解禁');
    await page.getByLabel('现场核对码').waitFor();
    assert.equal((await pair('status', d.identity)).state, 'UNBOUND');
    const restored = await pair('status', identity);
    assert.equal(restored.state, 'PENDING');
    assert.ok(restored.code === pending.code);
    await expect(prefix + 'heartbeat', v, bearer(a), 403);
    // A second admin disables the device while this tab still has the old form.
    const previous = (await expect(list, undefined, operator)).stations.find(
      (s) => s.workstationId === workstationId,
    );
    await change('disable', { workstationId, revision: previous.revision });
    await page.getByLabel('现场核对码').fill(restored.code === '000000' ? '000001' : '000000');
    await click('批准');
    await page.getByText('原工作站已禁用，本次批准未生效。', { exact: true }).waitFor();
    await page.getByText('原工作站已禁用，解禁后才能审批。', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('现场核对码').count(), 0);
    await click('解禁');
    await click('确认解禁');
    await page.getByLabel('现场核对码').fill(restored.code);
    await click('批准');
    await page.getByText('批准已完成。', { exact: true }).waitFor();
    assert.equal((await pair('status', identity)).state, 'APPROVED');
    assert.equal(
      await db.matrixStationAudit.count({
        where: { requestId: identity.requestId, action: 'approve' },
      }),
      1,
    );
  } finally {
    await browser?.close();
    next.kill();
  }
}

async function issue({ accountId, db, request, expect, enroll, claimFixture }) {
  const a = await enroll(device('发令 A')),
    b = await enroll(device('发令 B'));
  const assigned = async (actor, uid, id) => {
    const job = await claimFixture(actor, uid);
    return {
      ...wire.assigned.authorize.request,
      assignmentId: job.assignmentId,
      params: { platform: 'douyin', creatorUid: uid },
      requestId: id,
    };
  };
  const first = await assigned(a, '00410001', 'first');
  const second = await assigned(b, '00410002', 'second');
  const discovery = (name) => ({
    ...wire.discovery.authorize.request,
    requestId: name,
    params: { platform: 'douyin', query: name },
  });
  const path = api + 'collection/authorize';
  const grant = async (actor, body) =>
    assert.equal((await expect(path, body, bearer(actor), 201)).decision, 'GRANTED');
  const retry = [];
  const amounts = async () =>
    db.matrixSourceAttempt.aggregate({
      _count: true,
      _sum: { actual: true, reserved: true, occupied: true },
    });
  async function limited(actor, body, label) {
    const before = await amounts();
    const r = await request(path, body, bearer(actor));

    assert.equal(r.status, 429);
    assert.deepEqual(r.data, { version: 1, code: 'RATE_LIMITED' });
    assert.deepEqual(await amounts(), before);
    assert.equal(
      (await expect(api + 'collection/requests/' + body.requestId, undefined, bearer(actor), 404))
        .code,
      'NOT_FOUND',
    );
    const seconds = r.headers.get('retry-after');
    console.log('S7-03', label, r.status, 'Retry-After', seconds, 'attempts', before._count);
    retry.push(seconds);
  }
  await grant(a, first);
  await limited(b, second, 'endpoint');
  await grant(b, discovery('independent'));
  await wait(Math.max(1150, Number(retry[0]) * 1000 + 100));
  await grant(b, second);
  await db.matrixSourceAccount.update({
    where: { id: accountId },
    data: { accountRate: 1, endpointRate: 10 },
  });
  const shared = discovery('shared');
  await limited(a, shared, 'account');
  await wait(Math.max(1150, Number(retry[1]) * 1000 + 100));
  await grant(a, shared);
  assert.equal((await amounts())._count, 4);
  // Force the SQL sliding-window check to carry the limit without a Redis ticket denial.
  // Avoid docker exec per key: the actual one-second window must still be open.
  assert.match(process.env.REDIS_URL, /^redis:\/\/127\.0\.0\.1:\d+$/);
  const redis = new (require('ioredis').Redis)(process.env.REDIS_URL);
  try {
    const keys = await redis.keys('matrix:collection:{' + accountId + '}:*');
    if (keys.length) await redis.del(...keys);
    const attempt = await db.matrixSourceAttempt.findFirstOrThrow({
      where: { accountId, requestId: 'shared' },
    });
    const age = Date.now() - attempt.createdAt.getTime();
    console.log('S7-03 last committed request age (ms)', age);
    assert.ok(age >= 0 && age < 1000);
    await limited(a, discovery('sql-window'), 'committed window');
  } finally {
    redis.disconnect();
  }
  const until = new Date(Date.now() + 5600);
  await db.matrixSourceAlert.create({
    data: { accountId, scope: 'account', blocking: true, reason: '429', until },
  });
  await limited(a, discovery('held'), 'active account hold');
  await db.matrixSourceAlert.create({
    data: {
      accountId,
      scope: shared.endpoint,
      blocking: true,
      reason: '429',
      until: new Date(Date.now() + 8400),
    },
  });
  await limited(a, discovery('both-limits'), 'later endpoint deadline');
  await db.matrixSourceAlert.updateMany({
    where: { accountId, reason: '429' },
    data: { resolvedAt: new Date() },
  });
  assert.ok(Number(retry[4]) >= 8 && Number(retry[4]) <= 9);
  assert.deepEqual(retry.slice(0, 3), ['1', '1', '1']);
  assert.match(retry[3], /^[1-9]\d*$/);
  assert.ok(Number(retry[3]) >= 5 && Number(retry[3]) <= 6);
}

async function handoff({ base, peer, enroll, claimFixture, prefix, expect, db, accountId, lab }) {
  const a = await enroll(device('流 A')),
    b = await enroll(device('流 B'));
  const opened = [];
  async function connect(root, actor) {
    const s = await events(root + prefix + 'events', actor);
    opened.push(s);
    return s;
  }
  try {
    const seen = async () =>
      (
        await db.matrixWorkstation.findUniqueOrThrow({
          where: { id: a.workstationId },
        })
      ).lastSeenAt.getTime();
    const initial = await seen();
    const start = await connect(base, a);
    const x = await connect(base, a);
    assert.equal(await start.frame(), null);
    const y = await connect(peer, a),
      other = await connect(peer, b);
    await claimFixture(a, '002201');
    const packets = await Promise.all([x.frame(), y.frame()]);
    console.log('S7-04 same session packets X/Y', packets.map((p) => Number(!!p)).join('/'));
    assert.equal(packets[0], null);
    assert.match(packets[1], /event: change/);
    const packet = JSON.parse(packets[1].split('data: ')[1]);
    assert.deepEqual(packet, {
      version: 1,
      scope: 'assignments',
      revision: '1',
    });
    await db.matrixSourceAccount.update({
      where: { id: accountId },
      data: { keyVersion: 'updated' },
    });
    const metadata = await Promise.all([y.change(), other.change()]);
    assert.deepEqual(
      metadata.map((m) => [m.scope, m.revision]),
      [
        ['eligibility', '2'],
        ['eligibility', '1'],
      ],
    );
    assert.equal(
      (await expect(prefix + 'sync', { ...v, recovery: true }, bearer(a))).recovery.keyVersion,
      'updated',
    );
    if (process.argv.includes('--cadence')) {
      assert.equal(await y.frame(), ': keepalive');
      assert.equal(await other.frame(), ': keepalive');
      console.log('S7-04 keepalive verified after lease renewal');
    }
    assert.equal(await seen(), initial);
    const back = await connect(base, a);
    await claimFixture(a, '002202');
    assert.equal(await y.frame(), null);
    const frame = await back.change();
    assert.equal(frame.scope, 'assignments');
    assert.equal((await expect(prefix + 'assignments', v, bearer(a))).revision, frame.revision);
    await expect(prefix + 'logout', v, bearer(a), 200, peer);
    assert.equal(await back.frame(), null);
    await expect(prefix + 'assignments', v, bearer(a), 401);
    await claimFixture(b, '002203');
    assert.equal((await other.change()).scope, 'assignments');
    other.stop();
    await claimFixture(b, '002204');
    const heartbeat = await expect(prefix + 'heartbeat', v, bearer(b));
    const assignments = await expect(prefix + 'assignments', v, bearer(b));
    assert.equal(assignments.revision, heartbeat.revision);
    assert.equal(assignments.assignments.length, 2);
    const reconnected = await connect(base, b);
    await claimFixture(b, '002205');
    assert.equal((await reconnected.change()).scope, 'assignments');
    const leases = lab.redis('KEYS', 'matrix:station:stream:*').split('\n').filter(Boolean);
    assert.equal(leases.length, 1);
    assert.ok(Number(lab.redis('PTTL', leases[0])) > 0);
    lab.redis('DEL', leases[0]);
    assert.equal(await reconnected.frame(), null);
    const afterLoss = await connect(peer, b);
    await claimFixture(b, '002206');
    assert.equal((await afterLoss.change()).scope, 'assignments');
    assert.equal((await expect(prefix + 'assignments', v, bearer(b))).assignments.length, 4);
    console.log(
      'S7-04 X→Y→X metadata only, logout, disconnect, missed revision and cache loss recovery OK',
    );
  } finally {
    for (const s of opened) s.stop();
  }
}

async function readers({ admin, db, request, peer, base }) {
  const outside = await db.organization.create({ data: { name: '读隔离' } });
  const alice = await admin('alice'),
    bob = await admin('bob'),
    carol = await admin('carol'),
    other = await admin('elsewhere', outside.id);
  const read = (who, root = base) => request(list, undefined, who, root);
  let successes = 0;
  for (let i = 0; i < 45; i++)
    for (const who of [alice, bob]) if ((await read(who)).status === 200) successes++;
  const third = await read(carol, peer);
  console.log('S7-02 first two success', successes, 'of 90; fresh third admin', third.status);
  assert.equal(successes, 90);
  assert.equal(third.status, 200);
  for (let i = 0; i < 45; i++) assert.equal((await read(alice, peer)).status, 200);
  const denied = await read(alice);
  assert.equal(denied.status, 429);
  assert.ok(Number(denied.headers.get('retry-after')) > 0);
  const allowedAfter = Date.now() + 1000 * Number(denied.headers.get('retry-after'));
  assert.equal((await read(bob)).status, 200);
  assert.equal((await read(other)).data.stations.length, 0);
  for (let i = 0; i < 90; i++)
    assert.equal((await read({ 'x-forwarded-for': '192.0.2.' + i })).status, 403);
  assert.equal((await read({})).status, 429);
  assert.equal((await read(carol)).status, 200);
  if (process.argv.includes('--cadence')) {
    const users = [];
    for (let i = 0; i < 23; i++) users.push(await admin('cadence-' + i));
    const start = Date.now();
    for (let round = 0; round < 4; round++) {
      await wait(Math.max(0, start + round * 15000 - Date.now()));
      const responses = await Promise.all(users.map((who, i) => read(who, i % 2 ? peer : base)));
      console.log(
        'S7-02 cadence',
        round + 1,
        'successful',
        responses.filter((r) => r.status === 200).length,
      );
      assert.ok(responses.every((r) => r.status === 200));
    }
    await wait(Math.max(0, allowedAfter + 200 - Date.now()));
    assert.equal((await read(alice, peer)).status, 200);
    console.log('S7-02 blocked admin recovered after Retry-After');
  }
  console.log('S7-02 per-admin 90 then 429, anonymous 90 then 429, neighbours unaffected');
}
