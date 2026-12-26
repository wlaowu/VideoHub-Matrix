// Explicit, local-only HTTP + PostgreSQL tests. The connection adapter binds identity only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test, after } from 'node:test';
import { api, database, domain, prisma, schema, wire } from './matrix-collection.fixture.mjs';

const { redis } = await database();
prisma('db', 'push', '--skip-generate', '--schema', schema);
const { app, db, call, devices } = await api();
after(() => app.close());
const ledger = app.get(domain('collection').SourceBilling);
const { edge, assigned, discovery, workstation, creators } = wire;
const { timeout, rateLimited, terminal, charged, missing, v5, invalid } = edge;
const authorize = (a, body, status = 201) => call(a, assigned.authorize.path, body, status);
const receipt = (a, body, status = 200) => call(a, assigned.receipt.path, body, status);
const read = (a, id, status = 200) => call(a, 'collection/requests/' + id, undefined, status);
const find = (a, id, status = 200) => call(a, 'collection/receipts/' + id, undefined, status);
const attempt = (g) =>
  db.matrixSourceAttempt.findUniqueOrThrow({ where: { executionId: g.executionId } });
// Substitute only the IDs allocated by this run. All edge fields go over HTTP unchanged.
const bind = (value, { orderId, executionId, requestId }) => ({
  ...value,
  orderId,
  executionId,
  ...('requestId' in value ? { requestId } : {}),
});
async function setup() {
  const org = await db.organization.create({ data: { name: 'isolated' } });
  const accountId = org.id;
  await db.matrixSourceAccount.create({
    data: {
      id: accountId,
      keyVersion: 'k1',
      upper: 2000n,
      price: 1800n,
      balance: 20000000n,
      accountRate: 500,
      endpointRate: 500,
      policies: { create: { organizationId: org.id, version: 'p1', batchId: 'batch-1' } },
    },
  });
  const register = async (identityRef) => {
    const proof = { organizationId: org.id, identityRef };
    return {
      ...proof,
      ...(await call(proof, workstation.register.path, workstation.register.request)),
    };
  };
  const a = await register('a'),
    b = await register('b');
  const { assignment } = await call(a, creators.claim.path, creators.claim.request);
  const request = { ...assigned.authorize.request, assignmentId: assignment.assignmentId };
  return { a, b, org, accountId, register, request };
}
for (const entry of [timeout, rateLimited, terminal]) {
  test('edge ' + entry.request.receiptId, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T15:50:00.000Z') });
    const { a, request, accountId } = await setup();
    const grant = await authorize(a, request);
    const report = bind(entry.request, grant);
    const expected = bind(entry.response, grant);
    for (let i = 0; i < 2; i++)
      assert.deepEqual(await call(a, entry.path, report, entry.status), expected);
    const stored = await find(a, report.receiptId);
    const query = await read(a, grant.requestId);
    if (entry === terminal) {
      const hash = createHash('sha256')
        .update(JSON.stringify({ hasMore: false, items: report.items, nextPosition: null }))
        .digest('hex');
      assert.deepEqual(stored, { ...expected, pageSha256: hash });
      assert.deepEqual(query, {
        version: 1,
        orderId: grant.orderId,
        decision: 'REUSE',
        billing: 'ESTIMATED',
        items: report.items,
        nextPosition: null,
        hasMore: false,
      });
      await authorize(a, { ...request, requestId: 'past-end', position: { cursor: '30' } }, 409);
    } else {
      assert.deepEqual(stored, expected);
      assert.deepEqual(query, { version: 1, orderId: grant.orderId, decision: 'REVIEW' });
      assert.equal((await attempt(grant)).reserved, 2000n);
      if (entry === rateLimited) {
        const hold = await db.matrixSourceAlert.findFirstOrThrow({
          where: { accountId, reason: '429' },
        });
        assert.equal(hold.until.toISOString(), report.retryAt);
        assert.equal(hold.scope, request.endpoint);
      }
    }
  });
}
test('edge CHARGED / NOT_FOUND / 未知版本和旧字段', async () => {
  const { a, accountId, request } = await setup();
  for (const lookup of [read, find])
    assert.deepEqual(await lookup(a, 'missing', missing.status), missing.response);
  const grant = await authorize(a, request);
  const body = bind(assigned.receipt.request, grant);
  for (const wrong of [
    invalid.legacyTimeout,
    invalid.terminalPosition,
    { ...timeout.request, version: 2 },
    { ...rateLimited.request, error: 429 },
    { ...rateLimited.request, retryAt: '2026-12-31' },
    { ...rateLimited.request, retryAt: '2026-02-30T10:01:12Z' },
    { ...timeout.request, error: 'UNKNOWN_CODE' },
  ]) {
    assert.equal((await receipt(a, bind(wrong, grant), 400)).code, 'INVALID_INPUT');
  }
  assert.equal((await read(a, grant.requestId)).decision, 'WAIT');
  await ledger.charge(accountId, grant.executionId, 'trusted-line', 1500n);
  assert.deepEqual(await receipt(a, body), bind(charged, grant));
  assert.deepEqual(await find(a, body.receiptId), {
    ...bind(charged, grant),
    pageSha256: assigned.pageSha256,
  });
  assert.equal((await attempt(grant)).occupied, 1500n);
});
test('未知页和未知响应仅隔离当前原单', async () => {
  const { a } = await setup();
  for (const error of ['INVALID_PAGE', 'UNEXPECTED_RESPONSE', 'DISCONNECTED', '500']) {
    const g = await authorize(a, {
      ...discovery.authorize.request,
      requestId: error,
      params: { platform: 'douyin', query: error },
    });
    const failed = bind(
      { ...timeout.request, receiptId: 'receipt-' + error, outcome: 'ERROR', error },
      g,
    );
    assert.deepEqual(await receipt(a, failed), {
      ...bind(timeout.response, g),
      receiptId: failed.receiptId,
    });
    assert.equal((await attempt(g)).reserved, 2000n);
    assert.equal(
      (
        await authorize(
          a,
          {
            ...wire.recovery.request,
            orderId: g.orderId,
            previousExecutionId: g.executionId,
            requestId: 'retry-' + error,
          },
          200,
        )
      ).decision,
      'REVIEW',
    );
  }
});
test('V5 请求与回执必须连续、同类型、全字符串且每页最多十条', async () => {
  const { a, b } = await setup();
  const { request, page } = v5;
  const grant = await authorize(a, request);
  const body = bind({ ...assigned.receipt.request, ...page }, grant);
  await authorize(a, { ...request, requestId: 'numeric', position: invalid.numericPosition }, 400);
  for (const p of ['01', '0', '201'])
    await authorize(
      a,
      { ...request, requestId: 'wrong-' + p, position: { ...request.position, page: p } },
      400,
    );
  await authorize(
    a,
    { ...request, requestId: 'jump', position: { ...request.position, page: '3' } },
    409,
  );
  await receipt(a, { ...body, items: assigned.receipt.request.items }, 400);
  await receipt(a, { ...body, items: Array(11).fill(page.items[0]) }, 413);
  await receipt(a, { ...body, nextPosition: invalid.numericPosition }, 400);
  for (const nextPosition of [
    { cursor: '20' },
    request.position,
    { ...page.nextPosition, page: '3' },
    { ...page.nextPosition, page: '201' },
    { ...request.position, page: '2' },
  ]) {
    await receipt(a, { ...body, nextPosition }, nextPosition.page === '201' ? 400 : 409);
  }
  assert.deepEqual((await receipt(a, body)).nextPosition, page.nextPosition);
  assert.deepEqual((await read(a, request.requestId)).items, page.items);
  await authorize(
    b,
    { ...request, requestId: 'rewrite', position: { ...page.nextPosition, offset: '11' } },
    409,
  );
  const g2 = await authorize(b, { ...request, requestId: 'next', position: page.nextPosition });
  await receipt(b, bind({ ...body, receiptId: 'last', nextPosition: null, hasMore: false }, g2));
  assert.equal((await read(b, 'next')).nextPosition, null);
});
test('App 回执拒绝串用 V5、发现页、重复游标和跳过未读页', async () => {
  const { a, request } = await setup();
  const g = await authorize(a, request);
  const body = bind(assigned.receipt.request, g);
  await receipt(a, { ...body, ...v5.page, items: body.items }, 409);
  await receipt(a, { ...body, items: v5.page.items }, 400);
  await receipt(a, body);
  await authorize(a, { ...request, requestId: 'skip', position: { cursor: '30' } }, 409);
  const next = await authorize(a, { ...request, requestId: 'next', position: body.nextPosition });
  await receipt(
    a,
    bind({ ...body, receiptId: 'cycle', nextPosition: request.position }, next),
    409,
  );
  assert.equal((await read(a, 'next')).decision, 'WAIT');
});

test('跨日补发按当前会话和新申请号核权，原结果先到后失败只能补证', async (t) => {
  const midnight = Date.parse('2026-12-31T16:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: midnight - 300000 });
  const { org, accountId, a, b, register } = await setup();
  const g = await authorize(a, discovery.authorize.request);
  assert.deepEqual(await authorize(b, discovery.concurrent.request, 200), {
    ...discovery.concurrent.response,
    orderId: g.orderId,
  });
  const failure = bind(timeout.request, g);
  await receipt(a, failure);
  const recovery = {
    ...wire.recovery.request,
    orderId: g.orderId,
    previousExecutionId: g.executionId,
  };
  const proof = { localMissing: true, cacheMissing: true, chargeUnknown: true };
  await ledger.verifyMissing(org.id, g.executionId, proof);
  t.mock.timers.setTime(midnight - 1);
  assert.equal((await authorize(b, recovery, 200)).decision, 'WAIT');
  t.mock.timers.setTime(midnight);
  assert.equal((await authorize(b, recovery, 200)).decision, 'REVIEW');
  await ledger.verifyMissing(org.id, g.executionId, proof);
  const current = await register('b');
  assert.equal((await authorize(b, recovery, 401)).code, 'SESSION_INVALID');
  await authorize({ ...current, identityRef: 'a' }, recovery, 403);
  const extra = await authorize(current, recovery);
  assert.equal((await attempt(g)).budgetDate, '2026-12-31');
  assert.equal((await attempt(extra)).budgetDate, '2027-01-01');
  assert.equal(
    (await db.matrixTikHubRecoveryDay.findFirstOrThrow({ where: { accountId } })).budgetDate,
    '2027-01-01',
  );
  assert.deepEqual(await read(current, recovery.requestId), {
    version: 1,
    decision: 'WAIT',
    orderId: g.orderId,
  });
  await read(a, recovery.requestId, 403);
  await read(b, recovery.requestId, 401);
  assert.notEqual((await authorize(current, recovery, 200)).decision, 'GRANTED');
  const result = bind({ ...terminal.request, items: v5.page.items }, g);
  assert.equal((await receipt(a, result)).result, 'ACK');
  const late = bind({ ...rateLimited.request, receiptId: 'late-rate', error: '401' }, extra);
  delete late.scope;
  delete late.retryAt;
  assert.deepEqual(await receipt(current, late), {
    version: 1,
    orderId: g.orderId,
    executionId: extra.executionId,
    receiptId: late.receiptId,
    result: 'EVIDENCE_ONLY',
  });
  assert.equal(await db.matrixSourceAlert.count({ where: { accountId, blocking: true } }), 0);
  assert.deepEqual((await read(current, recovery.requestId)).items, result.items);
  assert.equal((await attempt(extra)).reserved, 2000n);
  assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: g.orderId } }), 2);
});

test('未知执行状态不得被回执推进或补发', async () => {
  const { a, request } = await setup();
  const g = await authorize(a, request);
  await db.matrixSourceAttempt.update({
    where: { executionId: g.executionId },
    data: { state: 'FUTURE' },
  });
  const unknown = await read(a, g.requestId);
  assert.equal(unknown.decision, 'REVIEW');
  const req = { ...wire.recovery.request, orderId: g.orderId, previousExecutionId: g.executionId };
  assert.equal((await authorize(a, req, 200)).decision, 'REVIEW');
  await receipt(a, bind(terminal.request, g), 409);
  assert.equal((await attempt(g)).reserved, 2000n);
  assert.deepEqual(await read(a, g.requestId), unknown);
});

test('同次执行换号补证不重复估算，不能篡改原页或用迟到故障停用账号', async () => {
  const { a, request, accountId } = await setup();
  const g = await authorize(a, request);
  const page = bind(terminal.request, g);
  const ack = await receipt(a, page);
  const original = await attempt(g);
  const repeat = { ...page, receiptId: 'repeated' };
  assert.equal((await receipt(a, repeat)).result, 'EVIDENCE_ONLY');
  await receipt(a, { ...page, receiptId: 'mutated', items: [] }, 409);
  const fault = bind({ ...timeout.request, error: '401', outcome: 'ERROR', receiptId: 'late' }, g);
  assert.equal((await receipt(a, fault)).result, 'EVIDENCE_ONLY');
  assert.equal(await db.matrixSourceAlert.count({ where: { accountId } }), 0);
  assert.deepEqual(await attempt(g), original);
  assert.deepEqual(await receipt(a, page), ack);
  assert.deepEqual((await read(a, g.requestId)).items, page.items);
});

for (const kind of ['session', 'assignment']) {
  test('补发在 Redis 返回后再次核对 ' + kind, async (t) => {
    const now = Date.parse('2027-01-01T01:00:00Z');
    t.mock.timers.enable({ apis: ['Date'], now });
    const { org, a, b, register, request } = await setup();
    const g = await authorize(a, kind === 'session' ? discovery.authorize.request : request);
    await receipt(a, bind(timeout.request, g));
    t.mock.timers.setTime(now + 300000);
    await ledger.verifyMissing(org.id, g.executionId, {
      localMissing: true,
      cacheMissing: true,
      chargeUnknown: true,
    });
    const limits = app.get(domain('collection/limits').SourceLimits);
    const take = limits.take.bind(limits);
    t.mock.method(limits, 'take', async (...args) => {
      const ticket = await take(...args);
      if (kind === 'session') await register('a');
      else await devices.assign(org.id, request.params, b.workstationId, request.assignmentId);
      return ticket;
    });
    const req = {
      ...wire.recovery.request,
      orderId: g.orderId,
      previousExecutionId: g.executionId,
    };
    assert.equal(
      (await authorize(a, req, kind === 'session' ? 401 : 409)).code,
      kind === 'session' ? 'SESSION_INVALID' : 'ASSIGNMENT_CHANGED',
    );
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: g.orderId } }), 1);
    assert.equal(await db.matrixTikHubRecovery.count({ where: { orderId: g.orderId } }), 0);
    assert.equal((await attempt(g)).reserved, 2000n);
  });
}

test('补发日额度与普通预留之间跨午夜必须整笔回滚', async (t) => {
  const midnight = Date.parse('2028-02-29T16:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: midnight - 300001 });
  const { a, org, accountId } = await setup();
  const g = await authorize(a, discovery.authorize.request);
  await receipt(a, bind(timeout.request, g));
  t.mock.timers.setTime(midnight - 1);
  await ledger.verifyMissing(org.id, g.executionId, {
    localMissing: true,
    cacheMissing: true,
    chargeUnknown: true,
  });
  const recovery = app.get(domain('recovery').MatrixRecovery);
  const authorizeOriginal = recovery.authorize.bind(recovery);
  t.mock.method(recovery, 'authorize', (session, req, book, assignment) => {
    const reserve = book.reserveExecution.bind(book);
    return authorizeOriginal(
      session,
      req,
      {
        ...book,
        reserveExecution(...args) {
          t.mock.timers.setTime(midnight);
          return reserve(...args);
        },
      },
      assignment,
    );
  });
  const req = { ...wire.recovery.request, orderId: g.orderId, previousExecutionId: g.executionId };
  assert.equal((await authorize(a, req, 200)).decision, 'REVIEW');
  assert.equal(await db.matrixTikHubRecoveryDay.count({ where: { accountId } }), 0);
  assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: g.orderId } }), 1);
  const extra = await authorize(a, req);
  assert.equal((await attempt(extra)).budgetDate, '2028-03-01');
  assert.equal(
    (await db.matrixTikHubRecoveryDay.findFirstOrThrow({ where: { accountId } })).budgetDate,
    '2028-03-01',
  );
});

test('已确认页状态异常时停止复用，不得签发新单', async () => {
  const { a, request } = await setup();
  const grant = await authorize(a, request);
  await receipt(a, bind(terminal.request, grant));
  await db.matrixSourceAttempt.update({
    where: { executionId: grant.executionId },
    data: { state: 'FUTURE' },
  });
  assert.deepEqual(await read(a, grant.requestId), {
    version: 1,
    orderId: grant.orderId,
    decision: 'REVIEW',
  });
  assert.equal(
    (await authorize(a, { ...request, requestId: 'duplicate' }, 200)).decision,
    'REVIEW',
  );
});

test('V5 经 HTTP 连读到第 200 页，禁止越过上限', async () => {
  const { a } = await setup();
  let position = v5.request.position;
  for (let n = 1; n <= 200; n++) {
    const req = { ...v5.request, position, requestId: 'chain-' + n };
    const grant = await authorize(a, req);
    const nextPosition = {
      ...position,
      offset: String(10 * n + 1).padStart(4, '0'),
      page: String(n + 1),
    };
    const page = bind(
      { ...assigned.receipt.request, ...v5.page, receiptId: 'page-' + n, nextPosition },
      grant,
    );
    if (n === 200) {
      await receipt(a, page, 400);
      await authorize(a, { ...req, position: nextPosition, requestId: 'overflow' }, 400);
      assert.equal((await read(a, req.requestId)).decision, 'WAIT');
      const invalidPage = bind({ ...timeout.request, error: 'INVALID_PAGE' }, grant);
      assert.equal((await receipt(a, invalidPage)).billing, 'REVIEW');
      assert.equal((await attempt(grant)).reserved, 2000n);
    } else assert.deepEqual((await receipt(a, page)).nextPosition, nextPosition);
    position = nextPosition;
  }
});

test('App 申请和回执只接受 1 到 256 位十进制游标并保留前导零', async () => {
  const { a, request } = await setup();
  const grant = await authorize(a, request);
  const body = bind(assigned.receipt.request, grant);
  for (const cursor of ['abc', '1.5', '+01', '１２', '', '1'.repeat(257), 1]) {
    const position = { cursor };
    await authorize(a, { ...request, requestId: 'bad-cursor', position }, 400);
    await receipt(a, { ...body, nextPosition: position }, 400);
  }
  const position = { cursor: '0'.repeat(255) + '1' };
  assert.deepEqual((await receipt(a, { ...body, nextPosition: position })).nextPosition, position);
  await authorize(a, { ...request, requestId: 'exact-cursor', position });
});

const v5Receipt = (grant, nextPosition) =>
  bind(
    { ...assigned.receipt.request, ...v5.page, receiptId: 'page-' + grant.requestId, nextPosition },
    grant,
  );

test('V5 首屏可用空标记，续页原样保存 300 字节 backtrace 并拒绝空标记', async () => {
  const { a, b } = await setup();
  const position = { ...v5.request.position, search_id: '', backtrace: '' };
  const grant = await authorize(a, { ...v5.request, position });
  const next = { ...v5.page.nextPosition, backtrace: '界'.repeat(100) };
  for (const key of ['search_id', 'backtrace']) {
    const empty = { ...next, [key]: '' };
    await receipt(a, v5Receipt(grant, empty), 400);
    await authorize(b, { ...v5.request, requestId: 'invalid-empty', position: empty }, 400);
  }
  const body = v5Receipt(grant, next);
  assert.deepEqual((await receipt(a, body)).nextPosition, next);
  assert.deepEqual((await read(a, grant.requestId)).nextPosition, next);
  await authorize(b, { ...v5.request, requestId: 'continue', position: next });
});

test('V5 不透明字段按 UTF-8 字节计限，offset 按十进制原串校验', async () => {
  const { a } = await setup();
  const grant = await authorize(a, v5.request);
  const next = {
    offset: '0'.repeat(255) + '9',
    search_id: ' ' + '中'.repeat(341),
    backtrace: '🚀'.repeat(1023) + '+/= ',
    page: '2',
  };
  for (const invalid of [
    { offset: '12x' },
    { offset: '' },
    { offset: '0'.repeat(257) },
    { offset: 1 },
    { search_id: next.search_id + 'a' },
    { backtrace: next.backtrace + 'b' },
    { search_id: 1 },
    { search_id: ['a', 'b'] },
    { backtrace: '\ud800' },
    { backtrace: null },
  ]) {
    const position = { ...next, ...invalid };
    await receipt(a, v5Receipt(grant, position), 400);
    await authorize(a, { ...v5.request, requestId: 'bad-position', position }, 400);
  }
  assert.deepEqual((await receipt(a, v5Receipt(grant, next))).nextPosition, next);
  assert.deepEqual((await read(a, grant.requestId)).nextPosition, next);
  await authorize(a, { ...v5.request, requestId: 'at-limit', position: next });
});

test('V5 同 offset 不同游标与回退 offset 可续读，跨工作站按完整三元组防止 A→B→A', async () => {
  const { a, b, org } = await setup();
  const first = v5.request.position;
  const g1 = await authorize(a, v5.request);
  const second = { ...first, backtrace: 'changed', page: '2' };
  assert.deepEqual((await receipt(a, v5Receipt(g1, second))).nextPosition, second);
  const g2 = await authorize(b, { ...v5.request, requestId: 'second', position: second });
  for (const seen of [first, second]) {
    const result = await receipt(b, v5Receipt(g2, { ...seen, page: '3' }), 409);
    assert.equal(result.code, 'CURSOR_REPEATED');
  }
  assert.equal((await read(b, 'second')).decision, 'WAIT');
  assert.equal((await attempt(g2)).reserved, 2000n);
  assert.equal(await db.matrixSourceReceipt.count({ where: { organizationId: org.id } }), 1);
  const third = { ...second, search_id: '00002', page: '3' };
  await receipt(b, v5Receipt(g2, third));
  const g3 = await authorize(a, { ...v5.request, requestId: 'third', position: third });
  const fourth = { ...third, offset: '0000', page: '4' };
  await receipt(a, v5Receipt(g3, fourth));
  const g4 = await authorize(b, { ...v5.request, requestId: 'fourth', position: fourth });
  await receipt(b, v5Receipt(g4, { ...first, page: '5' }), 409);
  const fifth = { ...fourth, offset: '0', page: '5' };
  await receipt(b, v5Receipt(g4, fifth));
  assert.deepEqual((await read(b, 'fourth')).nextPosition, fifth);
  const other = await authorize(a, {
    ...v5.request,
    params: { ...v5.request.params, query: 'independent' },
    requestId: 'other-chain',
  });
  assert.deepEqual((await receipt(a, v5Receipt(other, second))).nextPosition, second);
});

test('V5 不透明字符串中的 U+0000 经 JSONB、摘要、重放和续页原样往返', async () => {
  const { a } = await setup();
  const first = { ...v5.request.position, search_id: 'a\0b' };
  const grant = await authorize(a, { ...v5.request, position: first });
  const nextPosition = { ...first, backtrace: '\0b\0', page: '2' };
  const body = v5Receipt(grant, nextPosition);
  const ack = await receipt(a, body);
  assert.deepEqual(ack.nextPosition, nextPosition);
  assert.deepEqual(await receipt(a, body), ack);
  const canonical = {
    hasMore: true,
    items: body.items.map(({ creatorUid, platform, source }) => ({ creatorUid, platform, source })),
    nextPosition: {
      backtrace: nextPosition.backtrace,
      offset: first.offset,
      page: '2',
      search_id: first.search_id,
    },
  };
  const pageSha256 = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  assert.deepEqual(await find(a, body.receiptId), { ...ack, pageSha256 });
  assert.deepEqual((await read(a, grant.requestId)).nextPosition, nextPosition);
  const second = await authorize(a, {
    ...v5.request,
    requestId: 'page-two',
    position: nextPosition,
  });
  await receipt(a, v5Receipt(second, { ...first, page: '3' }), 409);
});

test('A4-09 跨矩阵同号遇 Redis 超时，仅本站有意图时可查缺并按原文恢复一次', async () => {
  const A = await setup();
  const D = await setup();
  const request = discovery.authorize.request;
  const { requestId } = request;
  const original = await authorize(A.a, request);
  await receipt(A.a, bind({ ...terminal.request, items: v5.page.items }, original));
  const originalPage = await read(A.a, requestId);
  assert.equal(originalPage.decision, 'REUSE');
  const denied = { version: 1, code: 'STATION_DENIED' };
  for (const actor of [A.b, D.a]) assert.deepEqual(await read(actor, requestId, 403), denied);

  redis('CLIENT', 'PAUSE', '4000', 'ALL');
  try {
    const failed = await Promise.all([request, D.request].map((q) => authorize(D.a, q, 503)));
    for (const response of failed)
      assert.deepEqual(response, { version: 1, code: 'LIMIT_UNAVAILABLE' });
  } finally {
    redis('CLIENT', 'UNPAUSE');
  }
  const where = { organizationId: D.org.id, workstationId: D.a.workstationId, requestId };
  assert.equal(await db.matrixSourceIntent.count({ where }), 1);
  assert.equal(await db.matrixSourceRequest.count({ where }), 0);
  assert.equal(await db.matrixSourceAttempt.count({ where }), 0);

  const current = await D.register('a');
  assert.equal((await read(D.a, requestId, 401)).code, 'SESSION_INVALID');
  assert.deepEqual(await read({ ...current, identityRef: 'b' }, requestId, 403), denied);
  assert.deepEqual(await read(D.b, requestId, 403), denied);
  await devices.assign(D.org.id, D.request.params, D.b.workstationId, D.request.assignmentId);
  assert.equal((await authorize(current, D.request, 409)).code, 'ASSIGNMENT_CHANGED');
  assert.deepEqual(await read(current, requestId, missing.status), missing.response);
  const changed = { ...request, params: { ...request.params, query: 'changed' } };
  assert.equal((await authorize(current, changed, 409)).code, 'REQUEST_CONFLICT');
  assert.deepEqual(await read(current, requestId, missing.status), missing.response);

  const race = await Promise.all([authorize(current, request, 0), authorize(current, request, 0)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 201]);
  const grant = race.find((r) => r.status === 201).value;
  assert.equal(grant.decision, 'GRANTED');
  assert.notEqual(grant.orderId, original.orderId);
  const waiting = { version: 1, orderId: grant.orderId, decision: 'WAIT' };
  assert.deepEqual(race.find((r) => r.status === 200).value, waiting);
  assert.deepEqual(await read(current, requestId), waiting);
  assert.deepEqual(await authorize(current, request, 200), waiting);
  assert.deepEqual(await read(D.b, requestId, 403), denied);
  assert.equal((await attempt(grant)).reserved, 2000n);
  assert.deepEqual(await read(A.a, requestId), originalPage);
  assert.deepEqual(await authorize(A.a, request, 200), originalPage);
  for (const organizationId of [A.org.id, D.org.id]) {
    assert.equal(await db.matrixSourceOrder.count({ where: { organizationId } }), 1);
    assert.equal(await db.matrixSourceAttempt.count({ where: { organizationId } }), 1);
  }
});
