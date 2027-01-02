// Run in the isolated root application with matrix-workstation.postgres.mjs --admin.
import assert from 'node:assert/strict';
import { device } from './matrix-workstation.cases.mjs';
import { station, wire } from './matrix-collection.fixture.mjs';

const route = '/matrix/collection';
const org = station.organizationId;
const api = '/api/account/v1/collection/';
const platform = 'douyin';
const counts = { total: 0, pending: 0, confirmed: 0, failed: 0, review: 0, fault: 0 };
export async function verifyAdmin(lab) {
  const { expect, request, operator, enroll } = lab;
  const read = (url, status = 200, headers = operator) =>
    expect(route + url, undefined, headers, status);
  const save = (data, status = 200, headers = operator) =>
    expect(route + '/settings', data, headers, status);
  const paths = ['/history', '/creators', '/works?uid=00001'];
  const probes = await Promise.all(
    [...paths, '/settings'].map((path) =>
      request(route + path, path === '/settings' ? {} : undefined, operator),
    ),
  );
  console.log(
    '管理员入口',
    probes.map((p) => p.status),
  );
  assert.deepEqual(
    probes.map((p) => p.status),
    [200, 200, 200, 400],
  );
  assert.deepEqual(probes[0].data, {
    version: 1,
    page: 1,
    pageSize: 20,
    total: 0,
    items: [],
    stations: [],
    counts,
    events: [],
  });
  for (const r of probes.slice(1, 3))
    assert.deepEqual(r.data, { version: 1, page: 1, pageSize: 20, total: 0, items: [] });
  const a = await enroll(device('同名采集站'));
  const b = await enroll(device('同名采集站'));
  const x = { ...lab, read, save, a, b };
  await permissions(x);
  await settings(x);
  await catalog(x);
  await history(x);
}

async function permissions({ a, operator, read, save, db, admin, request }) {
  const role = await admin('read-member');
  await db.userOrganization.updateMany({
    where: { user: { email: 'read-member@example.test' } },
    data: { role: 'USER', matrixOperator: true },
  });
  const old = await admin('former-admin');
  await db.userOrganization.updateMany({
    where: { user: { email: 'former-admin@example.test' } },
    data: { matrixSessionId: null },
  });
  const foreign = await db.organization.create({ data: { name: '隔离矩阵' } });
  for (const h of [
    {},
    role,
    old,
    { authorization: 'Bearer ' + a.accessToken },
    { ...operator, showorg: foreign.id },
  ]) {
    for (const p of ['/history', '/creators', '/works?uid=001']) await read(p, 403, h);
    await save({}, 403, h);
  }
  for (const h of [{ origin: 'https://invalid.test' }, { 'x-matrix-csrf': '0' }])
    await save({}, 403, { ...operator, ...h });
  const alien = await admin('foreign-owner', foreign.id);
  assert.equal((await read('', 200, alien)).settings, null);
  for (const path of [
    '/history?state=ready',
    '/history?query=x&query=y',
    '/history?query=%00',
    '/history?stationId=a/b',
    '/history?role=ADMIN',
    '/creators?page=0',
    '/creators?page=1.1',
    '/creators?pageSize=101',
    '/creators?state=PENDING',
    '/works?uid=1e6',
    '/works?uid=',
    '/works?uid=1&pageSize=0',
    '/works?uid=1&orgId=x',
  ])
    await read(path, 400);
  assert.equal((await request(route + '/settings?paused=true', {}, operator)).status, 400);
  console.log('PASS 管理端身份、失权、设备、跨组织、CSRF 与查询严格验参');
}
async function settings({ db, read, save, operator, accountId, a, request, expect }) {
  const initial = (await read('')).settings;
  const command = (s, extra = {}) => ({
    version: 1,
    revision: s.revision,
    accountRate: 200,
    endpointRate: 100,
    paused: false,
    ...extra,
  });
  assert.equal(initial.shared, false);
  assert.equal(initial.accountRate, 10);
  assert.equal(initial.endpointRate, 1);
  assert.equal(initial.paused, false);
  for (const bad of [
    { version: 2 },
    { accountRate: 0 },
    { accountRate: '2' },
    { endpointRate: 1.5 },
    { endpointRate: 2147483648 },
    { paused: 'false' },
    { revision: 1 },
    { keyVersion: 'extra' },
    { accountId: 'bad' },
  ])
    await save(command(initial, bad), 400);
  const audit = () =>
    db.matrixStationAudit.findMany({
      where: { organizationId: org, action: { startsWith: 'collection' } },
      orderBy: { createdAt: 'asc' },
    });
  assert.equal((await audit()).length, 0);
  const race = await Promise.all(
    [200, 201].map((accountRate) =>
      request(route + '/settings', command(initial, { accountRate }), operator),
    ),
  );
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const result = race.find((r) => r.status === 200).data;
  assert.equal(result.version, 1);
  assert.deepEqual((await read('')).settings, result.settings);
  assert.notEqual(result.settings.revision, initial.revision);
  const live = (path, body, code = 200) =>
    expect(api + path, body, { authorization: 'Bearer ' + a.accessToken }, code);
  const issue = (name, code) =>
    live(
      'authorize',
      { ...wire.discovery.authorize.request, requestId: name, params: { platform, query: name } },
      code,
    );
  const one = await issue('active', 201);
  const ready = await issue('unsent', 201);
  const ref = ({ orderId, executionId, requestId }) => ({
    version: 1,
    orderId,
    executionId,
    requestId,
  });
  const dispatch = (g, code) =>
    live('dispatch', { ...ref(g), keyVersion: g.keyVersion, provider: 'mock' }, code);
  await dispatch(one);
  const paused = (await save(command(result.settings, { paused: true }))).settings;
  assert.equal(paused.paused, true);
  assert.equal((await issue('paused')).decision, 'PAUSED');
  await dispatch(ready, 403);
  assert.equal((await live('requests/active')).decision, 'WAIT');
  const timeout = await live('receipts', {
    ...ref(one),
    receiptId: 'timeout',
    outcome: 'UNKNOWN',
    error: 'READ_TIMEOUT',
  });
  assert.equal(timeout.result, 'ACK');
  assert.equal((await live('requests/active')).decision, 'REVIEW');
  assert.equal((await read('/history?state=REVIEW')).total, 1);
  assert.equal((await read('/history?state=fault')).total, 1);
  const alarms = ['402', '403', '429'].map((reason) => ({
    accountId,
    scope: 'account',
    reason,
    blocking: true,
  }));
  await db.matrixSourceAlert.createMany({ data: alarms });
  const resumed = (await save(command(paused, { accountRate: result.settings.accountRate })))
    .settings;
  assert.equal(resumed.paused, false);
  assert.notEqual(resumed.revision, result.settings.revision);
  await save(command(result.settings), 409);
  assert.equal(
    await db.matrixSourceAlert.count({ where: { accountId, blocking: true, resolvedAt: null } }),
    3,
  );
  assert.ok(
    [403, 429].includes(
      (
        await request(
          api + 'dispatch',
          { ...ref(ready), keyVersion: ready.keyVersion, provider: 'mock' },
          { authorization: 'Bearer ' + a.accessToken },
        )
      ).status,
    ),
  );
  await dispatch(one, 409);
  assert.equal(await db.matrixSourceAttempt.count(), 2);
  assert.deepEqual(
    (await audit()).map((r) => r.action),
    ['collectionSettings', 'collectionPause', 'collectionResume'],
  );
  const overview = await expect('/matrix/workstations', undefined, operator);
  assert.equal(overview.history.filter((row) => row.action.startsWith('collection')).length, 3);
  const extra = await db.organization.create({ data: { name: '共享矩阵' } });
  await db.matrixSourcePolicy.create({
    data: { accountId, organizationId: extra.id, version: 'foreign', batchId: 'other' },
  });
  const shared = (await read('')).settings;
  assert.equal(shared.shared, true);
  await save(command(shared), 403);
  await db.matrixSourcePolicy.delete({ where: { organizationId: extra.id } });
  process.env.MATRIX_COLLECTION_PROVIDER = 'disabled';
  assert.equal((await read('')).settings, null);
  await save(command(resumed), 403);
  await read('/history', 403);
  process.env.MATRIX_COLLECTION_PROVIDER = 'mock';
  assert.deepEqual((await read('')).settings, resumed);
  console.log('PASS 版本并发与 ABA、防越权共享账号、暂停接收回执、恢复保留供方限制和完整审计');
}
const uid = '000987654321012345678909876543210';
const key = { organizationId: org, platform, creatorUid: uid };
async function catalog({ db, read, a, b }) {
  const when = new Date('2026-01-02T01:02:03.000Z');
  await db.matrixSourceCreator.createMany({
    data: [
      { ...key, lastSeen: new Date(0) },
      ...Array.from({ length: 105 }, (_, i) => ({
        ...key,
        creatorUid: String(8000 + i),
        lastSeen: when,
      })),
    ],
  });
  await db.matrixCatalogProfile.create({
    data: {
      ...key,
      secUserId: 'sec_case_01',
      displayName: '第一位%创作者',
      catalogPages: 2,
      catalogCursor: null,
    },
  });
  await db.matrixCatalogWork.createMany({
    data: Array.from({ length: 105 }, (_, i) => ({
      ...key,
      workId: '000' + (1000 + i),
      title: '测试 ' + i,
      firstPage: i < 60 ? 1 : 2,
      itemIndex: i % 60,
      durationMs: 1000,
      publishedAt: when,
    })),
  });
  await db.matrixAssignment.createMany({
    data: [
      { ...key, workstationId: a.workstationId },
      { ...key, creatorUid: '8001', workstationId: b.workstationId },
      { ...key, creatorUid: '8002', workstationId: a.workstationId, releasedAt: when },
    ],
  });
  const all = await read('/creators?pageSize=100');
  assert.equal(all.total, 106);
  assert.equal(all.items.length, 100);
  const rest = await read('/creators?pageSize=100&page=2');
  assert.equal(new Set([...all.items, ...rest.items].map((i) => i.uid)).size, 106);
  const profile = rest.items.at(-1);
  assert.equal(profile.uid, uid);
  assert.equal(profile.workstationId, a.workstationId);
  assert.equal(profile.catalog.total, 105);
  assert.equal(profile.catalog.items.length, 20);
  for (const query of ['765432101234', 'sec_case', '第一位', '%', '_'])
    assert.deepEqual((await read('/creators?query=' + encodeURIComponent(query))).items, [profile]);
  assert.equal((await read('/creators?query=' + encodeURIComponent('同名采集站'))).total, 2);
  assert.equal((await read('/creators?stationId=none')).total, 104);
  assert.equal((await read('/creators?stationId=' + a.workstationId)).total, 1);
  assert.equal((await read('/creators?stationId=' + b.workstationId + '&query=sec_case')).total, 0);
  const q = '/works?uid=' + uid;
  assert.deepEqual((await read(q)).items, profile.catalog.items);
  const end = await read(q + '&page=2&pageSize=100');
  assert.equal(end.total, 105);
  assert.deepEqual(
    end.items.map((i) => i.workId),
    ['0001100', '0001101', '0001102', '0001103', '0001104'],
  );
  assert.equal(end.items[0].publishedAt, when.toISOString());
  assert.equal((await read(q + '&page=500')).items.length, 0);
  console.log(
    'PASS 106 位博主与 105 部作品、同名站、未分配、字面量、长 UID、页外查询及目录预览一致',
  );
}

async function history({ db, read, save, a, b, admin, accountId }) {
  const stamp = new Date('2026-03-04T00:00:00Z');
  const standby = await db.matrixWorkstation.create({
    data: { organizationId: org, identityRef: 'history-zero', revokedAt: stamp },
  });
  const orders = [],
    requests = [],
    attempts = [],
    receipts = [];
  for (let i = 0; i < 112; i++) {
    const state = ['PAGE', 'REVIEW', 'SUPERSEDED', 'EVIDENCE', 'READY', 'IN_FLIGHT', 'PAGE'][i % 7];
    const page = state === 'PAGE';
    const id = String(i).padStart(3, '0');
    const executionId = 'exec-' + id;
    const orderId = 'order-' + id;
    const requestId = 'req_' + id;
    const workstationId = i % 2 === 0 ? a.workstationId : b.workstationId;
    const ref = { organizationId: org, workstationId, requestId, orderId, createdAt: stamp };
    const endpoint = i === 111 ? 'mock.creator.profile' : 'mock.catalog.page';
    orders.push({
      id: orderId,
      organizationId: org,
      accountId,
      queryKey: orderId,
      batchId: 'batch-1',
      policyVersion: 'p1',
      endpoint,
      params: i === 111 ? { platform, secUserId: 'private' } : { platform, creatorUid: '000' + id },
      position:
        i === 110
          ? { cursor: 'token-not-for-web' }
          : {
              page: '1',
              offset: '000' + id,
              search_id: 'private-search-id',
              backtrace: 'private-backtrace',
            },
      ...(page ? { page: { items: [{ creatorUid: uid }] }, acceptedExecution: executionId } : {}),
      createdAt: stamp,
    });
    requests.push({ ...ref, inputHash: id, decision: 'GRANTED' });
    attempts.push({
      ...ref,
      accountId,
      state,
      generation: 'v7:mock:' + id + ':priced',
      executionId,
      number: 1,
      keyVersion: 'v1',
      budgetDate: '20260304',
      budgetMonth: '202603',
      upper: 0n,
      price: 10n,
      reserved: 0n,
      occupied: 0n,
      ...(page ? { estimate: 10n } : {}),
      ...(i === 111 ? { actual: 1234n, chargeEvidence: 'internal-record', chargedAt: stamp } : {}),
    });
    if (page || state === 'REVIEW' || state === 'EVIDENCE') {
      receipts.push({
        organizationId: org,
        executionId,
        inputHash: id,
        receiptId: 'rcpt-' + id,
        createdAt: new Date(stamp.getTime() + 100),
        evidence:
          state === 'REVIEW'
            ? { outcome: 'ERROR', error: '403' }
            : i === 111
            ? { outcome: 'UNKNOWN', error: 'READ_TIMEOUT' }
            : { outcome: 'PAGE' },
        confirmation: { result: state === 'EVIDENCE' ? 'EVIDENCE_ONLY' : 'ACK' },
      });
    }
  }
  receipts.push({
    organizationId: org,
    executionId: 'exec-111',
    inputHash: 'late',
    receiptId: 'late',
    createdAt: new Date(stamp.getTime() + 200),
    evidence: { outcome: 'PAGE' },
    confirmation: { result: 'ACK' },
  });
  await db.matrixSourceOrder.createMany({ data: orders });
  await db.matrixSourceRequest.createMany({
    data: [...requests, { ...requests[0], requestId: 'alias', decision: 'WAIT' }],
  });
  await db.matrixSourceAttempt.createMany({ data: attempts });
  await db.matrixSourceReceipt.createMany({ data: receipts });
  const all = await read('/history?pageSize=100');
  assert.deepEqual(all.counts, {
    total: 114,
    pending: 33,
    confirmed: 32,
    failed: 32,
    review: 17,
    fault: 50,
  });
  assert.equal(all.total, 114);
  assert.equal(all.items.length, 100);
  assert.equal(all.stations.length, 3);
  assert.deepEqual(
    all.stations.find((s) => s.workstationId === standby.id),
    { ...counts, name: '历史工作站', workstationId: standby.id },
  );
  // R1: two legacy requests may carry the same original label, but approval
  // disambiguates the second AUTO alias. Job counts still belong to distinct IDs.
  const oldLabels = await db.matrixPairing.count({
    where: { organizationId: org, deviceName: '同名采集站', state: 'BOUND' },
  });
  assert.equal(oldLabels, 2);
  const same = all.stations.filter((s) => s.name.startsWith('同名采集站'));
  assert.equal(same.length, 2);
  assert.equal(new Set(same.map((s) => s.name)).size, 2);
  assert.equal(same.find((s) => s.workstationId === a.workstationId).name, '同名采集站');
  assert.match(
    same.find((s) => s.workstationId === b.workstationId).name,
    /^同名采集站-[a-f0-9]{8}$/,
  );
  assert.equal(all.stations.find((s) => s.workstationId === b.workstationId).total, 56);
  const end = await read('/history?pageSize=100&page=2');
  const rows = [...all.items, ...end.items];
  assert.equal(new Set(rows.map((j) => j.executionId)).size, 114);
  assert.equal(rows.at(-1).id, 'req_111');
  const original = await read('');
  assert.equal(original.jobs.length, 100);
  for (const [i, job] of original.jobs.entries()) {
    for (const [field, value] of Object.entries(job)) assert.deepEqual(rows[i][field], value);
  }
  for (const [name, total] of Object.entries(all.counts)) {
    if (name === 'total') continue;
    const filtered = await read(
      '/history?state=' + (name === 'fault' ? name : name.toUpperCase()) + '&pageSize=100',
    );
    assert.equal(filtered.total, total, name);
    assert.deepEqual(filtered.counts, all.counts);
    assert.deepEqual(filtered.stations, all.stations);
    assert.deepEqual(
      filtered.items,
      rows.filter((j) =>
        name === 'fault'
          ? j.fault || ['REVIEW', 'FAILED'].includes(j.state)
          : j.state === name.toUpperCase(),
      ),
    );
  }
  for (const query of ['req_111', 'exec-111', 'order-111', uid]) {
    const found = await read(
      '/history?query=' + query + '&state=fault&stationId=' + b.workstationId,
    );
    assert.equal(found.total, 1);
    const [item] = found.items;
    assert.equal(item.uid, uid);
    assert.equal(item.cursor, '000111');
    assert.equal(item.state, 'CONFIRMED');
    assert.equal(item.progress, 'PAGE');
    assert.equal(item.fault, 'READ_TIMEOUT');
    assert.equal(item.actualUsdMicros, '1234');
    assert.equal(item.estimatedUsdMicros, '10');
    assert.equal(item.receiptId, 'rcpt-111');
    assert.equal(item.receivedAt, stamp.getTime() + 100);
    assert.deepEqual(
      found.events.map((e) => e.kind),
      ['PAGE', 'TIMEOUT', 'ORDER'],
    );
    assert.deepEqual(
      found.events.map((e) => e.at),
      [200, 100, 0].map((t) => stamp.getTime() + t),
    );
    assert.equal(new Set(found.events.map((e) => e.id)).size, 3);
    assert.ok(
      found.events.every(
        (e) => e.stationId === b.workstationId && e.executionId === item.executionId,
      ),
    );
  }
  assert.equal((await read('/history?query=%25')).total, 0);
  assert.equal((await read('/history?query=req_111&stationId=' + a.workstationId)).total, 0);
  assert.equal(rows.find((r) => r.id === 'req_110').cursor, null);
  assert.equal(rows.find((r) => r.id === 'unsent').progress, 'READY');
  assert.equal(rows.find((r) => r.id === 'req_005').progress, 'SENT');
  assert.equal(rows.find((r) => r.id === 'req_002').progress, 'SUPERSEDED');
  assert.equal(rows.find((r) => r.id === 'req_003').progress, 'EVIDENCE');
  assert.equal((await read('/history?query=unsent')).events.length, 1);
  const blank = await read('/history?page=300');
  assert.equal(blank.total, 114);
  assert.deepEqual(blank.items, []);
  assert.deepEqual(blank.events, []);
  assert.doesNotMatch(
    JSON.stringify([all, end]),
    /token-not-for-web|private-search-id|private-backtrace|internal-record|generation|inputHash/,
  );
  console.log(
    'PASS 全量 114 次执行、跨 100 条同秒稳定分页、组合筛选、全量分站统计、原单与回执事件及脱敏',
  );
  const foreign = await db.organization.create({ data: { name: '隔离乙' } });
  const other = await admin('foreign-confirm', foreign.id);
  await db.matrixSourceAccount.create({
    data: {
      id: 'other-account',
      keyVersion: 'other-key',
      accountRate: 10,
      endpointRate: 1,
      policies: { create: { organizationId: foreign.id, version: 'v', batchId: 'b' } },
    },
  });
  for (const path of [
    '/history?stationId=' + a.workstationId,
    '/history?query=req_111',
    '/creators?query=' + uid,
    '/works?uid=' + uid,
  ]) {
    const view = await read(path, 200, other);
    assert.equal(view.total, 0);
    assert.deepEqual(view.items, []);
    if (view.stations) {
      assert.deepEqual(view.stations, []);
      assert.deepEqual(view.counts, counts);
    }
  }
  const current = (await read('')).settings;
  const cmd = {
    version: 1,
    revision: current.revision,
    accountRate: 2147483647,
    endpointRate: 1,
    paused: false,
  };
  await save(cmd, 409, other);
  const foreignSettings = (await read('', 200, other)).settings;
  const limit = await save({ ...cmd, revision: foreignSettings.revision }, 200, other);
  assert.equal(limit.settings.accountRate, 2147483647);
  assert.deepEqual((await read('', 200, other)).settings, limit.settings);
  assert.deepEqual((await read('')).settings, current);
  const configure = (keyVersion) =>
    db.matrixSourceAccount.update({ where: { id: accountId }, data: { keyVersion } });
  await configure('/example/unavailable');
  const invalid = await read('');
  console.log('无效配置', invalid.configuration);
  assert.equal(invalid.configuration, 'UNCONFIGURED');
  assert.equal(invalid.settings, null);
  assert.doesNotMatch(JSON.stringify(invalid), /example/);
  await save(cmd, 403);
  await configure('v1');
  await db.matrixSourceAttempt.update({
    where: { executionId: 'exec-111' },
    data: { generation: 'v7:tikhub:other' },
  });
  const mismatch = await read('');
  assert.equal(mismatch.configuration, 'MISMATCH');
  assert.equal(mismatch.settings, null);
  await read('/history', 403);
  await save(cmd, 403);
  assert.equal(
    await db.matrixStationAudit.count({
      where: { organizationId: org, action: { startsWith: 'collection' } },
    }),
    3,
  );
  console.log('PASS 跨组织查询隔离、异矩阵版本无效、混源拒绝读写且未留成功审计');
}
