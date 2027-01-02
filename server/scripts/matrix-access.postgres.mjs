// Explicit local verification only. Never accept an existing database URL.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const require = createRequire(import.meta.url);
const fixture = require('../contracts/fixtures/workstation-v1.json');
const root = fileURLToPath(new URL('../', import.meta.url));
const secret = () => randomBytes(24).toString('hex');
const listen = createServer().listen(0, '127.0.0.1');
await once(listen, 'listening');
const origin = 'http://127.0.0.1:' + listen.address().port;
await new Promise((resolve) => listen.close(resolve));
const password = secret();
// Both direct invocations and the root task must use the same local daemon.
// Do not inherit contexts, remote credentials, TLS settings or proxy defaults.
const config = mkdtempSync(join(tmpdir(), 'matrix-docker-config-'));
function docker(...args) {
  return execFileSync('docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
    env: {
      PATH: process.env.PATH,
      DOCKER_CONFIG: config,
      ...(args[0] === 'run' ? { POSTGRES_PASSWORD: password } : {}),
    },
  }).trim();
}
let container;
function cleanup() {
  try {
    if (container) docker('stop', '-t', '1', container);
  } finally {
    rmSync(config, { recursive: true, force: true });
  }
}
process.once('SIGINT', () => process.exit(130));
process.once('SIGTERM', () => process.exit(143));
process.once('exit', cleanup);
let app;
try {
  const id = docker(
    'run',
    '--pull=never',
    '--rm',
    '-d',
    '--tmpfs',
    '/var/lib/postgresql/data',
    '-p',
    '127.0.0.1::5432',
    '-e',
    'POSTGRES_PASSWORD',
    '-e',
    'POSTGRES_DB=matrix_access',
    'postgres:16-alpine',
  );
  assert.match(id, /^[a-f0-9]{64}$/);
  container = id;
  const endpoint = docker('port', container, '5432/tcp');
  assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
  for (let i = 0; ; i++) {
    try {
      docker(
        'exec',
        container,
        'pg_isready',
        '-h',
        '127.0.0.1',
        '-U',
        'postgres',
        '-d',
        'matrix_access',
      );
      break;
    } catch (error) {
      if (i > 70) throw error;
      await delay(200);
    }
  }
  Object.assign(process.env, {
    DATABASE_URL: 'postgresql://postgres:' + password + '@' + endpoint + '/matrix_access',
    FRONTEND_URL: origin,
    JWT_SECRET: secret(),
    NOT_SECURED: 'true',
    REDIS_URL: 'redis://127.0.0.1:6379',
    TEMPORAL_ADDRESS: '127.0.0.1:7233',
    TEMPORAL_NAMESPACE: 'matrix-test',
  });
  execFileSync(
    process.execPath,
    [
      'node_modules/prisma/build/index.js',
      'db',
      'push',
      '--skip-generate',
      '--schema',
      'libraries/nestjs-libraries/src/database/prisma/schema.prisma',
    ],
    {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: process.env.DATABASE_URL,
        CHECKPOINT_DISABLE: '1',
      },
      stdio: 'pipe',
    },
  );
  const { Test } = require('@nestjs/testing');
  const dist = '../apps/backend/dist/';
  const api = dist + 'apps/backend/src/matrix/';
  const lib = dist + 'libraries/nestjs-libraries/src/';
  const { MatrixApiModule } = require(api + 'api.module.js');
  const { configureApi } = require(api + 'http.js');
  const { PrismaService } = require(lib + 'database/prisma/prisma.service.js');
  const { MatrixDevices } = require(lib + 'matrix/devices');
  const { MatrixSessions } = require(lib + 'matrix/session');
  const { MatrixChannels } = require(lib + 'matrix/channels');
  const { AuthService } = require(dist + 'libraries/helpers/src/auth/auth.service.js');
  const { expandPostsList, expandPosts } = require(dist +
    'libraries/helpers/src/utils/posts.list.minify.js');
  const module = await Test.createTestingModule({ imports: [MatrixApiModule] }).compile();
  app = module.createNestApplication();
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  const db = app.get(PrismaService);
  const devices = app.get(MatrixDevices);
  const sessions = app.get(MatrixSessions);
  const channels = app.get(MatrixChannels);
  const org = await db.organization.create({ data: { name: '演示矩阵' } });
  const other = await db.organization.create({ data: { name: '另一矩阵' } });
  const initial = secret(),
    replacement = secret();
  const seed = async (email, role, organizationId = org.id) =>
    db.user.create({
      data: {
        email,
        providerName: 'LOCAL',
        password: AuthService.hashPassword(initial),
        activated: true,
        timezone: 0,
        organizations: { create: { role, organizationId } },
      },
    });
  const call = async (path, cookie, body, status = 200, extra = {}) => {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Origin: origin,
        'X-Matrix-CSRF': '1',
        'Content-Type': 'application/json',
        ...(cookie ? { cookie } : {}),
        ...extra,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.status, status, path + ' returned ' + response.status);
    return response;
  };
  const get = async (path, cookie) => (await call(path, cookie)).json();
  const login = async (email, password = initial, status = 200) => {
    const result = await call('/auth/login', null, { email, password, provider: 'LOCAL' }, status);
    if (status === 200)
      return result.headers
        .getSetCookie()
        .find((v) => v.startsWith('auth='))
        .split(';')[0];
  };
  const actor = (cookie) => sessions.resolve(cookie.slice(5));
  await seed('admin@example.test', 'ADMIN');
  await seed('legacy@example.test', 'USER');
  await seed('other@example.test', 'ADMIN', other.id);
  await seed('first@example.test', 'SUPERADMIN');
  await seed('second@example.test', 'SUPERADMIN');
  await login('legacy@example.test', initial, 400);
  const supers = await Promise.all(['first', 'second'].map((u) => login(u + '@example.test')));
  assert.equal((await Promise.all(supers.map(actor))).filter(Boolean).length, 1);
  const admin = await login('admin@example.test');
  const another = await login('other@example.test');
  const create = async (cookie, email) =>
    (await call('/matrix/members', cookie, { email, initialPassword: initial }, 201)).json();
  const input = { email: 'first-op@example.test', initialPassword: initial };
  for (const headers of [{ 'X-Matrix-CSRF': '' }, { Origin: 'https://invalid.test' }])
    await call('/matrix/members', admin, input, 403, headers);
  await call('/matrix/members', admin, { ...input, organizationId: other.id }, 403);
  await call('/matrix/members', admin, { ...input, role: 'ADMIN' }, 403);
  const a = await create(admin, input.email);
  const b = await create(admin, 'second-op@example.test');
  const outsider = await create(another, 'other-op@example.test');
  await call('/matrix/members', admin, { ...input, email: input.email.toUpperCase() }, 409);
  assert.equal((await get('/matrix/members', admin)).length, 2);
  assert.equal(await db.matrixWorkstation.count(), 0);
  for (const m of [a, b]) {
    assert.deepEqual(Object.keys(m.user), ['email']);
    const cookie = await login(m.user.email);
    await call('/user/self', cookie, null, 403);
    await call('/posts/list', cookie, null, 403);
    await call(
      '/user/change-password',
      cookie,
      { currentPassword: initial, newPassword: initial },
      400,
    );
    await call('/user/change-password', cookie, {
      currentPassword: initial,
      newPassword: replacement,
    });
    await call('/user/self', cookie, null, 403);
    await login(m.user.email, initial, 400);
  }
  const ca = await login(a.user.email, replacement);
  const cb = await login(b.user.email, replacement);
  const alice = await actor(ca),
    bob = await actor(cb);
  await call('/matrix/members', ca, input, 403);
  assert.equal('sessionId' in (await get('/user/self', ca)), false);
  console.log('PASS · 管理员建号、唯一超管会话、首次改密、组织和来源隔离');
  const proof = (internalId) => ({
    internalId,
    name: '演示频道 ' + internalId,
    scopesVerified: true,
    encryptedToken: 'fixture-access',
    encryptedRefreshToken: 'fixture-refresh',
    expiresAt: new Date(Date.now() + 3600000),
  });
  const bind = async (user, id) =>
    channels.confirmGrant(user, (await channels.beginGrant(user)).id, id, proof(id));
  const shared = await Promise.allSettled([bind(alice, 'shared'), bind(bob, 'shared')]);
  assert.equal(shared.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(shared.find((x) => x.status === 'rejected').reason.status, 409);
  const target = await bind(alice, 'UC-A');
  const retained = await bind(alice, 'UC-R');
  const grant = await channels.beginGrant(alice, target.id);
  await assert.rejects(channels.confirmGrant(alice, undefined, 'UC-A', proof('UC-A')), {
    status: 403,
  });
  await assert.rejects(
    channels.transfer(await actor(admin), { memberId: b.id, channelId: target.id }),
    { status: 403 },
  );
  await assert.rejects(channels.confirmGrant(bob, grant.id, 'UC-A', proof('UC-A')), {
    status: 403,
  });
  await assert.rejects(channels.confirmGrant(alice, grant.id, 'UC-R', proof('UC-R')), {
    status: 409,
  });
  await assert.rejects(
    channels.confirmGrant(alice, grant.id, 'UC-A', { ...proof('UC-A'), scopesVerified: false }),
    { status: 403 },
  );
  const expiration = await channels.beginGrant(alice);
  await db.matrixGrantRequest.update({
    where: { id: expiration.id },
    data: { expiresAt: new Date(0) },
  });
  await assert.rejects(channels.confirmGrant(alice, expiration.id, 'late', proof('late')), {
    status: 403,
  });
  const start = new Date(Date.now() + 86400000);
  for (const channel of [target, retained]) {
    await db.post.create({
      data: {
        integrationId: channel.id,
        organizationId: org.id,
        publishDate: start,
        content: channel.internalId,
        group: channel.id,
        tags: {
          create: { tag: { create: { orgId: org.id, name: channel.internalId, color: 'green' } } },
        },
      },
    });
    await db.notifications.create({
      data: {
        organizationId: org.id,
        matrixChannelId: channel.id,
        content: channel.internalId,
        createdAt: new Date(0),
      },
    });
  }
  await db.notifications.create({ data: { organizationId: org.id, content: 'admin only' } });
  const transfer = { channelId: target.id, memberId: b.id, revision: target.matrixRevision };
  await call('/matrix/channels/transfer', another, transfer, 409);
  await call('/matrix/channels/transfer', admin, { ...transfer, memberId: outsider.id }, 403);
  await call('/matrix/channels/transfer', ca, transfer, 403);
  const results = await Promise.all(
    [0, 1].map(() =>
      fetch(base + '/matrix/channels/transfer', {
        method: 'POST',
        headers: {
          cookie: admin,
          Origin: origin,
          'Content-Type': 'application/json',
          'X-Matrix-CSRF': '1',
        },
        body: JSON.stringify(transfer),
      }),
    ),
  );
  assert.deepEqual(results.map((v) => v.status).sort(), [201, 409]);
  const handoff = await results.find((v) => v.ok).json();
  assert.equal(handoff.matrixGrant, 'UNKNOWN');
  assert.equal(handoff.matrixOwnerId, b.id);
  assert.equal(await db.matrixChannelTransfer.count(), 1);
  assert.equal(await db.post.count(), 2);
  await assert.rejects(
    channels.confirmGrant(alice, grant.id, 'UC-A', { ...proof('UC-A'), encryptedToken: 'late' }),
    { status: 409 },
  );
  assert.equal(
    (await db.integration.findUnique({ where: { id: target.id } })).token,
    'fixture-access',
  );
  for (const [cookie, expected] of [
    [ca, 'UC-R'],
    [cb, 'UC-A'],
  ]) {
    const self = await get('/user/self', cookie);
    assert.ok(self.accessRevision > (cookie === ca ? alice : bob).accessRevision);
    const list = expandPostsList(
      await get('/posts/list?integrations=' + target.id + ',' + retained.id, cookie),
    );
    assert.equal(list.total, 1);
    assert.equal(list.posts[0].content, expected);
    const calendar = expandPosts(
      await get(
        '/posts?startDate=' +
          new Date().toISOString() +
          '&endDate=' +
          new Date(Date.now() + 172800000).toISOString(),
        cookie,
      ),
    );
    assert.deepEqual(
      calendar.posts.map((p) => p.content),
      [expected],
    );
    assert.deepEqual(
      (await get('/posts/tags', cookie)).tags.map((t) => t.name),
      [expected],
    );
    assert.equal((await get('/notifications', cookie)).total, 1);
    const notices = (await get('/notifications/list', cookie)).notifications;
    assert.deepEqual(
      notices.map((n) => n.content),
      [expected],
    );
    assert.equal(notices[0].unread, true);
    const visible = (await get('/integrations/list', cookie)).integrations;
    assert.ok(visible.every((ch) => !('token' in ch || 'refreshToken' in ch)));
    assert.deepEqual(
      visible.filter((ch) => ch.internalId !== 'shared').map((ch) => ch.internalId),
      [expected],
    );
  }
  assert.equal((await get('/notifications', admin)).total, 3);
  const verified = { internalId: 'UC-A', status: 'VERIFIED' };
  assert.equal(
    await channels.recheck(bob, target.id, handoff.matrixRevision, {
      ...verified,
      status: 'INVALID',
    }),
    false,
  );
  await assert.rejects(channels.recheck(bob, target.id, handoff.matrixRevision, verified), {
    status: 409,
  });
  const fresh = await channels.beginGrant(bob, target.id);
  const confirm = () => channels.confirmGrant(bob, fresh.id, 'UC-A', proof('UC-A'));
  const renewed = await confirm();
  assert.deepEqual(await confirm(), renewed);
  assert.equal(await channels.recheck(bob, target.id, renewed.matrixRevision, verified), true);
  await db.integration.update({ where: { id: target.id }, data: { matrixPaused: true } });
  assert.equal(await channels.recheck(bob, target.id, renewed.matrixRevision, verified), false);
  await call('/matrix/members/disable', admin, { memberId: b.id }, 201);
  await call('/user/self', cb, null, 403);
  await assert.rejects(channels.beginGrant(bob, target.id), { status: 403 });
  assert.equal(await db.post.count(), 2);
  console.log('PASS · 频道竞争、重复与迟到回调、交接、授权复核、计数与停用');
  const calendarChannel = await bind(await actor(ca), 'UC-WINDOW');
  const day = (offset) => new Date(start.getTime() + (365 + offset) * 86400000).toISOString();
  for (const [content, offset, intervalInDays] of [
    ['before', -1, 0],
    ['zero', 0, 0],
    ['negative', 2, -1],
    ['after', 3, -1],
    ['repeat', -2, 2],
    ['future', 3, 1],
    ['single', 1, null],
    ['not-owned', 0, 1],
    ['large', 1, 2147483647],
  ]) {
    await db.post.create({
      data: {
        integrationId: content === 'not-owned' ? target.id : calendarChannel.id,
        organizationId: org.id,
        publishDate: day(offset),
        group: content,
        content,
        intervalInDays,
      },
    });
  }
  const window = '/posts?startDate=' + day(0) + '&endDate=' + day(2);
  const readWindow = async (cookie) => expandPosts(await get(window, cookie)).posts;
  assert.deepEqual(
    (await readWindow(ca)).map((p) => [p.content, p.publishDate, p.intervalInDays]).sort(),
    [
      ['large', day(1), 2147483647],
      ['negative', day(2), null],
      ['repeat', day(0), 2],
      ['repeat', day(2), 2],
      ['single', day(1), null],
      ['zero', day(0), null],
    ],
  );
  assert.deepEqual(await readWindow(another), []);
  const listed = [];
  for (const page of [0, 1, 2]) {
    const list = expandPostsList(
      await get('/posts/list?integrations=' + calendarChannel.id + '&limit=2&page=' + page, ca),
    );
    assert.equal(list.total, 5);
    assert.equal(list.hasMore, page < 2);
    assert.ok(list.posts.every((post) => post.intervalInDays === null));
    listed.push(...list.posts.map((post) => post.content));
  }
  assert.deepEqual(listed, ['before', 'zero', 'single', 'negative', 'after']);
  console.log('PASS · 日历按权限和范围展开周期，非正间隔只展示原定时刻，列表总数与分页一致');
  // Only trusted adapters can supply a verified organization and identity.
  const register = (identity) => devices.register(org.id, identity);
  for (const invalid of [undefined, '', '  ', ' A ', 1]) {
    await assert.rejects(register(invalid), { status: 403 });
  }
  await assert.rejects(devices.register('missing', 'A'), { status: 403 });
  assert.equal(fixture.version, 1);
  const registerA = () => register(fixture.identityRef);
  const first = await registerA();
  await assert.rejects(devices.revoke(org.id, undefined), { status: 403 });
  await assert.rejects(devices.logout({ organizationId: org.id }), { status: 403 });
  const race = await Promise.allSettled([register('B'), register('C')]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 2, '不同工作站可并发登记');
  const second = race[0].value;
  assert.notEqual(second.workstationId, race[1].value.workstationId);
  const parallel = await Promise.all([registerA(), registerA()]);
  assert.ok(parallel.every((s) => s.workstationId === first.workstationId));
  const row = await db.matrixWorkstation.findUniqueOrThrow({ where: { id: first.workstationId } });
  const retry = parallel.find((s) => s.sessionId === row.sessionId);
  const stale = parallel.find((s) => s.sessionId !== row.sessionId);
  assert.ok(retry && stale);
  assert.equal(await db.matrixWorkstation.count({ where: { organizationId: org.id } }), 3);
  const remote = await devices.register(other.id, fixture.identityRef);
  assert.notEqual(remote.workstationId, first.workstationId);
  await assert.rejects(devices.disable(other.id, first.workstationId), { status: 403 });
  const { platform, creatorUid } = fixture.assignment;
  const key = { platform, creatorUid };
  const countBefore = await db.matrixAssignment.count();
  for (const creatorUid of [9007199254740992, '7.1234567890123E+18', '123e18', ' 0123 ']) {
    await assert.rejects(devices.assign(org.id, { ...key, creatorUid }, first.workstationId), {
      status: 403,
    });
  }
  assert.equal(await db.matrixAssignment.count(), countBefore);
  const assign = (station, previous) =>
    devices.assign(org.id, key, station.workstationId, previous);
  await assert.rejects(assign(remote), { status: 403 });
  const original = await assign(first);
  const afterAssignment = await db.matrixWorkstation.findUniqueOrThrow({
    where: { id: first.workstationId },
  });
  assert.ok(
    isDeepStrictEqual(afterAssignment, { ...row, revision: row.revision + 1n }),
    '分配成功只递增工作站版本，不改变会话或在线时间',
  );
  const read = (session, task) => devices.readAssignment(session, task.assignmentId);
  const deny = async (session, task, status) => {
    await assert.rejects(read(session, task), {
      status,
      response: fixture.errors.find((error) => error.status === status),
    });
    // Preserve the existing write API's uniform 403 and prove the callback never ran.
    let called = false;
    await assert.rejects(
      devices.withAssignment(session, task.assignmentId, async () => {
        called = true;
      }),
      { status: 403 },
    );
    assert.equal(called, false);
  };
  const expected = { assignmentId: original.assignmentId, ...key };
  assert.deepEqual(await read(retry, original), expected);
  assert.deepEqual(await read(retry, original), expected);
  const check = (session, task) =>
    devices.withAssignment(session, task.assignmentId, async (_, creator) => creator);
  await deny({ organizationId: org.id }, original, 403);
  await deny({ ...retry, organizationId: other.id }, original, 403);
  await deny({ ...retry, workstationId: remote.workstationId }, original, 403);
  await deny({ ...retry, sessionId: undefined }, original, 401);
  await deny(remote, original, 409);
  await deny(second, original, 409);
  await deny(retry, { assignmentId: 'unknown' }, 409);
  await deny(retry, { assignmentId: undefined }, 409);
  await deny(retry, { assignmentId: { equals: original.assignmentId } }, 409);
  await deny({ ...retry, sessionId: { not: null } }, original, 401);
  await deny(stale, original, 401);
  await deny(first, original, 401);
  const afterRead = await db.matrixWorkstation.findUniqueOrThrow({
    where: { id: retry.workstationId },
  });
  assert.ok(isDeepStrictEqual(afterRead, afterAssignment), '复核和拒绝均不改变工作站或会话');
  assert.deepEqual(
    await db.matrixAssignment.findUniqueOrThrow({ where: { id: original.id } }),
    original,
  );
  assert.deepEqual(await check(retry, original), key);
  const otherCreator = { ...key, creatorUid: '008' };
  const unaffected = await devices.assign(org.id, otherCreator, retry.workstationId);
  const moved = await assign(second, original.assignmentId);
  assert.equal(original.id, moved.id);
  assert.notEqual(original.assignmentId, moved.assignmentId);
  await deny(retry, original, 409);
  await deny(retry, moved, 409);
  assert.deepEqual(await check(retry, unaffected), otherCreator);
  assert.deepEqual(await read(second, moved), { assignmentId: moved.assignmentId, ...key });
  await assert.rejects(assign(retry, original.assignmentId), { status: 409 });
  await devices.logout(retry);
  await deny(retry, original, 401);
  const again = await registerA();
  const pending = await devices.assign(org.id, { ...key, creatorUid: '009' }, again.workstationId);
  assert.deepEqual(await read(again, pending), {
    assignmentId: pending.assignmentId,
    ...key,
    creatorUid: '009',
  });
  await devices.revoke(org.id, first.workstationId);
  await deny(again, pending, 403);
  const back = await registerA();
  await deny(back, pending, 409);
  assert.deepEqual(await check(second, moved), key);
  const retainedCreator = { ...key, creatorUid: '010' };
  const backTask = await devices.assign(org.id, retainedCreator, back.workstationId);
  assert.deepEqual(await check(back, backTask), retainedCreator);
  await devices.logout(back);
  await devices.logout(back);
  await deny(back, backTask, 401);
  const signedIn = await registerA();
  assert.equal(signedIn.workstationId, back.workstationId);
  await devices.logout(back);
  assert.deepEqual(await check(signedIn, backTask), retainedCreator);
  await db.organization.update({ where: { id: org.id }, data: { deletedAt: new Date() } });
  await assert.rejects(devices.logout(signedIn), { status: 403 });
  await assert.rejects(registerA(), { status: 403 });
  await deny(second, moved, 403);
  await assert.rejects(assign(signedIn, moved.assignmentId), { status: 403 });
  await assert.rejects(devices.revoke(org.id, second.workstationId), { status: 403 });
  await db.organization.update({ where: { id: org.id }, data: { deletedAt: null } });
  assert.deepEqual(await check(signedIn, backTask), retainedCreator);
  assert.deepEqual(await read(signedIn, backTask), {
    assignmentId: backTask.assignmentId,
    ...retainedCreator,
  });
  await devices.disable(org.id, signedIn.workstationId);
  await assert.rejects(registerA(), { status: 403 });
  await deny(signedIn, backTask, 403);
  await assert.rejects(assign(signedIn, moved.assignmentId), { status: 403 });
  await assert.rejects(devices.enable(other.id, signedIn.workstationId), { status: 403 });
  await assert.rejects(devices.revoke(org.id, signedIn.workstationId), { status: 403 });
  await assert.rejects(registerA(), { status: 403 });
  assert.deepEqual(await check(second, moved), key);
  await devices.enable(org.id, signedIn.workstationId);
  await deny(signedIn, backTask, 403);
  await assert.rejects(assign(signedIn, moved.assignmentId), { status: 403 });
  const restored = await registerA();
  assert.equal(restored.workstationId, signedIn.workstationId);
  await deny(restored, backTask, 409);
  const renewedTask = await devices.assign(
    org.id,
    retainedCreator,
    restored.workstationId,
    backTask.assignmentId,
  );
  assert.notEqual(renewedTask.assignmentId, backTask.assignmentId);
  await deny(restored, backTask, 409);
  assert.deepEqual(await read(restored, renewedTask), {
    assignmentId: renewedTask.assignmentId,
    ...retainedCreator,
  });
  assert.deepEqual(await check(restored, renewedTask), retainedCreator);
  await devices.revoke(org.id, restored.workstationId);
  await devices.disable(org.id, restored.workstationId);
  await assert.rejects(registerA(), { status: 403 });
  assert.deepEqual(await check(second, moved), key);
  console.log(
    'PASS · T01/T04/T05/T45 分项 · 并发登记、矩阵隔离、长 UID 重读、转派、解绑、持续禁用、退出与重新验证',
  );
  if (process.argv.includes('--scenarios')) {
    const { verifyScenarios } = await import('../../scripts/quality/scenarios.mjs');
    await verifyScenarios(db, devices);
    const { verifyRecovery } = await import('./matrix-recovery.postgres.mjs');
    await verifyRecovery(app, db, devices, org, other);
  }
  if (process.argv.includes('--browser')) {
    const { verifyWeb } = await import('./matrix-access.browser.mjs');
    await verifyWeb({ root, origin, base, initial, db, org });
  }
} finally {
  try {
    await app?.close();
  } finally {
    process.off('exit', cleanup);
    cleanup();
  }
}
