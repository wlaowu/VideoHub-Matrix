import test from 'node:test';
import assert from 'node:assert/strict';
import { lab } from './matrix-station-profile.cases.mjs';
export const device = {
  machineName: null,
  platform: 'windows',
  architecture: 'x64',
  clientVersion: '3.0.0-dev.1',
  environment: 'development',
};
export const keys = [
  'version',
  'workstationId',
  'sessionId',
  'displayName',
  'displayNameSource',
  'profileRevision',
  'machineName',
  'platform',
  'architecture',
  'clientVersion',
  'environment',
  'firstBoundAt',
  'firstBoundAtUnknown',
  'lastBoundAt',
  'approvedAt',
  'boundAt',
].sort();
export function profileR1(domain) {
  test('R1 | 仅可信旧适配器登记的工作站也有唯一稳定自动名称，禁用不回收名字', async (t) => {
    const L = lab(t, domain);
    const org = L.orgs[0];
    const first = await L.devices.register(org, 'trusted-A');
    const name = L.row(first.workstationId).displayName;
    assert.match(name, /^工作站-[a-f0-9]{8}$/);
    const replay = await L.devices.register(org, 'trusted-A');
    assert.equal(replay.workstationId, first.workstationId);
    assert.equal(L.row(replay.workstationId).displayName, name);
    await L.devices.disable(org, first.workstationId);
    const second = await L.devices.register(org, 'trusted-B');
    await assert.rejects(L.devices.rename(L.admin(org), second.workstationId, name, '0'), {
      status: 409,
      response: { version: 1, code: 'DISPLAY_NAME_TAKEN' },
    });
  });
  test('R1 | 原机资料拒绝过期版本、非规范版本、冒充来源和超大版本，事务无副作用', async (t) => {
    const L = lab(t, domain);
    const a = await L.bearer(await L.machine().enroll());
    const actorId = a.workstationId;
    const old = await L.devices.profile(a, { version: 1 });
    for (const profileRevision of [null, '01', '+1', '1.1', '0 ', '1e3', '9223372036854775808']) {
      await assert.rejects(
        L.devices.profile(a, { version: 1, displayName: '不能写', profileRevision }),
        { status: 400, response: { version: 1, code: 'INVALID_INPUT' } },
      );
    }
    await assert.rejects(
      L.devices.profile(a, {
        version: 1,
        displayName: '不能写',
        profileRevision: old.profileRevision,
        displayNameSource: 'ADMIN',
      }),
      { status: 400 },
    );
    assert.equal(L.store.rows('matrixWorkstationNameHistory').length, 0);
    assert.equal(L.row(actorId).displayName, old.displayName);
    const max = '9223372036854775807';
    L.store.set('matrixWorkstation', { id: actorId }, { profileRevision: BigInt(max) });
    await assert.rejects(
      L.devices.profile(a, { version: 1, displayName: '不能溢出', profileRevision: max }),
      { status: 409 },
    );
    assert.equal((await L.devices.profile(a, { version: 1 })).profileRevision, max);
  });
  test('R1-NAME-01 | 旧申请拒绝不可见名称；扩展申请不触发旧服务降级；家庭 emoji 可用', async (t) => {
    const L = lab(t, domain);
    const d = L.machine();
    const apply = (deviceName, profile) =>
      L.pair.handle('apply', {
        ...d.identity,
        deviceName,
        ...(profile !== undefined ? { profile } : {}),
      });
    const reject = (call, code) =>
      assert.rejects(call, { status: 400, response: { version: 1, code } });
    for (const bad of [
      '\u200b',
      '机器\u202E01',
      '\u2060',
      '机\u2060器',
      '\u200d',
      '\u200c',
      '\ufeff',
      '\n',
      '\ud800',
      ' ',
      'A'.repeat(81),
    ]) {
      await reject(
        apply(bad, { ...device, displayName: bad, displayNameSource: 'USER' }),
        'INVALID_PROFILE',
      );
      await reject(apply(bad), 'INVALID_INPUT');
      await reject(
        apply('工作站', {
          ...device,
          machineName: bad,
          displayName: '工作站',
          displayNameSource: 'AUTO',
        }),
        'INVALID_PROFILE',
      );
    }
    assert.equal(L.store.rows('matrixPairing').length, 0);
    const good = '制作👨‍👩‍👧‍👦';
    const pending = await apply(good, {
      ...device,
      displayName: good,
      displayNameSource: 'USER',
      machineName: good,
    });
    await d.approve(pending);
    const a = await L.bearer(await d.login());
    const current = await L.devices.profile(a, { version: 1 });
    assert.equal(current.displayName, good);
    assert.equal(current.machineName, good);
    await reject(
      L.devices.profile(a, { version: 1, device: { ...device, machineName: '机器\u202e01' } }),
      'INVALID_INPUT',
    );
  });
  test('R1 | 申请旧响应、同矩阵规范重名原号恢复、版本大于安全整数和越权字段', async (t) => {
    const L = lab(t, domain);
    const d = L.machine('剪辑');
    const apply = (d, name, extra = {}) =>
      L.pair.handle('apply', {
        ...d.identity,
        deviceName: name,
        profile: { ...device, displayName: name, displayNameSource: 'USER', ...extra },
      });
    for (const extra of [
      { displayNameSource: 'ADMIN' },
      { displayName: '不同名' },
      { platform: 'linux' },
      { machineName: '\nBAD' },
      { architecture: 'x86' },
      { clientVersion: 'x'.repeat(65) },
      { environment: 'prod' },
      { evil: true },
    ])
      await assert.rejects(apply(d, '剪辑', extra), { status: 400 });
    const pending = await apply(d, '剪辑Ａ');
    assert.deepEqual(Object.keys(pending).sort(), [
      'code',
      'expiresAt',
      'requestId',
      'state',
      'version',
    ]);
    await d.approve(pending);
    const a = await L.bearer(await d.login());
    const other = L.machine();
    await assert.rejects(apply(other, ' 剪辑a '), {
      status: 409,
      response: { version: 1, code: 'DISPLAY_NAME_TAKEN' },
    });
    assert.equal(L.record(other), null);
    await other.approve(await apply(other, '剪辑B'));
    const id = a.workstationId;
    L.store.set('matrixWorkstation', { id }, { profileRevision: 9007199254740993n });
    const read = await L.devices.profile(a, { version: 1 });
    assert.deepEqual(Object.keys(read).sort(), keys);
    assert.equal(read.firstBoundAtUnknown, false);
    assert.equal(read.profileRevision, '9007199254740993');
    assert.equal(read.displayNameSource, 'USER');
    const saved = await L.devices.profile(a, {
      version: 1,
      displayName: '新名',
      profileRevision: read.profileRevision,
    });
    assert.equal(saved.profileRevision, '9007199254740994');
    await assert.rejects(
      L.devices.profile(a, {
        version: 1,
        displayName: '旧草稿',
        profileRevision: read.profileRevision,
      }),
      { status: 409, response: { version: 1, code: 'PROFILE_REVISION_CONFLICT' } },
    );
    for (const body of [
      { workstationId: id },
      { displayName: 'xx' },
      { device: { ...device, displayName: 'xx' } },
      { device, displayName: 'xx', profileRevision: '1' },
      { displayName: 'xx', profileRevision: 1 },
    ])
      await assert.rejects(L.devices.profile(a, { version: 1, ...body }), { status: 400 });
    const updated = await L.devices.profile(a, {
      version: 1,
      device: { ...device, machineName: 'PC1' },
    });
    assert.equal(updated.displayName, '新名');
    assert.equal(updated.machineName, 'PC1');
    assert.equal(updated.profileRevision, saved.profileRevision);
  });
  test('R1 | 管理与原机同版本改名竞态、越权、回滚、分配与会话不变', async (t) => {
    const L = lab(t, domain),
      d = L.machine();
    const a = await L.bearer(await d.enroll());
    const id = a.workstationId;
    await L.devices.assign(a.organizationId, { platform: 'douyin', creatorUid: '001' }, id);
    const before = L.row(id),
      grants = L.store.rows('matrixAssignment');
    const revision = String(before.profileRevision);
    const rename = (name, actor = L.admin(a.organizationId)) =>
      L.devices.rename(actor, id, name, revision);
    await assert.rejects(rename('异组织', L.admin(L.orgs[1])), { status: 403 });
    for (const name of ['', ' ', 'X\n', 'X\0', '\ud800', 'X\u2028', '文'.repeat(81)])
      await assert.rejects(rename(name), { status: 400 });
    L.store.failOnce('matrixWorkstationNameHistory');
    await assert.rejects(rename('失败'), /fixture: fail/);
    assert.equal(L.row(id).displayName, before.displayName);
    const outcomes = await Promise.allSettled([
      rename('😀'.repeat(80)),
      L.devices.profile(a, { version: 1, displayName: '并发', profileRevision: revision }),
    ]);
    assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(
      outcomes.find((r) => r.status === 'rejected').reason.response.code,
      'PROFILE_REVISION_CONFLICT',
    );
    assert.equal(L.store.rows('matrixWorkstationNameHistory').length, 1);
    const after = L.row(id);
    assert.equal(after.displayNameSource, 'ADMIN');
    for (const k of [
      'identityRef',
      'sessionId',
      'epoch',
      'revision',
      'lastSeenAt',
      'firstBoundAt',
      'bindingId',
      'tokenHash',
    ])
      assert.ok(String(before[k]) === String(after[k]), k);
    assert.deepEqual(L.store.rows('matrixAssignment'), grants);
  });
}
