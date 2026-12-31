import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { wire } from './matrix-collection.fixture.mjs';
const require = createRequire(import.meta.url);
export async function balanceCases({
  db,
  api,
  accountId,
  service,
  a,
  b,
  client,
  request,
  cfg,
  restart,
}) {
  const {
    SourceMonitor,
    SourceBilling,
  } = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/collection');
  const monitor = service(SourceMonitor);
  const billing = service(SourceBilling);
  const live = () => api.call('availability');
  const term = () => ({
    ...wire.discovery.authorize.request,
    requestId: randomUUID(),
    params: { platform: 'douyin', query: randomUUID() },
  });
  const due = () => cfg({ checkedAt: new Date(Date.now() - 600001) });
  const check = async (value, warning) => {
    await due();
    let count = 0;
    const run = () =>
      monitor.poll(accountId, async () => {
        count++;
        return value;
      });
    await Promise.all([run(), run()]);
    await run();
    assert.equal(count, 1);
    const state = await live();
    assert.equal(state.warning, warning);
    assert.equal(state.balanceUsdMicros, value?.toString() ?? null);
    assert.equal((await client(b).call('availability')).warning, state.warning);
    return state;
  };
  await check(10000000n, 'NORMAL');
  await check(9999999n, 'LOW');
  await check(3000000n, 'LOW');
  const low = await check(2999999n, 'CRITICAL');
  assert.ok(low.lastSuccess);
  const unknown = await check(null, 'UNKNOWN');
  assert.equal(unknown.lastSuccess, low.lastSuccess);
  const one = await api.issue(term()),
    two = await client(b).issue(term());
  await check(0n, 'EMPTY');
  await check(null, 'UNKNOWN');
  const paused = term();
  assert.equal((await api.grant(paused, 200)).decision, 'PAUSED');
  await check(100n, 'CRITICAL');
  await api.grant(paused);
  await api.report(one, { outcome: 'ERROR', error: '402' });
  const blocked = term();
  assert.equal((await api.grant(blocked, 200)).decision, 'PAUSED');
  await due();
  await monitor.poll(accountId, async () => {
    await client(b).report(two, { outcome: 'ERROR', error: '402' });
    return 20000000n;
  });
  assert.ok((await live()).holds.some((r) => r.reason === '402'));
  await check(null, 'UNKNOWN');
  assert.equal((await api.grant(blocked, 200)).decision, 'PAUSED');
  await check(1n, 'CRITICAL');
  assert.equal((await api.grant(blocked)).decision, 'GRANTED');
  assert.equal((await api.lookup(one)).decision, 'REVIEW');
  const expired = await api.issue(term());
  await api.report(expired, { outcome: 'ERROR', error: '402' });
  assert.equal((await client(b).grant(term(), 200)).decision, 'PAUSED');
  const waiting = await db.matrixSourceWait.findMany({
    where: { accountId, state: 'RECHECK', resumedAt: null },
  });
  console.log('pending live batch', waiting.length);
  assert.ok(waiting.length > 0);
  const task = waiting[0];
  await cfg({ accountRate: 1, endpointRate: 1 });
  await db.matrixSourceWait.createMany({
    data: [1, 2].map((i) => ({ ...task, taskId: 'other-' + i })),
  });
  await check(20000000n, 'NORMAL');
  const batch = await db.matrixSourceWait.findMany({
    where: { accountId, state: 'RECHECK', resumedAt: { not: null } },
    orderBy: { resumedAt: 'desc' },
  });
  assert.ok(batch.length >= 3);
  assert.ok(batch[0].resumedAt.getTime() - batch[1].resumedAt.getTime() >= 1000);
  await cfg({ accountRate: 500, endpointRate: 400 });
  const round = async (reason, scope = 'mock.discovery.page') =>
    db.matrixSourceAlert.findFirstOrThrow({ where: { accountId, scope, reason } });
  const r1 = await api.issue(term()),
    r2 = await api.issue(term()),
    r3 = await api.issue(term());
  const at = new Date(Date.now() + 90000).toISOString();
  await api.report(r1, { outcome: 'ERROR', error: '429', scope: 'endpoint', retryAt: at });
  const old = await round('429');
  await api.report(r2, {
    outcome: 'ERROR',
    error: '429',
    scope: 'endpoint',
    retryAt: new Date(Date.now() + 9000).toISOString(),
  });
  const fresh = await round('429');
  assert.equal(fresh.until.toISOString(), at);
  assert.equal(fresh.hits, 2);
  assert.equal(
    await billing.resolveHold(accountId, old.scope, '429', old.lastCheck, 'rotated'),
    false,
  );
  const denied = await request('/api/account/v1/collection/authorize', term(), {
    authorization: 'Bearer ' + b.accessToken,
  });
  assert.equal(denied.status, 429);
  assert.ok(Number(denied.headers.get('retry-after')) >= 80);
  await api.report(r3, { outcome: 'ERROR', error: '401' });
  const bad = await round('401', 'account');
  await due();
  let calls = 0;
  await monitor.poll(accountId, async () => {
    calls++;
    return 100n;
  });
  assert.equal(calls, 0);
  assert.equal(
    await billing.resolveHold(accountId, 'account', '401', bad.lastCheck, 'rotated', 'new-version'),
    true,
  );
  assert.equal(
    await billing.resolveHold(accountId, 'account', '401', bad.lastCheck, 'rotated', 'new-version'),
    false,
  );
  await restart();
  assert.ok((await live()).holds.some((h) => h.reason === '429' && h.until === at));
  await api.grant(term(), 429);
  await db.matrixSourceAlert.update({
    where: { accountId_scope_reason: { accountId, scope: fresh.scope, reason: '429' } },
    data: { until: new Date(0) },
  });
  const success = await api.issue(term());
  await api.report(success, { outcome: 'PAGE', items: [], hasMore: false, nextPosition: null });
  const again = await api.issue(term());
  await api.report(again, { outcome: 'ERROR', error: '429', scope: 'endpoint' });
  const current = await round('429');
  assert.equal(current.hits, 1);
  assert.ok(current.until.getTime() > Date.now());
  assert.equal(
    await service(SourceBilling).resolveHold(
      accountId,
      fresh.scope,
      '429',
      fresh.lastCheck,
      'new-version',
    ),
    false,
  );
  const other = {
    ...wire.catalog.profile.intent,
    requestId: randomUUID(),
    params: { platform: 'douyin', secUserId: 'another' },
  };
  const allowed = await api.issue(other);
  await api.report(allowed, { outcome: 'ERROR', error: '403', scope: 'endpoint' });
  assert.equal(
    (
      await api.grant(
        { ...other, requestId: randomUUID(), params: { platform: 'douyin', secUserId: 'blocked' } },
        200,
      )
    ).reason,
    '403',
  );
  assert.equal((await live()).holds.filter((r) => r.scope !== 'account').length, 2);
  console.log(
    'PASS 10min 单账号并发刷新、UNKNOWN、临界价、恢复轮次、旧查询、两站、账号与接口独立限流',
  );
}
