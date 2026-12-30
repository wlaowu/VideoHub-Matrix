import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { device } from './matrix-workstation.cases.mjs';
import { wire, station } from './matrix-collection.fixture.mjs';

const root = '/api/account/v1/';
const collection = root + 'collection/';
const bearer = (s) => ({ authorization: 'Bearer ' + s.accessToken });
export async function unified(lab) {
  const { expect, operator, enroll, accountId, db, request, change, pair } = lab;
  const d = device('开发工作站甲');
  const a = await enroll(d),
    b = await enroll(device('开发工作站乙'));
  const get = (s, code = 200) => expect(collection + 'workspace', undefined, bearer(s), code);
  const issue = (s, q, code = 201) => expect(collection + 'authorize', q, bearer(s), code);
  const initial = await get(a);
  assert.equal(initial.provider, 'mock');
  assert.equal(initial.workstationId, a.workstationId);
  assert.deepEqual(initial.creators, []);
  assert.deepEqual(initial.jobs, []);
  assert.equal(initial.policyVersion, 'p1');
  assert.equal(initial.batchId, 'batch-1');
  assert.equal(initial.keyVersion, 'v1');
  await expect(collection + 'workspace', undefined, operator, 403);
  console.log('PASS 工作站配对后读取真实空工作区，管理员不能充当设备');
  const config = (data) => db.matrixSourceAccount.update({ where: { id: accountId }, data });
  await config({
    endpointRate: 200,
    accountRate: 200,
    daily: 0n,
    monthly: 0n,
    upper: null,
    balance: 1n,
  });
  const dispatch = ({ requestId, orderId, executionId, keyVersion }) => ({
    version: 1,
    requestId,
    orderId,
    executionId,
    keyVersion,
    provider: 'mock',
  });
  const send = (s, g, status = 200) =>
    expect(collection + 'dispatch', dispatch(g), bearer(s), status);
  const page = (s, g, data, status = 200, receiptId = randomUUID()) =>
    expect(
      collection + 'receipts',
      {
        version: 1,
        requestId: g.requestId,
        orderId: g.orderId,
        executionId: g.executionId,
        receiptId,
        outcome: 'PAGE',
        providerRequestId: 'local',
        ...data,
      },
      bearer(s),
      status,
    );
  const lookup = (s, id, status = 200) =>
    expect(collection + 'requests/' + id, undefined, bearer(s), status);
  const claim = (s, uid, source = 'IMPORT', code = 200) =>
    expect(
      root + 'creators/claim',
      { ...wire.creators.claim.request, source, creatorUid: uid },
      bearer(s),
      code,
    );
  const discovery = (term, id = randomUUID()) => ({
    ...wire.discovery.authorize.request,
    requestId: id,
    params: { platform: 'douyin', query: term },
  });
  const first = discovery('短剧');
  const result = {
    items: [{ platform: 'douyin', creatorUid: '000432', source: 'SEARCH' }],
    hasMore: false,
    nextPosition: null,
  };
  const g = await issue(a, first);
  assert.equal(g.reservedUsdMicros, '0');
  assert.equal((await lookup(a, g.requestId)).decision, 'WAIT');
  assert.equal((await issue(b, { ...first, requestId: randomUUID() }, 200)).decision, 'WAIT');
  await page(a, g, result, 409);
  await send(b, g, 403);
  for (const changes of [
    { keyVersion: 'changed' },
    { executionId: 'no' },
    { provider: 'tikhub' },
    { orderId: 'invalid' },
  ]) {
    const res = await request(collection + 'dispatch', { ...dispatch(g), ...changes }, bearer(a));
    assert.equal(res.status, 409);
    assert.ok(!('apiKey' in res.data));
  }
  await expect(collection + 'dispatch', { ...dispatch(g), url: 'invalid' }, bearer(a), 400);
  const both = await Promise.all(
    [1, 2].map(() => request(collection + 'dispatch', dispatch(g), bearer(a))),
  );
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const success = both.find((r) => r.status === 200);
  assert.deepEqual(success.data, { ...dispatch(g), apiKey: null });
  assert.match(success.headers.get('cache-control'), /no-store/);
  await page(a, g, { ...result, items: [{ ...result.items[0], source: 'HOT' }] }, 400);
  assert.equal((await page(a, g, result)).result, 'ACK');
  await send(a, g, 409);
  assert.equal((await lookup(a, g.requestId)).decision, 'REUSE');
  const one = (await get(a)).creators[0];
  assert.deepEqual(
    [one.owner, one.workstationId, one.assignmentId, one.nextPosition],
    [null, null, null, null],
  );
  assert.ok(!('catalog' in one));
  assert.deepEqual(one.sources, ['SEARCH']);
  await claim(a, '00999', 'SEARCH', 403);
  const job = (await claim(a, '000432', 'SEARCH')).assignment;
  assert.ok(job.assignmentId);
  assert.equal((await claim(b, '000432', 'SEARCH')).result, 'OWNED_ELSEWHERE');
  const other = (await get(b)).creators[0];
  assert.equal(other.assignmentId, null);
  assert.equal(other.owner, '开发工作站甲');
  console.log('PASS 发现、领取、同查复用、同单并发只放行一次、拒绝越权和伪造来源');
  const { profile, first: catalog, last } = wire.catalog;
  const profileGrant = await issue(a, profile.intent);
  await send(a, profileGrant);
  await page(
    a,
    profileGrant,
    { ...profile.page, items: [{ ...profile.page.items[0], secUserId: 'other' }] },
    400,
  );
  await page(a, profileGrant, profile.page);
  const uid = profile.page.items[0].creatorUid;
  const assigned = (await claim(a, uid)).assignment;
  const match = (snap) => snap.creators.find((c) => c.uid === uid);
  assert.equal(match(await get(a)).catalog.status, 'UNREAD');
  assert.deepEqual(match(await get(a)).nextPosition, { cursor: '0' });
  const grant = await issue(a, { ...catalog.intent, assignmentId: assigned.assignmentId });
  await send(a, grant);
  await page(a, grant, catalog.page);
  assert.equal(match(await get(a)).catalog.items.length, 2);
  assert.deepEqual(match(await get(b)).catalog.items, []);
  assert.equal(match(await get(b)).nextPosition, null);
  await issue(a, { ...last.intent, assignmentId: assigned.assignmentId }, 409);
  await db.matrixSourceCreator.updateMany({
    where: { organizationId: station.organizationId, creatorUid: uid },
    data: { screening: 'PASSED' },
  });
  const completing = await issue(a, { ...last.intent, assignmentId: assigned.assignmentId });
  await send(a, completing);
  await page(a, completing, last.page);
  assert.equal(match(await get(a)).catalog.items.length, 3);
  assert.equal(match(await get(a)).catalog.status, 'COMPLETE');
  assert.equal(match(await get(a)).nextPosition, null);
  console.log('PASS 主页映射、初筛拒绝续页、授权后续页、去重、长 ID、异机无目录明细');
  const assignedGrant = await issue(a, {
    ...wire.assigned.authorize.request,
    params: { platform: 'douyin', creatorUid: job.creatorUid },
    assignmentId: job.assignmentId,
  });
  await change('transfer', {
    workstationId: a.workstationId,
    targetWorkstationId: b.workstationId,
    assignmentId: job.assignmentId,
  });
  await send(a, assignedGrant, 409);
  await lookup(a, assignedGrant.requestId, 409);
  assert.ok(!(await get(a)).jobs.some((j) => j.id === assignedGrant.requestId));
  const blocked = await issue(a, discovery('权限核验'));
  await config({ paused: true });
  await send(a, blocked, 403);
  await config({ paused: false, keyVersion: 'v2' });
  await send(a, blocked, 409);
  await config({ keyVersion: 'v1', balance: null });
  const challenge = await pair('challenge', { ...d.identity, loginId: randomUUID() });
  const renewed = await pair('complete', d.proof(challenge));
  await send(a, blocked, 401);
  await send(renewed, blocked, 409);
  const order = await issue(renewed, discovery('未决结果'));
  await send(renewed, order);
  await page(renewed, order, { outcome: 'UNKNOWN', error: 'READ_TIMEOUT' });
  await send(renewed, order, 409);
  const snapshot = await get(renewed);
  assert.equal(snapshot.jobs.find((j) => j.id === order.requestId).state, 'REVIEW');
  assert.ok(
    snapshot.jobs.every((j) => ['uid', 'fault', 'estimatedUsdMicros'].every((k) => k in j)),
  );
  assert.equal(
    await db.matrixSourceAttempt.count({
      where: { OR: [{ reserved: { not: 0n } }, { occupied: { not: 0n } }] },
    }),
    0,
  );
  console.log('PASS 转派、换会话、换 Key、暂停及结果不明禁止重发，日月零预算无拦截，金额占用为零');
  const manage = (headers = operator, code = 200) =>
    expect('/matrix/collection', undefined, headers, code);
  await manage(bearer(renewed), 403);
  const state = await manage();
  assert.equal(state.account.warning, 'UNKNOWN');
  assert.equal(state.stats.dispatched, 5);
  assert.ok(!JSON.stringify(state).includes('apiKey'));
  for (const [balance, warning] of [
    [0n, 'EMPTY'],
    [2999999n, 'CRITICAL'],
    [3000000n, 'LOW'],
    [10000000n, 'NORMAL'],
  ]) {
    await config({ balance });
    assert.equal((await manage()).account.warning, warning);
  }
  await config({ balance: 2000000n });
  const foreign = await db.organization.create({ data: { name: '隔离矩阵' } });
  const otherAdmin = await lab.admin('other-admin', foreign.id);
  assert.equal((await manage(otherAdmin)).creators.length, 0);
  const role = await lab.admin('member');
  await db.userOrganization.updateMany({
    where: { user: { email: 'member@example.test' } },
    data: { role: 'USER', matrixOperator: true },
  });
  await manage(role, 403);
  console.log('PASS 管理会话、矩阵隔离、汇总、余额未知与分级边界');
  for (const mode of [undefined, 'typo', 'tikhub']) {
    if (mode) process.env.MATRIX_COLLECTION_PROVIDER = mode;
    else delete process.env.MATRIX_COLLECTION_PROVIDER;
    assert.equal((await get(renewed)).provider, 'disabled');
    await issue(renewed, discovery('关闭'), 403);
    await lookup(renewed, g.requestId, 403);
  }
  process.env.MATRIX_COLLECTION_PROVIDER = 'mock';
  process.env.NODE_ENV = 'production';
  assert.equal((await get(renewed)).provider, 'disabled');
  process.env.NODE_ENV = 'test';
  console.log('PASS 缺省、配置错误、HTTP 正式源、生产模拟均禁用');
  if (process.argv.includes('--browser')) {
    const { verifyCollection } = await import('./matrix-collection.unified-browser.mjs');
    await verifyCollection(lab);
  }

  if (!process.argv.includes('--browser')) {
    for (const [source, query, uid] of [
      ['SIMILAR', 'SIMILAR:000432', '000133'],
      ['HOT', 'HOT:1', '000144'],
    ]) {
      const granted = await issue(renewed, discovery(query));
      await send(renewed, granted);
      await page(renewed, granted, {
        ...result,
        items: [{ platform: 'douyin', creatorUid: uid, source }],
      });
      assert.equal((await claim(b, uid, source)).result, 'OWNED_HERE');
      assert.deepEqual((await get(b)).creators.find((c) => c.uid === uid).sources, [source]);
    }
    await issue(renewed, discovery('HOT:'), 400);
    await issue(renewed, discovery('SIMILAR:not-a-uid'), 400);
    const platform = 'douyin';
    const where = { organizationId: station.organizationId, platform, creatorUid: uid };
    await db.matrixCatalogWork.createMany({
      data: Array.from({ length: 22 }, (_, i) => ({
        ...where,
        workId: '00089' + i,
        title: '已确认测试作品 ' + i,
        publishedAt: new Date(),
        durationMs: 9999,
        firstPage: 2,
        itemIndex: i + 10,
      })),
    });
    const ownerView = await get(renewed);
    assert.equal(ownerView.truncated, true);
    assert.equal(match(ownerView).catalog.items.length, 20);
    assert.equal(match(await get(b)).catalog.items.length, 0);
    await db.matrixSourceCreator.createMany({
      data: Array.from({ length: 105 }, (_, i) => ({
        organizationId: station.organizationId,
        platform,
        creatorUid: '0009900' + i,
      })),
    });
    const limited = await get(renewed);
    assert.equal(limited.creators.length, 100);
    assert.equal(limited.truncated, true);
    assert.equal((await manage()).creators.length, 100);
    console.log('PASS 相似、热榜、保留前缀、来源证据、100 条窗口、20 部作品、非持有人无明细');
    await issue(
      renewed,
      {
        ...wire.assigned.authorize.request,
        requestId: 'skip-profile',
        assignmentId: assigned.assignmentId,
      },
      409,
    );
    await db.matrixCreatorSource.create({
      data: {
        organizationId: station.organizationId,
        platform,
        creatorUid: '00099001',
        workstationId: b.workstationId,
        source: 'SEARCH',
        reference: 'unverified',
      },
    });
    await claim(b, '00099001', 'SEARCH', 403);
    console.log('PASS 已映射账号不能绕过目录，历史标签不代替发现原单');
  }
}
