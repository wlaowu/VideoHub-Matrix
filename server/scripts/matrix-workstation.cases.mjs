import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import { station } from './matrix-collection.fixture.mjs';

const require = createRequire(import.meta.url);
const { AuthService } = require('../apps/backend/dist/libraries/helpers/src/auth/auth.service');
const v = { version: 1 };
const org = station.organizationId;
export function device(deviceName) {
  const keys = generateKeyPairSync('ed25519');
  const identity = {
    ...v,
    organizationId: org,
    requestId: randomUUID(),
    publicKey: keys.publicKey.export({ format: 'jwk' }).x,
  };
  const proof = (challenge) => {
    const { loginId, nonce } = challenge;
    const payload = [
      'VideoHub-Matrix/workstation/v1',
      org,
      identity.requestId,
      identity.publicKey,
      loginId,
      nonce,
    ].join('\n');
    return {
      ...identity,
      loginId,
      nonce,
      signature: sign(null, Buffer.from(payload), keys.privateKey).toString('base64url'),
    };
  };
  return {
    identity,
    apply: { ...identity, deviceName },
    proof,
    signModel: (payload) => sign(null, Buffer.from(payload), keys.privateKey).toString('base64url'),
  };
}
const bearer = (actor) => ({ authorization: 'Bearer ' + actor.accessToken });
export async function events(url, actor) {
  const controller = new AbortController();
  const r = await fetch(url, {
    headers: { ...bearer(actor), accept: 'text/event-stream' },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
  });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/event-stream/);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  const frame = async () => {
    while (!buffer.includes('\n\n')) {
      const data = await reader.read();
      if (data.done) return null;
      buffer += data.value;
    }
    const i = buffer.indexOf('\n\n');
    const head = buffer.slice(0, i);
    buffer = buffer.slice(i + 2);
    return head;
  };
  assert.ok((await frame()).startsWith(':'));
  return {
    stop: () => controller.abort(),
    frame,
    async change() {
      const line = await frame();
      assert.ok(line?.startsWith('event: change\ndata: '));
      const value = JSON.parse(line.split('data: ')[1]);
      assert.deepEqual(Object.keys(value).sort(), ['revision', 'scope', 'version']);
      assert.equal(value.version, 1);
      return value;
    },
  };
}

export async function cases({ base, prefix, db, post, app, lab }) {
  const path = '/matrix/workstations';
  const origin = process.env.FRONTEND_URL;
  const password = randomBytes(16).toString('hex');
  const enrollment = (d, status) => post(prefix + 'pairing/apply', d.apply, status);
  const status = (d, expected) => post(prefix + 'pairing/status', d.identity, expected);
  const challenge = (d, loginId = randomUUID(), expected) =>
    post(prefix + 'pairing/challenge', { ...d.identity, loginId }, expected);
  const prove = (d, c, expected) => post(prefix + 'pairing/complete', d.proof(c), expected);
  const auth = (actor, action, expected = 200, body = v) =>
    post(prefix + action, body, expected, bearer(actor));
  const other = await db.organization.create({ data: { name: 'B' } });
  const create = async (name, organizationId, role) => {
    const email = name + '@example.test';
    await db.user.create({
      data: {
        email,
        providerName: 'LOCAL',
        password: AuthService.hashPassword(password),
        activated: true,
        timezone: 0,
        organizations: { create: { role, organizationId, matrixOperator: role === 'USER' } },
      },
    });
    const r = await fetch(base + '/auth/login', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'x-matrix-csrf': '1' },
      body: JSON.stringify({ provider: 'LOCAL', email, password }),
    });
    assert.equal(r.status, 200);
    const cookie = r.headers
      .getSetCookie()
      .find((s) => s.startsWith('auth='))
      .split(';')[0];
    return { cookie, origin, 'x-matrix-csrf': '1' };
  };
  const admin = await create('admin', org, 'ADMIN');
  const remote = await create('remote', other.id, 'SUPERADMIN');
  const user = await create('operator', org, 'USER');
  const list = async (headers = admin, expected = 200) => {
    const res = await fetch(base + path, { headers });
    assert.equal(res.status, expected);
    return res.json();
  };
  const action = (name, body, expected = 200, headers = admin) =>
    post(path + '/' + name, body, expected, headers);
  const decide = (p, expected, headers) =>
    action('approve', { requestId: p.requestId, code: p.code }, expected, headers);
  const row = async (id) => (await list()).stations.find((s) => s.workstationId === id);
  const edit = async (name, id, expected) =>
    action(name, { workstationId: id, revision: (await row(id)).revision }, expected);
  const A = device('制片 A'),
    B = device('制片 B');
  const [pa, copy] = await Promise.all([enrollment(A), enrollment(A)]);
  assert.ok(pa.code === copy.code && pa.expiresAt === copy.expiresAt);
  assert.ok(
    (await enrollment({ ...A, apply: { ...A.apply, deviceName: '改名' } })).code === pa.code,
  );
  const pb = await enrollment(B);
  assert.equal((await list()).applications.length, 3);
  assert.equal((await list(remote)).applications.length, 0);
  await list(user, 403);
  await decide(pa, 403, user);
  await decide(pa, 403, remote);
  await decide(pa, 403, { ...admin, origin: 'https://invalid.test' });
  await decide(pa, 403, { ...admin, 'x-matrix-csrf': '0' });
  await decide({ ...pa, code: pa.code === '000000' ? '000001' : '000000' }, 403);
  await post(prefix + 'pairing/apply', { ...A.apply, requestId: randomUUID() }, 409);
  await post(prefix + 'pairing/status', { ...A.identity, organizationId: other.id }, 403);
  await post(prefix + 'pairing/status', { ...A.identity, publicKey: B.identity.publicKey }, 403);
  await post(prefix + 'register', v, 403, admin);
  await post(prefix + 'heartbeat', v, 403, admin);
  const unapproved = await fetch(base + prefix + 'events', {
    headers: { ...admin, accept: 'text/event-stream' },
  });
  assert.equal(unapproved.status, 403);
  assert.ok(!JSON.stringify(await list()).includes('"code":'));
  await action('reject', { requestId: station.pairing.apply.request.requestId });
  assert.equal(
    (await post(prefix + 'pairing/status', station.pairing.status.request)).state,
    'REJECTED',
  );
  const exp = device('超时');
  await enrollment(exp);
  await db.matrixPairing.update({
    where: { requestId: exp.identity.requestId },
    data: { expiresAt: new Date(0) },
  });
  assert.equal((await status(exp)).state, 'EXPIRED');
  await challenge(exp, undefined, 403);
  const [approval, replay] = await Promise.all([decide(pa), decide(pa)]);
  assert.equal(approval.workstationId, replay.workstationId);
  assert.equal((await status(A)).state, 'APPROVED');
  assert.equal((await status(A)).code, null);
  await decide(pb);
  console.log(
    'PASS 申请并发与改名、过期、拒绝、审批丢包、现场码、管理员/运营、跨矩阵、写保护、管理身份不代设备',
  );
  const old = await challenge(A);
  const replace = await challenge(A, old.loginId);
  await prove(A, old, 409);
  await post(
    prefix + 'pairing/complete',
    { ...A.proof(replace), signature: B.proof(replace).signature },
    403,
  );
  const late = await challenge(A);
  const first = await prove(A, replace);
  await prove(A, replace, 409);
  await prove(A, late, 409);
  assert.equal((await status(A)).state, 'BOUND');
  const restored = await prove(A, await challenge(A, replace.loginId));
  assert.equal(first.sessionId, restored.sessionId);
  assert.equal(first.workstationId, restored.workstationId);
  assert.equal(first.expiresAt, restored.expiresAt);
  const login = await challenge(A);
  const a = await prove(A, login);
  await challenge(A, replace.loginId, 409);
  await auth(restored, 'logout', 401);
  await auth(restored, 'register', 401);
  assert.equal((await auth(a, 'register')).sessionId, a.sessionId);
  const b = await prove(B, await challenge(B));
  const id = a.workstationId,
    second = b.workstationId;
  const seen = async () =>
    (await db.matrixWorkstation.findUnique({ where: { id } })).lastSeenAt.getTime();
  const before = await seen();
  await auth(a, 'sync');
  await auth(a, 'assignments');
  assert.equal(await seen(), before);
  const beat = await auth(a, 'heartbeat');
  assert.ok((await seen()) > before);
  assert.equal(beat.offlineAfterSeconds, 90);
  assert.equal(beat.sessionId, a.sessionId);
  assert.match(beat.revision, /^\d+$/);
  assert.ok((await row(id)).online);
  await auth(a, 'sync', 403, { ...v, recovery: true });
  const accountId = randomUUID();
  await db.matrixSourceAccount.create({
    data: {
      id: accountId,
      keyVersion: 'test-v1',
      accountRate: 100,
      endpointRate: 100,
      paused: false,
      upper: 100n,
      price: 10n,
      balance: 10000n,
      policies: { create: { organizationId: org, version: 'p1', batchId: 'batch' } },
    },
  });
  await auth(a, 'sync', 200, { ...v, recovery: true });
  console.log(
    'PASS 签名、挑战替换、并发登录围栏、丢包恢复同会话、旧会话退出、正式 sync 不刷新在线时间、策略缺失拒绝',
  );
  const {
    MatrixDevices,
  } = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/devices');
  const devices = app.get(MatrixDevices);
  const { platform, creatorUid } = station.assignment;
  const lookup = () =>
    post(
      '/api/account/v1/creators/lookup',
      { version: 1, creators: [{ platform, creatorUid }] },
      200,
      bearer(a),
    );
  assert.equal((await lookup()).creators[0].state, 'NEW');
  const key = { platform, creatorUid };
  const original = await devices.assign(org, key, id);
  const keep = await devices.assign(org, { ...key, creatorUid: '007' }, id);
  const current = await auth(a, 'assignments');
  assert.equal(current.assignments.length, 2);
  assert.ok(current.assignments.find((item) => item.creatorUid === creatorUid));
  const previous = await events(base + prefix + 'events', a);
  const stream = await events(base + prefix + 'events', a);
  assert.equal(await previous.frame(), null);
  const destination = await events(base + prefix + 'events', b);
  const move = {
    workstationId: id,
    assignmentId: original.assignmentId,
    targetWorkstationId: second,
  };
  try {
    assert.equal((await lookup()).creators[0].state, 'OWNED_HERE');
    const {
      MatrixPairingService,
    } = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/devices');
    const actor = await app.get(MatrixPairingService).authenticate(bearer(a).authorization);
    await assert.rejects(
      devices.withDevice(actor, async (tx) => {
        await devices.claimLocked(tx, org, { ...key, creatorUid: '777' }, id);
        throw Error('rollback after assignment');
      }),
      /rollback after assignment/,
    );
    await wait(1100);
    assert.deepEqual(await auth(a, 'assignments'), current);
    await action('transfer', move, 403, remote);
    await action('transfer', { ...move, assignmentId: 'gone' }, 409);
    const transferred = await action('transfer', move);
    assert.notEqual(transferred.assignmentId, original.assignmentId);
    assert.equal((await lookup()).creators[0].state, 'OWNED_ELSEWHERE');
    await action('transfer', move, 409);
    const [from, to] = await Promise.all([stream.change(), destination.change()]);
    assert.equal(from.scope, 'assignments');
    assert.equal(to.scope, 'assignments');
    assert.equal(BigInt(from.revision), BigInt(current.revision) + 1n);
    assert.equal((await auth(a, 'assignments')).revision, from.revision);
    await auth(a, 'sync', 409, { ...v, assignmentId: original.assignmentId });
    await auth(a, 'sync', 200, { ...v, assignmentId: keep.assignmentId });
    await auth(b, 'sync', 200, { ...v, assignmentId: transferred.assignmentId });
    await db.matrixSourceAccount.update({ where: { id: accountId }, data: { paused: true } });
    assert.equal((await stream.change()).scope, 'eligibility');
    assert.equal(
      (await auth(a, 'sync', 200, { ...v, recovery: true })).recovery.holds[0].reason,
      'POLICY',
    );
  } finally {
    stream.stop();
    destination.stop();
  }
  const offlineAt = new Date(Date.now() - 91000);
  await db.matrixWorkstation.update({ where: { id: second }, data: { lastSeenAt: offlineAt } });
  const onB = (await auth(b, 'assignments')).assignments[0];
  await auth(b, 'sync', 200, { ...v, recovery: true });
  assert.equal((await row(second)).online, false);
  assert.equal((await row(second)).lastSeenAt, offlineAt.toISOString());
  const returned = await action('transfer', {
    workstationId: second,
    assignmentId: onB.assignmentId,
    targetWorkstationId: id,
  });
  assert.notEqual(returned.assignmentId, original.assignmentId);
  assert.equal((await auth(b, 'assignments')).assignments.length, 0);
  const next = await auth(a, 'heartbeat');
  assert.ok(BigInt(next.revision) > BigInt(current.revision));
  assert.equal((await auth(a, 'assignments')).assignments.length, 2);
  await auth(a, 'sync', 409, { ...v, assignmentId: original.assignmentId });
  console.log(
    'PASS 双站 SSE、提交后双方可见、策略变化、拒绝无版本推进、断流补查、A→B→A、长 UID、旧分配拒绝',
  );
  await verifyLifecycle({
    A,
    B,
    a,
    b,
    id,
    second,
    challenge,
    prove,
    status,
    auth,
    edit,
    row,
    list,
    action,
    decide,
    enrollment,
    base,
    prefix,
    db,
    lab,
    admin,
  });
  const D = device('制片 A');
  const approvedD = await decide(await enrollment(D));
  assert.notEqual(approvedD.workstationId, id);
  await assert.rejects(
    devices.assign(org, { platform, creatorUid: '876' }, approvedD.workstationId),
    { status: 403 },
  );
  const [left, right] = await Promise.all([challenge(D), challenge(D)]);
  const concurrent = await Promise.allSettled([prove(D, left), prove(D, right)]);
  assert.equal(concurrent.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(concurrent.find((x) => x.status === 'rejected').reason.actual, 409);
  const d = concurrent.find((x) => x.status === 'fulfilled').value;
  assert.equal((await auth(d, 'assignments')).assignments.length, 0);
  await devices.revoke(org, d.workstationId);
  assert.equal((await status(D)).state, 'UNBOUND');
  await auth(d, 'sync', 403);
  await challenge(D, undefined, 403);
  console.log(
    'PASS 原设备服务、未绑定不分配、同名不继承、并发只一次、事务回滚、断流前替换、离线保留及业务身份',
  );
  const E = device('重启演练');
  const approvalE = await decide(await enrollment(E));
  const pendingLogin = await challenge(E);
  const lost = await prove(E, pendingLogin);
  const restart = async () => {
    assert.equal((await status(E)).state, 'BOUND');
    const recovered = await prove(E, await challenge(E, pendingLogin.loginId));
    assert.equal(recovered.sessionId, lost.sessionId);
    assert.equal(recovered.workstationId, approvalE.workstationId);
    await auth(recovered, 'heartbeat');
    await auth(lost, 'heartbeat', 401);
    await prove(E, pendingLogin, 409);
    assert.equal((await status(D)).state, 'UNBOUND');
    console.log('PASS 重启根应用后按原申请及登录号恢复同一会话，旧令牌及旧挑战失效，解绑保留');
  };
  if (process.argv.includes('--browser')) {
    const { verifyWorkstations } = await import('./matrix-workstation.browser.mjs');
    await verifyWorkstations({
      base,
      password,
      enrollment,
      device,
      status,
      challenge,
      prove,
      devices,
      org,
      auth,
    });
  }
  return restart;
}

async function verifyLifecycle({
  A,
  B,
  a,
  b,
  id,
  second,
  challenge,
  prove,
  status,
  auth,
  edit,
  row,
  list,
  action,
  decide,
  enrollment,
  base,
  prefix,
  db,
  lab,
  admin,
}) {
  const stream = await events(base + prefix + 'events', a);
  const stale = await challenge(A);
  await edit('disable', id);
  assert.equal(await stream.frame(), null);
  await prove(A, stale, 403);
  await auth(a, 'heartbeat', 403);
  assert.equal((await status(A)).state, 'DISABLED');
  await enrollment({ ...A, apply: { ...A.apply, requestId: randomUUID() } }, 403);
  assert.ok((await row(id)).assignments.every((v) => v.releasedAt));
  await edit('enable', id);
  await prove(A, stale, 409);
  await auth(a, 'heartbeat', 401);
  const fresh = await prove(A, await challenge(A));
  assert.equal((await auth(fresh, 'assignments')).assignments.length, 0);
  const late = await challenge(A);
  await auth(fresh, 'logout');
  await prove(A, late, 409);
  const signed = await prove(A, await challenge(A));
  await edit('unbind', id);
  assert.equal((await status(A)).state, 'UNBOUND');
  await auth(signed, 'register', 403);
  await challenge(A, undefined, 403);
  const again = { ...A, identity: { ...A.identity, requestId: randomUUID() } };
  again.apply = { ...A.apply, ...again.identity };
  const reapply = await enrollment(again);
  const retained = (await list()).applications.find((item) => item.requestId === reapply.requestId);
  assert.equal(retained.previousWorkstationId, id);
  assert.ok(retained.lastDisabledAt);
  const approval = await decide(reapply);
  assert.equal(approval.workstationId, id);
  const pending = await challenge(again);
  const revision = (await row(id)).revision;
  await Promise.all([
    decide(reapply, undefined, admin).catch((e) => {
      if (e.actual !== 409) throw e;
    }),
    action('disable', { workstationId: id, revision }),
  ]);
  await prove(again, pending, 403);
  await edit('enable', id);
  await challenge(again, undefined, 403);
  assert.equal((await status(again)).state, 'UNBOUND');
  assert.ok((await list()).history.some((r) => r.action === 'transfer' && r.replacementId));
  const race = await challenge(B);
  await Promise.all([
    edit('disable', second),
    prove(B, race).catch((e) => {
      if (e.actual !== 403) throw e;
    }),
  ]);
  assert.equal((await status(B)).state, 'DISABLED');
  await edit('enable', second);
  const next = await prove(B, await challenge(B));
  const lapsed = await challenge(B);
  await db.matrixDeviceLogin.update({
    where: { loginId: lapsed.loginId },
    data: { expiresAt: new Date(0) },
  });
  await prove(B, lapsed, 409);
  await db.matrixWorkstation.update({
    where: { id: second },
    data: { sessionExpiresAt: new Date(0) },
  });
  await auth(next, 'heartbeat', 401);
  console.log(
    'PASS 禁用断流、审批与禁用、解禁、解绑、原机重新申请、旧挑战失效、过期会话、操作审计',
  );
  const active = await prove(B, await challenge(B));
  const C = device('同出口 C');
  await decide(await enrollment(C));
  const c = await prove(C, await challenge(C));
  let limited = false;
  for (let i = 0; i < 20; i++) {
    const r = await fetch(base + prefix + 'heartbeat', {
      method: 'POST',
      headers: {
        ...bearer(active),
        'content-type': 'application/json',
        'x-forwarded-for': '127.0.0.' + (i + 1),
      },
      body: JSON.stringify(v),
    });
    if (r.status === 429) {
      assert.ok(Number(r.headers.get('retry-after')) > 0);
      assert.equal((await r.json()).code, 'RATE_LIMITED');
      limited = true;
      break;
    }
    assert.equal(r.status, 200);
  }
  assert.ok(limited);
  await auth(c, 'heartbeat');
  await auth(active, 'assignments');
  await auth(active, 'sync');
  // More than the old shared 90/minute sync quota. One station's burst must
  // neither borrow its neighbour's allowance nor exhaust its own control plane.
  for (let i = 0; i < 48; i++) {
    await auth(c, 'sync');
    await auth(active, 'sync');
  }
  for (let i = 0; i < 12; i++) await auth(c, 'sync');
  assert.equal((await auth(c, 'sync', 429)).code, 'RATE_LIMITED');
  await auth(active, 'sync');
  await auth(c, 'assignments');
  const independent = await events(base + prefix + 'events', c);
  independent.stop();
  lab.redis('CLIENT', 'PAUSE', '2300', 'ALL');
  await auth(c, 'heartbeat', 503);
  await wait(1250);
  await auth(c, 'heartbeat');
  console.log('PASS 同出口限流隔离、Retry-After、Redis 中断安全拒绝及恢复');
}
