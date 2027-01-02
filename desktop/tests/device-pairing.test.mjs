import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import fixture from '../contracts/fixtures/workstation-v1.json' with { type: 'json' };

const { pairing } = fixture;
const row = {
  instance: '17f69ee2-bf67-445c-8d90-0452cb9382b7',
  stamp: 'f589913b-5408-4b38-a611-c3ce0e935713',
  phase: 'PENDING',
  organizationId: fixture.organizationId,
  deviceName: pairing.apply.request.deviceName,
  workstationId: null,
  code: pairing.apply.response.code,
  expiresAt: pairing.apply.response.expiresAt,
  revision: null,
  assignments: [],
  retired: 0,
  holds: [],
  lastHeartbeat: null,
  firstBoundAtUnknown: false,
  events: false,
  canLogout: false,
};
const ready = {
  ...row,
  phase: 'CONNECTED',
  code: null,
  expiresAt: null,
  canLogout: true,
  events: true,
  lastHeartbeat: pairing.heartbeat.response.serverTime,
  workstationId: fixture.station.workstationId,
  revision: '87',
  assignments: pairing.assignments.response.assignments,
};
test('原生登记页面展示核对码，断线保留进度，撤权后不保留分配详情', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const load = (path) => vite.ssrLoadModule('/apps/web/src/' + path);
  const { DeviceStatus, StationInfo } = await load('features/device/Device.tsx');
  const { groups, href, stationPage } = await load('features/device/routes.ts');
  const { deviceView } = await load('api/device.ts');
  const render = (snapshot, busy = false, page = DeviceStatus) =>
    renderToStaticMarkup(
      createElement(page, {
        snapshot: deviceView.parse(snapshot),
        busy,
        send: () => {},
      }),
    );
  assert(render(row).includes(row.code));
  assert.match(render(row), /等待管理员核准/);
  assert(!render(row).includes('退出登录'));
  assert(!render(row).includes('工作站导航'));
  const home = render(ready);
  assert.match(home, /总工作台/);
  assert.match(home, /搜索博主 UID 或分配编号/);
  assert(!home.includes('>' + ready.workstationId + '<'));
  assert.match(home, /<nav\b[^]*aria-label="退出登录"[^]*<\/nav>/);
  assert(!home.slice(home.indexOf('<main')).includes('退出登录'));
  assert(!home.includes('WS-01') && !home.includes('工作站登记'));
  const details = render(ready, false, StationInfo);
  assert(
    details.includes('>' + ready.workstationId + '<') &&
      details.includes(fixture.assignment.creatorUid),
  );
  assert(details.includes(fixture.assignment.assignmentId));
  assert.deepEqual(
    groups.map((g) => [g.title, ...g.pages.map((p) => p.title)]),
    [
      ['博主管理', '发现博主', '我的博主', '全部博主'],
      ['采集中心', '采集任务', '异常任务', '采集记录'],
      ['系统设置', '工作站信息', '采集设置'],
    ],
  );
  for (const { pages } of groups)
    for (const p of pages) {
      assert.equal(stationPage(href(p.id)), p.id);
      assert(home.includes('href="' + href(p.id) + '"'));
    }
  assert.equal(stationPage('#recovery/discover'), 'home');
  const empty = render({ ...ready, assignments: [] });
  assert.match(empty, /还没有负责的博主/);
  assert(!empty.includes('搜索博主 UID') && !empty.includes('等待分配'));
  assert.match(render({ ...ready, retired: 1 }), /已移出/);
  assert.match(render({ ...ready, phase: 'OFFLINE', events: false }), /上次确认/);
  const limited = render({ ...ready, policyUnavailable: true });
  assert.match(limited, /采集策略暂不可用/);
  assert.match(limited, /自动复核/);
  assert.match(limited, /已连接/);
  assert.match(limited, /同步分配/);
  const limitedDetails = render({ ...ready, policyUnavailable: true }, false, StationInfo);
  assert.match(limited, /aria-label="退出登录"/);
  assert(!limitedDetails.includes('退出登录'));
  assert(!details.includes('退出登录'));
  assert.match(render({ ...ready, phase: 'OFFLINE', events: false }), /aria-label="退出登录"/);
  assert(!render({ ...ready, canLogout: false }).includes('退出登录'));
  assert(limitedDetails.includes(fixture.assignment.creatorUid));
  const restricted = { ...ready, events: false, canLogout: false, policyUnavailable: true };
  const offline = render({ ...restricted, phase: 'OFFLINE' });
  assert.match(offline, /上次确认的分配/);
  assert.match(offline, /“立即重连”/);
  assert(!offline.includes('同步分配') && !offline.includes('退出登录'));
  for (const phase of ['CHECKING', 'LIMITED']) {
    const waiting = render({ ...restricted, phase });
    assert.match(waiting, /采集策略暂不可用/);
    assert(!waiting.includes('退出登录'));
    assert(!waiting.includes('同步分配') && !waiting.includes('立即重连'));
  }
  for (const phase of ['OFFLINE', 'CONNECTED']) {
    const busy = render({ ...restricted, phase }, true);
    assert(!busy.includes('“同步分配”') && !busy.includes('“立即重连”'));
  }
  assert(!render(ready).includes('采集策略暂不可用'));
  assert.match(render({ ...ready, events: false }, false, StationInfo), /通过心跳核对/);
  for (const [phase, label] of [
    ['DISABLED', '禁用'],
    ['UNBOUND', '解绑'],
    ['INVALID', '失效'],
    ['LOST', '证明缺失'],
    ['STORAGE', '重新读取证明'],
    ['LOGOUT_PENDING', '退出未确认'],
    ['REJECTED', '拒绝'],
  ]) {
    const html = render({ ...row, phase, code: null, expiresAt: null });
    assert(!html.includes('工作站导航') && !html.includes('搜索博主 UID'));
    assert(
      html.includes(label) &&
        !html.includes(row.code) &&
        !html.includes(fixture.assignment.creatorUid),
    );
  }
  for (const forged of [
    { ...row, code: 21835 },
    { ...row, phase: 'INVALID' },
    { ...ready, code: row.code },
    { ...ready, phase: 'DISABLED' },
    { ...ready, ...pairing.complete.response },
    { ...ready, revision: 87 },
    { ...row, policyUnavailable: true },
    { ...ready, policyUnavailable: 'no' },
    { ...ready, policyUnavailable: true, holds: ['account'] },
    { ...restricted, phase: 'OFFLINE', revision: null },
    { ...ready, assignments: [fixture.assignment, fixture.assignment] },
  ]) {
    assert(!deviceView.safeParse(forged).success);
  }
});

test('原生桌面构建携带同配置后台，默认开发入口保持隔离', async () => {
  const { deviceBuild } = await import('../scripts/desktop.mjs');
  const args = ['scripts/cargo.mjs', 'build', '--locked', '-p', 'videohub-matrix-daemon'];
  assert.deepEqual(deviceBuild(['build', '--debug'], false), args);
  assert.deepEqual(deviceBuild(['build'], false), [...args, '--release']);
  assert.deepEqual(deviceBuild(['dev'], true), args);
  assert.equal(deviceBuild(['dev'], false), null);
  assert.equal(deviceBuild(['dev', '--features', 'workstation-lab'], true), null);
});

test('过期控件只读回一次当前快照，只有退出要求重新确认，真实读取故障仍向页面报错', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const { submitDeviceAction } = await vite.ssrLoadModule('/apps/web/src/hooks/useDevice.ts');
  const current = {
    ...ready,
    stamp: 'f589913b-5408-4b38-a611-c3ce0e935714',
    phase: 'CHECKING',
    events: false,
    canLogout: false,
    policyUnavailable: true,
    assignments: [
      ...ready.assignments,
      { ...fixture.assignment, assignmentId: 'other', creatorUid: '002' },
    ],
  };
  const calls = [];
  let failedAction;
  let failureCode;
  globalThis.window = {};
  t.after(() => {
    clearMocks();
    delete globalThis.window;
  });
  mockIPC((name, args) => {
    assert.equal(name, 'device_status');
    calls.push(args);
    if (args.action === failedAction) throw failureCode;
    if (args.action !== 'snapshot') throw 'stale';
    return current;
  });
  for (const action of ['retry', 'signIn', 'reapply', 'logout']) {
    const result = await submitDeviceAction(action, ready.stamp);
    assert.deepEqual(result.current, current);
    assert.equal(result.rejectedStamp, action === 'logout' ? current.stamp : undefined);
    assert.deepEqual(calls.splice(0), [
      { action, stamp: ready.stamp },
      { action: 'snapshot', stamp: null },
    ]);
  }
  for (const [action, error] of [
    ['retry', 'unavailable'],
    ['snapshot', 'unavailable'],
    ['snapshot', 'stale'],
  ]) {
    failedAction = action;
    failureCode = error;
    await assert.rejects(submitDeviceAction('retry', ready.stamp), (e) => e === error);
    assert.deepEqual(
      calls.splice(0).map((c) => c.action),
      action === 'retry' ? ['retry'] : ['retry', 'snapshot'],
    );
  }
});

test('首启与工作站信息按当前资料状态和编码边界决定是否可改名，旧快照仅展示原名', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const { DeviceStatus, StationInfo } = await vite.ssrLoadModule(
    '/apps/web/src/features/device/Device.tsx',
  );
  const { deviceView, profileRequest, stationName } = await vite.ssrLoadModule(
    '/apps/web/src/api/device.ts',
  );
  const view = (snapshot, component = StationInfo) =>
    renderToStaticMarkup(
      createElement(component, {
        snapshot: deviceView.parse(snapshot),
        busy: false,
        send: () => {},
        profile: async () => undefined,
      }),
    );
  const initial = {
    ...row,
    phase: 'NAMING',
    code: null,
    expiresAt: null,
    displayName: '开发工作站-0123456789',
    displayNameSource: 'AUTO',
    machineName: null,
    autoApplyAt: '2030-01-01T06:00:00Z',
  };
  assert.match(view(initial, DeviceStatus), /工作站别名/);
  assert.match(view(initial, DeviceStatus), /提交申请/);
  assert.match(
    view({ ...initial, autoApplyAt: null, profileStatus: 'TAKEN' }, DeviceStatus),
    /名称已存在/,
  );
  assert.match(
    view({ ...initial, autoApplyAt: null, profileStatus: 'INVALID_PROFILE' }, DeviceStatus),
    /资料未通过校验/,
  );
  const station = {
    ...ready,
    displayName: '剪辑一组',
    displayNameSource: 'ADMIN',
    profileStatus: 'READY',
    profileRevision: '9007199254740993',
    machineName: 'ROOM-X',
    firstBoundAt: '2026-12-01T00:00:00Z',
    lastBoundAt: null,
    approvedAt: null,
    boundAt: null,
  };
  const html = view(station);
  for (const text of ['剪辑一组', 'ROOM-X', '修改别名', '首次加入', '最近绑定', '管理员'])
    assert(html.includes(text));
  assert(!html.includes(ready.deviceName));
  assert(!html.includes('历史时间未知'));
  assert.match(view({ ...station, firstBoundAt: null, firstBoundAtUnknown: true }), /历史时间未知/);
  const legacy = { ...ready };
  delete legacy.firstBoundAtUnknown;
  assert.equal(deviceView.parse(legacy).firstBoundAtUnknown, false);
  assert(!view(legacy).includes('历史时间未知'));
  assert(!view(legacy).includes('修改别名'));
  assert(view(station, DeviceStatus).includes('查看工作站信息，剪辑一组'));
  assert(view(ready).includes(ready.deviceName));
  assert(!view(ready).includes('修改别名'));
  assert(!view({ ...station, phase: 'OFFLINE', profileStatus: null }).includes('修改别名'));
  assert.match(view({ ...station, profileStatus: 'UNSUPPORTED' }), /不支持/);
  assert(stationName.safeParse('𠮷'.repeat(80)).success);
  assert(stationName.safeParse('👨‍👩‍👧‍👦').success);
  for (const name of [
    '\u200b',
    '机器\u202e01',
    '\u2060',
    'a\u2060b',
    '\u00ad',
    '\u200d',
    'x\ufeff',
    '𠮷'.repeat(81),
    '',
    '  ',
    'a\u0000',
    '\u0080',
    '\u2028',
    '\u2029',
    '\ud800',
    '\udc00',
  ])
    assert(!stationName.safeParse(name).success);
  for (const change of [
    { profileRevision: 2 },
    { profileRevision: '01' },
    { profileRevision: null },
    { accessToken: 'bad' },
    { displayNameSource: 'operator' },
    { firstBoundAt: 'bad' },
    { firstBoundAtUnknown: 'false' },
    { firstBoundAtUnknown: null },
    { autoApplyAt: initial.autoApplyAt },
  ])
    assert(!deviceView.safeParse({ ...station, ...change }).success);
  const calls = [];
  globalThis.window = {};
  t.after(() => {
    clearMocks();
    delete globalThis.window;
  });
  let reply = {
    ...station,
    displayName: '新别名',
    displayNameSource: 'USER',
    profileRevision: '9007199254740994',
  };
  mockIPC((name, args) => {
    calls.push({ name, args });
    return reply;
  });
  const cmd = { type: 'rename', displayName: '新别名', profileRevision: station.profileRevision };
  for (const invalid of [
    { ...cmd, profileRevision: '87' },
    { ...cmd, displayName: ' ' },
    { ...cmd, workstationId: 'other' },
  ])
    await assert.rejects(profileRequest(station, invalid));
  await assert.rejects(profileRequest({ ...station, phase: 'OFFLINE' }, cmd));
  assert.equal(calls.length, 0);
  assert.deepEqual(await profileRequest(station, cmd), reply);
  assert.deepEqual(calls, [
    { name: 'station_profile', args: { stamp: station.stamp, command: cmd } },
  ]);
  const valid = reply;
  for (const change of [
    { workstationId: 'other' },
    { organizationId: 'other' },
    { instance: station.stamp },
    { profileRevision: '99' },
    { displayName: 'outdated' },
    { sessionId: 'secret' },
  ]) {
    reply = { ...valid, ...change };
    await assert.rejects(profileRequest(station, cmd));
  }
});
