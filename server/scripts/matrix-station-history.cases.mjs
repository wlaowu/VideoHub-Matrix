import test from 'node:test';
import assert from 'node:assert/strict';
import { lab } from './matrix-station-profile.cases.mjs';
const uid = '0012345678901234567890123';
const creator = { platform: 'douyin', creatorUid: uid };
const alias1 = '甲-首次下单',
  alias2 = '甲-第二次执行',
  alias3 = '甲-现在',
  targetAlias = '乙-接收时';
const orderBody = (requestId) => ({
  version: 1,
  scope: 'discovery',
  requestId,
  batchId: 'batch-1',
  policyVersion: 'p1',
  endpoint: 'mock.discovery.page',
  params: { platform: 'douyin', query: '测试' },
  position: { cursor: '0' },
});
async function setup(t, domain) {
  const L = lab(t, domain);
  const { store, devices } = L;
  const organizationId = L.orgs[0],
    accountId = 'sim-account';
  store.seed('matrixSourceAccount', {
    id: accountId,
    keyVersion: 'v1',
    accountRate: 100,
    endpointRate: 100,
    paused: false,
    balance: null,
    price: null,
  });
  store.seed('matrixSourcePolicy', {
    organizationId,
    accountId,
    version: 'p1',
    batchId: 'batch-1',
  });
  const checks = new Map();
  const limits = {
    take: async (a, endpoint) => ({ accountId: a.id, endpoint, issued: Date.now(), status: 200 }),
    saveCheck: async (k, v) => checks.set(k, v),
    readCheck: async (k) => checks.get(k),
  };
  // Use the same transactional management command that is invoked by the Web guard.
  const profile = (id, displayName) =>
    devices.rename(L.admin(organizationId), id, displayName, String(L.row(id).profileRevision));
  const da = L.machine('甲申请名'),
    db = L.machine('乙申请名');
  const a = await L.bearer(await da.enroll()),
    b = await L.bearer(await db.enroll());
  await profile(a.workstationId, alias1);
  await profile(b.workstationId, targetAlias);
  const orders = new domain.MatrixOrders(devices, limits);
  const refresh = async () => L.bearer(await da.login());
  return { ...L, a, b, da, profile, orders, limits, refresh, organizationId };
}
function facts(row) {
  return [row.workstationId, row.displayNameSnapshot];
}
async function replacement(t, domain) {
  const L = await setup(t, domain);
  const { a, b, orders, profile, advance, store } = L;
  const issued = await orders.authorize(a, orderBody('r1'));
  assert.equal(issued.decision, 'GRANTED');
  advance();
  await profile(a.workstationId, alias2);
  const waiter = await orders.authorize(b, orderBody('wait'));
  assert.equal(waiter.decision, 'WAIT');
  const prior = await orders.authorize(a, orderBody('r1'));
  assert.equal(prior.decision, 'WAIT');
  assert.equal(store.rows('matrixSourceAttempt').length, 1);
  const current = await L.refresh();
  advance();
  await assert.rejects(orders.lookup(a, 'r1'), { status: 401 });
  const next = await orders.authorize(current, orderBody('r2'));
  assert.equal(next.decision, 'GRANTED');
  assert.equal(next.orderId, issued.orderId);
  assert.notEqual(next.executionId, issued.executionId);
  advance();
  await profile(a.workstationId, alias3);
  assert.equal(store.rows('matrixSourceOrder').length, 1);
  assert.deepEqual(
    store.rows('matrixSourceRequest').map((r) => r.decision),
    ['GRANTED', 'WAIT', 'GRANTED'],
  );
  assert.deepEqual(
    store.rows('matrixSourceAttempt').map((r) => [r.state, r.reserved, r.occupied]),
    [
      ['SUPERSEDED', 0n, 0n],
      ['READY', 0n, 0n],
    ],
  );
  return L;
}
async function retry(t, domain) {
  const L = await setup(t, domain);
  const { a, devices, orders, store, limits, profile, advance } = L;
  const dispatch = new domain.MatrixDispatch(devices, limits),
    receipts = new domain.MatrixReceipts(devices),
    recovery = new domain.MatrixRecovery(devices);
  const { requestId, orderId, executionId, keyVersion } = await orders.authorize(
    a,
    orderBody('first'),
  );
  const ids = { version: 1, requestId, orderId, executionId };
  await dispatch.consume(a, { ...ids, keyVersion, provider: 'mock' });
  const timeout = { ...ids, receiptId: 'timeout', outcome: 'UNKNOWN', error: 'READ_TIMEOUT' };
  assert.equal((await receipts.save(a, timeout)).result, 'ACK');
  advance(299999);
  const lookup = () => domain.lookupRetry(devices, limits, a, requestId, Date.now());
  assert.equal((await lookup()).decision, 'REVIEW');
  await profile(a.workstationId, alias2);
  advance(1);
  const permit = await lookup();
  assert.equal(permit.decision, 'RECOVERY_ELIGIBLE');
  const { reason, previousExecutionId, recoveryCheck } = permit;
  const body = {
    version: 1,
    reason,
    orderId,
    previousExecutionId,
    recoveryCheck,
    requestId: 'retry',
    proof: {
      ended: true,
      localMissing: true,
      pendingMissing: true,
      cacheMissing: true,
      chargeUnknown: true,
    },
  };
  const authorize = () => domain.authorizeRetry(devices, limits, recovery, a, body);
  const extra = await authorize();
  assert.equal(extra.decision, 'GRANTED');
  assert.equal(extra.orderId, orderId);
  assert.notEqual(extra.executionId, executionId);
  advance();
  await profile(a.workstationId, alias3);
  assert.equal((await authorize()).decision, 'WAIT');
  assert.equal((await receipts.save(a, timeout)).result, 'ACK');
  assert.equal(store.rows('matrixSourceReceipt').length, 1);
  assert.equal(store.rows('matrixTikHubRecovery').length, 1);
  assert.deepEqual(
    store.rows('matrixSourceAttempt').map((r) => [r.state, r.occupied]),
    [
      ['TIMEOUT_UNKNOWN', 0n],
      ['READY', 0n],
    ],
  );
  return L;
}
async function move(t, domain, inject = false) {
  const L = await setup(t, domain);
  const { a, b, store, devices, organizationId } = L;
  const initial = await devices.assign(organizationId, creator, a.workstationId);
  const args = {
    workstationId: a.workstationId,
    assignmentId: initial.assignmentId,
    targetWorkstationId: b.workstationId,
  };
  if (inject) {
    store.failOnce('matrixStationAudit');
    await assert.rejects(L.action('transfer', args), /fixture: fail matrixStationAudit/);
    assert.equal(store.rows('matrixAssignment')[0].assignmentId, initial.assignmentId);
    assert.equal(store.rows('matrixStationAudit').filter((r) => r.action === 'transfer').length, 0);
  }
  const result = await L.action('transfer', args);
  assert.notEqual(result.assignmentId, initial.assignmentId);
  await assert.rejects(L.action('transfer', args), { status: 409 });
  await L.profile(a.workstationId, alias3);
  await L.profile(b.workstationId, '乙-现在');
  const events = (await L.overview()).history.filter((r) => r.action === 'transfer');
  assert.equal(events.length, 1);
  const event = events[0];
  assert.deepEqual(
    [event.workstationId, event.targetId, event.assignmentId, event.replacementId],
    [a.workstationId, b.workstationId, initial.assignmentId, result.assignmentId],
  );
  assert.equal(store.rows('matrixAssignment')[0].workstationId, b.workstationId);
  return { L, event };
}
export function historySuite(domain) {
  test('C3 | same order across WAIT and a stale unsent replacement; no duplicate charge', async (t) => {
    await replacement(t, domain);
  });
  test('H1 | original order, own request, WAIT alias, replacement request and executions each pin the right station/name', async (t) => {
    const { store, a, b } = await replacement(t, domain);
    const first = [a.workstationId, alias1],
      second = [a.workstationId, alias2];
    assert.deepEqual(
      {
        order: store.rows('matrixSourceOrder').map(facts),
        requests: store.rows('matrixSourceRequest').map(facts),
        attempts: store.rows('matrixSourceAttempt').map(facts),
      },
      {
        order: [first],
        requests: [first, [b.workstationId, targetAlias], second],
        attempts: [first, second],
      },
    );
  });
  test('C4 | real mock dispatch and timeout: no early permit, once at 300s, duplicate retry and receipt do not create records', async (t) => {
    await retry(t, domain);
  });
  test('H2 | retry after rename preserves original name and records a distinct execution snapshot', async (t) => {
    const { store, a } = await retry(t, domain);
    const first = [a.workstationId, alias1],
      second = [a.workstationId, alias2];
    assert.deepEqual(
      {
        order: store.rows('matrixSourceOrder').map(facts),
        requests: store.rows('matrixSourceRequest').map(facts),
        attempts: store.rows('matrixSourceAttempt').map(facts),
      },
      { order: [first], requests: [first, second], attempts: [first, second] },
    );
  });
  test('C5 | failed transfer audit rolls assignment back; retry changes grant once; stale transfer rejected', async (t) => {
    await move(t, domain, true);
  });
  test('H3 | transfer event records both names at transfer, not at approval or read', async (t) => {
    const { event } = await move(t, domain);
    assert.deepEqual(
      [event.displayNameSnapshot, event.targetDisplayNameSnapshot],
      [alias1, targetAlias],
    );
  });
  test('H4 | a history read must not rewrite the earlier execution labels after a later name change', async (t) => {
    const { store, organizationId } = await retry(t, domain);
    const history = await domain.historyPage(store.db, organizationId, {});
    assert.equal(history.total, 2);
    assert.equal(history.events.filter((e) => e.kind === 'TIMEOUT').length, 1);
    const items = Object.fromEntries(history.items.map((r) => [r.id, r.station]));
    const events = Object.fromEntries(
      history.events.filter((e) => e.kind === 'ORDER').map((e) => [e.requestId, e.station]),
    );
    const names = { first: alias1, retry: alias2 };
    assert.deepEqual({ items, events }, { items: names, events: names });
  });
  test('H5 | after renames, fresh login, same-login recovery, logout and unbind retain four point-in-time labels', async (t) => {
    const L = await setup(t, domain);
    const stationId = L.a.workstationId;
    const firstAuditCount = L.store.rows('matrixStationAudit').length;
    const request = L.row(stationId).bindingId;
    const binding = L.store.one('matrixPairing', { requestId: request });
    assert.equal(binding.state, 'BOUND');
    const c = await L.da.challenge();
    await L.da.complete(c);
    L.advance();
    await L.profile(stationId, alias2);
    const login = await L.da.complete(await L.da.challenge(c.loginId));
    L.advance();
    await L.profile(stationId, alias3);
    const actor = await L.bearer(login);
    await L.devices.logoutDevice(actor);
    L.advance();
    await L.profile(stationId, '甲-解绑时');
    await L.revoke(stationId);
    await L.profile(stationId, '甲-解绑后');
    const events = L.store
      .rows('matrixStationAudit')
      .slice(firstAuditCount)
      .filter((e) => e.action !== 'rename');
    assert.deepEqual(
      events.map((e) => e.action),
      ['login', 'recover', 'logout', 'unbind'],
    );
    assert.ok(events.every((e) => e.workstationId === stationId));
    assert.deepEqual(
      events.map((e) => e.displayNameSnapshot),
      [alias1, alias2, alias3, '甲-解绑时'],
    );
  });
  test('V4 | after transfer the current creator owner is the new display name, not the initial source or binding', async (t) => {
    const { L } = await move(t, domain);
    const { store, organizationId, a, b } = L;
    store.seed('matrixSourceCreator', {
      ...creator,
      organizationId,
      screening: 'PENDING',
      controlRevision: 0,
      blocked: false,
      identityConflict: false,
      lastSeen: new Date(),
      firstStationId: a.workstationId,
      sources: [],
      profile: null,
    });
    const [admin] = (await domain.creatorView(store.db, organizationId)).creators;
    const [old] = (await domain.creatorView(store.db, organizationId, a.workstationId)).creators;
    assert.equal(admin.workstationId, b.workstationId);
    assert.ok(admin.assignmentId);
    if (domain.MatrixDiscovery) assert.equal(admin.control.firstStationId, a.workstationId);
    assert.equal(old.assignmentId, null);
    assert.equal(old.control, undefined);
    assert.equal(admin.owner, '乙-现在');
  });
  if (domain.MatrixDiscovery)
    test('D1 | real 01-03 moderation: even a UID matching a historical station ID is not a transfer destination', async (t) => {
      const L = await setup(t, domain);
      const { store, devices, organizationId } = L;
      store.seed('matrixWorkstation', {
        id: uid,
        organizationId,
        identityRef: 'synthetic-legacy',
        displayName: '无关工作站',
      });
      store.seed('matrixSourceCreator', {
        organizationId,
        ...creator,
        screening: 'PENDING',
        controlRevision: 0,
        blocked: false,
        identityConflict: false,
        lastSeen: new Date(),
        firstStationId: L.a.workstationId,
      });
      const discovery = new domain.MatrixDiscovery(store.db, devices);
      const moderate = () =>
        discovery.admin(L.admin(organizationId), 'mock', 'moderation', {
          version: 1,
          uid,
          revision: 0,
          action: 'REVIEW',
          reason: '测试',
        });
      const r = await moderate();
      assert.equal(r.uid, uid);
      assert.equal(r.screening, 'REVIEW');
      await assert.rejects(moderate(), { status: 409 });
      const events = (await L.overview()).history.filter((e) => e.action === 'creatorREVIEW');
      assert.equal(events.length, 1);
      const [e] = events;
      assert.equal(e.targetId, uid);
      assert.equal(e.workstationId ?? null, null);
      assert.equal(e.targetDisplayNameSnapshot ?? null, null);
      assert.equal(store.rows('matrixSourceCreator')[0].firstStationId, L.a.workstationId);
      await assert.rejects(devices.assign(organizationId, creator, L.b.workstationId), {
        status: 403,
      });
    });
}
