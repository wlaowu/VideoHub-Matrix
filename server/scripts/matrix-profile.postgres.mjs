// Explicit only: invoked by the disposable root-app runner, using its loopback mock provider.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { device as machine } from './matrix-workstation.cases.mjs';
import { device, keys } from './matrix-profile-r1.cases.mjs';
import { station, wire } from './matrix-collection.fixture.mjs';
const v = { version: 1 };
const bearer = (a) => ({ authorization: 'Bearer ' + a.accessToken });
const adminPath = '/matrix/workstations';
const sourcePath = '/api/account/v1/collection/';
export async function profileCases(lab) {
  const { expect, request, admin, operator, change, enroll, pair, prefix, db } = lab;
  const view = () => expect(adminPath, undefined, operator);
  const lookup = async (id) => (await view()).stations.find((s) => s.workstationId === id);
  const stationRow = (id) => db.matrixWorkstation.findUniqueOrThrow({ where: { id } });
  const self = (a, body = {}, status = 200) =>
    expect(prefix + 'profile', { ...v, ...body }, bearer(a), status);
  const apply = (d, name, extra = {}, status = 200) =>
    pair(
      'apply',
      {
        ...d.identity,
        deviceName: name,
        profile: { ...device, displayName: name, displayNameSource: 'USER', ...extra },
      },
      status,
    );
  const approve = (p, status) =>
    change('approve', { requestId: p.requestId, code: p.code }, status);
  const challenge = (d, loginId = randomUUID()) => pair('challenge', { ...d.identity, loginId });
  const complete = (d, c, status) => pair('complete', d.proof(c), status);
  const a = machine('旧申请'),
    b = machine('另一台');
  for (const invalid of ['\u200b', '机器\u202E01', '\u2060']) {
    assert.deepEqual(await apply(a, invalid, {}, 400), { ...v, code: 'INVALID_PROFILE' });
    assert.deepEqual(await pair('apply', { ...a.identity, deviceName: invalid }, 400), {
      ...v,
      code: 'INVALID_INPUT',
    });
    assert.deepEqual(await apply(a, '有效名称', { machineName: invalid }, 400), {
      ...v,
      code: 'INVALID_PROFILE',
    });
  }
  assert.equal(await db.matrixPairing.count(), 0);
  const emoji = machine('家庭');
  const ep = await apply(emoji, '家庭👨‍👩‍👧‍👦');
  await change('reject', { requestId: ep.requestId });
  console.log('PASS R1-NAME-01 旧/扩展申请与机器名非法拒绝、零落库，家庭 emoji 正常');
  const p = await apply(a, '剪辑Ａ');
  const q = await apply(b, '剪辑a');
  const pending = (await view()).applications.find((x) => x.requestId === p.requestId);
  assert.equal(pending.displayName, '剪辑Ａ');
  assert.equal(pending.machineName, null);
  assert.equal(pending.environment, 'development');
  assert.deepEqual(Object.keys(p).sort(), Object.keys(station.pairing.apply.response).sort());
  const { workstationId: id } = await approve(p);
  const before = await lookup(id);
  assert.ok(before.approvedAt);
  assert.equal(before.boundAt, null);
  assert.equal(before.firstBoundAt, null);
  assert.deepEqual(await approve(q, 409), { ...v, code: 'DISPLAY_NAME_TAKEN' });
  assert.equal((await pair('status', b.identity)).state, 'PENDING');
  await approve(p);
  const c = await challenge(a);
  const original = await complete(a, c);
  assert.deepEqual(
    Object.keys(original).sort(),
    Object.keys(station.pairing.complete.response).sort(),
  );
  await complete(a, c, 409);
  const logged = await complete(a, await challenge(a, c.loginId));
  await self(original, {}, 401);
  const active = await self(logged);
  assert.deepEqual(Object.keys(active).sort(), keys);
  assert.equal(active.workstationId, id);
  assert.equal(active.displayName, '剪辑Ａ');
  assert.equal(active.approvedAt, before.approvedAt);
  assert.equal(active.firstBoundAt, active.boundAt);
  assert.equal(active.lastBoundAt, active.boundAt);
  assert.ok(Date.parse(active.boundAt) >= Date.parse(active.approvedAt));
  const extra = machine('申请丙');
  assert.deepEqual(await apply(extra, ' 剪辑a ', {}, 409), { ...v, code: 'DISPLAY_NAME_TAKEN' });
  assert.equal(await db.matrixPairing.count({ where: { requestId: extra.identity.requestId } }), 0);
  const fixed = await apply(extra, '修正名');
  await change('reject', { requestId: fixed.requestId });
  await self(logged, { device: { ...device, machineName: 'PC-2' } });
  assert.equal((await self(logged)).machineName, 'PC-2');
  const prior = await stationRow(id);
  const released = await self(logged, {
    displayName: '释放候选名',
    profileRevision: active.profileRevision,
  });
  await approve(q);
  const second = await complete(b, await challenge(b));
  assert.equal((await self(second)).displayName, '剪辑a');
  const after = await stationRow(id);
  for (const k of [
    'epoch',
    'revision',
    'sessionId',
    'tokenHash',
    'lastSeenAt',
    'identityRef',
    'bindingId',
    'firstBoundAt',
    'sessionExpiresAt',
  ])
    assert.ok(String(after[k]) === String(prior[k]), k);
  assert.equal(released.displayNameSource, 'USER');
  for (const bad of [
    { workstationId: id },
    { profileRevision: '0' },
    { displayName: 'bad', profileRevision: 0 },
    { device: { ...device, architecture: 'x86' } },
    { displayName: '行\n尾', profileRevision: released.profileRevision },
  ])
    await self(logged, bad, 400);
  for (const op of ['heartbeat', 'assignments'])
    assert.deepEqual(
      Object.keys(await expect(prefix + op, v, bearer(logged))).sort(),
      Object.keys(station.pairing[op].response).sort(),
    );
  console.log(
    'PASS R1 apply、批准冲突换名后原申请恢复、挑战重放、严格响应、诊断信息与业务身份隔离',
  );
  await db.matrixWorkstation.update({
    where: { id },
    data: { profileRevision: 9007199254740993n },
  });
  const rev = (await self(logged)).profileRevision;
  assert.equal(rev, '9007199254740993');
  const edit = { workstationId: id, displayName: '管理员新名', profileRevision: rev };
  for (const h of [
    { ...operator, origin: 'https://invalid.test' },
    { ...operator, 'x-matrix-csrf': '0' },
    bearer(logged),
  ])
    await expect(adminPath + '/rename', edit, h, 403);
  const other = await db.organization.create({ data: { name: '另一个矩阵' } });
  await expect(adminPath + '/rename', edit, await admin('alt-admin', other.id), 403);
  const member = await admin('member');
  await db.userOrganization.updateMany({
    where: { user: { email: 'member@example.test' } },
    data: { role: 'USER', matrixOperator: true },
  });
  await expect(adminPath + '/rename', edit, member, 403);
  await expect(prefix + 'profile', v, operator, 403);
  const race = await Promise.all([
    request(adminPath + '/rename', edit, operator),
    request(
      prefix + 'profile',
      { ...v, displayName: '本人新名', profileRevision: rev },
      bearer(logged),
    ),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(race.find((r) => r.status === 409).data, {
    ...v,
    code: 'PROFILE_REVISION_CONFLICT',
  });
  const fresh = await self(logged);
  assert.equal(fresh.profileRevision, '9007199254740994');
  const hb = await db.matrixWorkstationNameHistory.findMany({
    where: { workstationId: id, revision: { gt: 9007199254740993n } },
  });
  assert.equal(hb.length, 1);
  assert.equal(hb[0].newName, fresh.displayName);
  assert.equal(hb[0].oldName, '释放候选名');
  const approved = await change('rename', {
    ...edit,
    displayName: '管理更名',
    profileRevision: fresh.profileRevision,
  });
  assert.equal(approved.displayNameSource, 'ADMIN');
  assert.ok(!('sessionId' in approved || 'tokenHash' in approved));
  const race2 = await Promise.all(
    [logged, second].map(async (d, i) =>
      request(
        prefix + 'profile',
        {
          ...v,
          displayName: i ? '别名Ａ' : '别名a',
          profileRevision: (await self(d)).profileRevision,
        },
        bearer(d),
      ),
    ),
  );
  assert.deepEqual(race2.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(race2.find((r) => r.status === 409).data, { ...v, code: 'DISPLAY_NAME_TAKEN' });
  console.log(
    'PASS R1 9007199254740993、并发抢名和版本、管理员 Origin/CSRF、跨矩阵、普通成员及审计',
  );
  const atOrder = await self(logged);
  const order = await expect(
    sourcePath + 'authorize',
    wire.discovery.authorize.request,
    bearer(logged),
    201,
  );
  assert.equal(order.decision, 'GRANTED');
  const { requestId, orderId, executionId, keyVersion } = order;
  const later = await self(logged, {
    displayName: '回执时',
    profileRevision: atOrder.profileRevision,
  });
  await expect(
    sourcePath + 'dispatch',
    { ...v, requestId, orderId, executionId, keyVersion, provider: 'mock' },
    bearer(logged),
  );
  const data = {
    ...v,
    requestId,
    orderId,
    executionId,
    receiptId: 'test-proof',
    outcome: 'UNKNOWN',
    error: 'READ_TIMEOUT',
  };
  await expect(sourcePath + 'receipts', data, bearer(logged));
  const last = await change('rename', {
    workstationId: id,
    displayName: '现名',
    profileRevision: later.profileRevision,
  });
  await expect(sourcePath + 'receipts', data, bearer(logged));
  const history = await expect('/matrix/collection/history', undefined, operator);
  assert.equal(history.items[0].station, atOrder.displayName);
  assert.equal(history.items[0].orderDisplayNameSnapshot, atOrder.displayName);
  assert.equal(history.events.find((e) => e.kind === 'TIMEOUT').station, '回执时');
  assert.equal(history.stations.find((s) => s.workstationId === id).name, '现名');
  const a1 = await stationRow(id);
  const a2 = await stationRow(second.workstationId);
  const grant = await db.matrixAssignment.create({
    data: {
      organizationId: a1.organizationId,
      workstationId: id,
      platform: 'douyin',
      creatorUid: '000773',
    },
  });
  await change('transfer', {
    workstationId: id,
    targetWorkstationId: a2.id,
    assignmentId: grant.assignmentId,
  });
  const transfer = (await view()).history.find((e) => e.action === 'transfer');
  assert.equal(transfer.displayNameSnapshot, '现名');
  assert.equal(transfer.targetDisplayNameSnapshot, a2.displayName);
  await change('unbind', { workstationId: id, revision: (await lookup(id)).revision });
  await self(logged, {}, 403);
  const newId = randomUUID();
  a.identity.requestId = newId;
  const next = await apply(a, '自动名称', { displayNameSource: 'AUTO' });
  await approve(next);
  const re = await complete(a, await challenge(a));
  const back = await self(re);
  assert.equal(back.workstationId, id);
  assert.equal(back.displayName, last.displayName);
  assert.equal(back.firstBoundAt, active.firstBoundAt);
  assert.notEqual(back.lastBoundAt, active.lastBoundAt);
  assert.equal(
    (await view()).history.find((e) => e.action === 'transfer').targetDisplayNameSnapshot,
    a2.displayName,
  );
  console.log('PASS R1 原单、执行、回执、双端转派快照；同钥重绑、人工名和首次加入时间保持');
  if (process.argv.includes('--profile-browser')) {
    const { profileBrowser } = await import('./matrix-profile.browser.mjs');
    await profileBrowser(lab, re);
  }
}
