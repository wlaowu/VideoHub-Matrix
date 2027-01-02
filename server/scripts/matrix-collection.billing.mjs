import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { domain, wire } from './matrix-collection.fixture.mjs';

export async function billing({
  app,
  db,
  auth,
  report,
  attempt,
  a,
  b,
  c,
  policy,
  page,
  lookup,
  claim,
  accountId,
  redis,
  restartRedis,
}) {
  const ledger = app.get(domain('collection').SourceBilling);
  const at = Date.parse('2028-01-31T15:59:50Z');
  const start = at - 48 * 3600000;
  mock.timers.enable({ apis: ['Date'], now: start });
  try {
    const q = (id) => ({
      ...wire.discovery.authorize.request,
      requestId: id,
      params: { platform: 'douyin', query: id },
    });
    const empty = { items: [], nextPosition: null, hasMore: false };
    for (const id of ['estimate-one', 'estimate-two']) {
      const grant = await auth(a, q(id), 201);
      await report(a, page(grant, id, empty));
      assert.equal((await attempt(grant)).estimate, 1800n);
    }
    const missing = await auth(a, q('pending'), 201);
    await report(a, {
      version: 1,
      orderId: missing.orderId,
      executionId: missing.executionId,
      requestId: 'pending',
      receiptId: 'mixed-pending',
      outcome: 'UNKNOWN',
      error: 'READ_TIMEOUT',
    });
    const mixed = {
      accountId,
      start: new Date(start),
      end: new Date(start + 600000),
      currency: 'USD',
      basis: 'TIKHUB',
      total: 3500n,
      revision: 1,
    };
    mock.timers.setTime(start + 600000);
    for (let i = 0; i < 2; i++) assert.equal((await ledger.statement(mixed)).comparable, null);
    assert.equal(await db.matrixSourceBill.count(), 1);
    const sum = await db.matrixSourceAttempt.aggregate({
      where: { accountId, createdAt: { gte: mixed.start, lt: mixed.end } },
      _sum: { occupied: true, estimate: true, reserved: true },
    });
    assert.deepEqual(sum._sum, { occupied: 6000n, estimate: 3600n, reserved: 2000n });
    assert.equal((await attempt(missing)).actual, null);
    mock.timers.setTime(at);
    const race = async (name) => {
      const responses = await Promise.all([auth(a, q(name + '-a'), 0), auth(c, q(name + '-c'), 0)]);
      assert.equal(responses.filter((r) => r.status === 201).length, 1);
      const grant = responses.find((r) => r.status === 201).value;
      const paused = responses.find((r) => r.status === 200).value;
      assert.equal(paused.decision, 'PAUSED');
      return { grant, paused, actor: grant.requestId.endsWith('-a') ? a : c };
    };
    await policy({ daily: 3000n, monthly: 11000n });
    const first = await race('daily');
    assert.equal(first.paused.reason, 'DAILY');
    await policy({ daily: 7000n, monthly: 11000n });
    const second = await race('monthly');
    assert.equal(second.paused.reason, 'MONTHLY');
    assert.equal((await attempt(first.grant)).budgetDate, '2028-01-31');
    mock.timers.setTime(at + 12000);
    const normal = await auth(b, q('feb'), 201);
    assert.equal((await attempt(normal)).budgetMonth, '2028-02');
    await report(first.actor, page(first.grant, 'jan-one', empty));
    await ledger.charge(accountId, second.grant.executionId, 'bill-line-2', 1500n);
    const early = await report(second.actor, page(second.grant, 'jan-two', empty));
    assert.equal(early.billing, 'CHARGED');
    await ledger.charge(accountId, second.grant.executionId, 'bill-line-2', 1500n);
    assert.equal(
      (await ledger.charge(accountId, second.grant.executionId, 'bill-line-2', 1700n)).code,
      'CHARGE_CONFLICT',
    );
    assert.equal((await attempt(second.grant)).occupied, 1500n);
    assert.equal((await attempt(first.grant)).occupied, 2000n);
    const bill = {
      accountId,
      start: new Date('2028-01-30T16:00:00Z'),
      end: new Date('2028-01-31T16:00:00Z'),
      currency: 'USD',
      basis: 'TIKHUB',
      total: 3500n,
      revision: 1,
    };
    assert.equal((await ledger.statement(bill)).difference, 200n);
    await ledger.statement(bill);
    assert.equal(
      await db.matrixSourceBill.count({ where: { start: bill.start, end: bill.end } }),
      1,
    );
    assert.equal(
      (await ledger.statement({ ...bill, total: 3200n, revision: 2 })).difference,
      -100n,
    );
    assert.equal(
      (await ledger.statement({ ...bill, revision: 3, basis: 'OTHER' })).comparable,
      null,
    );
    assert.equal((await ledger.latestBill(accountId, bill.start, bill.end)).revision, 3);
    assert.equal(
      await ledger.latestBill(accountId, bill.end, new Date('2028-02-01T16:00:00Z')),
      null,
    );
    const partial = { ...bill, start: bill.end, end: new Date('2028-02-01T16:00:00Z') };
    assert.equal((await ledger.statement(partial)).comparable, null);
    assert.equal((await attempt(normal)).reserved, 2000n);
    assert.equal((await lookup(first.actor, first.grant.requestId)).billing, 'ESTIMATED');
    console.log('PASS A4-07/08 · 跨矩阵日月竞争与跨期，实扣先到、金额冲突、账单去重/修订/不可比');
    await policy({ daily: null, monthly: null });
    const failure = async (actor, grant, error, extra = {}) =>
      report(actor, {
        version: 1,
        requestId: grant.requestId,
        orderId: grant.orderId,
        executionId: grant.executionId,
        receiptId: 'fault-' + grant.requestId,
        outcome: 'ERROR',
        error,
        ...extra,
      });
    await failure(b, normal, '429', {
      scope: 'endpoint',
      retryAt: new Date(at + 60000).toISOString(),
    });
    assert.equal((await auth(a, q('limited'), 429)).code, 'RATE_LIMITED');
    await restartRedis();
    assert.equal((await auth(a, q('limited'), 429)).code, 'RATE_LIMITED');
    assert.equal((await lookup(b, 'feb')).decision, 'REVIEW');
    mock.timers.setTime(at + 61000);
    const allowed = await auth(a, q('limited'), 201);
    assert.equal((await attempt(normal)).reserved, 2000n);
    await failure(a, allowed, '402');
    assert.equal((await auth(a, q('held'))).reason, '402');
    const tasks = Array.from({ length: 500 }, (_, i) => ({
      workstationId: 'device-' + (i % 20),
      taskId: 'task-' + i,
      state: ['MANUAL', 'REVIEW', 'UNSETTLED'][i] ?? 'WAITING',
    }));
    await ledger.affected(accountId, '402', tasks);
    await ledger.affected(accountId, '402', tasks);
    assert.deepEqual(await ledger.counts(accountId, '402'), { workstations: 20, tasks: 500 });
    assert.equal((await ledger.balance(accountId, 2900000n)).level, 'CRITICAL');
    assert.equal((await ledger.balance(accountId, 9000000n)).level, 'WARNING');
    const unknown = await ledger.balance(accountId, null);
    assert.equal(unknown.level, 'UNKNOWN');
    assert.ok(unknown.lastSuccess);
    assert.equal((await auth(a, q('held'))).decision, 'PAUSED');
    await policy({ daily: 0n });
    await ledger.balance(accountId, 20000000n);
    assert.equal((await auth(a, q('held'))).reason, 'DAILY');
    assert.equal(
      (await auth(a, { ...q('held'), position: { cursor: '9' } }, 409)).code,
      'REQUEST_CONFLICT',
    );
    assert.deepEqual(await ledger.resumeBatch(accountId, '402', 40), []);
    await policy({ daily: null });
    const ready = await ledger.resumeBatch(accountId, '402', 40);
    assert.equal(ready.length, 40);
    assert.ok(ready.every((row) => !['task-0', 'task-1', 'task-2'].includes(row.taskId)));
    assert.equal((await ledger.counts(accountId, '402')).tasks, 460);
    const again = await auth(a, q('held'), 201);
    await failure(a, again, '404');
    const authFail = await auth(a, q('key-fault'), 201);
    await failure(a, authFail, '401');
    assert.equal((await auth(c, q('key-block'))).reason, '401');
    await ledger.restore(accountId, 'account', '401', 'verified-new-key');
    const forbidden = await auth(b, q('forbidden'), 201);
    await failure(b, forbidden, '403', { scope: 'endpoint' });
    assert.equal((await auth(a, q('denied'))).reason, '403');
    const { assignment } = await claim(c);
    await auth(
      c,
      {
        ...wire.assigned.authorize.request,
        requestId: 'other-endpoint',
        assignmentId: assignment.assignmentId,
      },
      201,
    );
    await ledger.restore(accountId, 'mock.discovery.page', '403', 'verified-permission');
    const unknownFee = await auth(a, q('unknown-fee'), 201);
    await failure(a, unknownFee, '500');
    assert.equal((await attempt(unknownFee)).reserved, 2000n);
    assert.equal((await auth(a, q('unknown-fee'))).decision, 'REVIEW');
    console.log('PASS A4-10 · 持久 429、402 合并 20 台 500 任务、充值不重置预算、401/403/404/500');
    const lost = q('lost');
    const once = await auth(a, lost, 201);
    await policy({ keyVersion: 'rotated' });
    assert.equal((await lookup(a, lost.requestId)).decision, 'WAIT');
    assert.equal(
      (await auth(b, { ...lost, batchId: 'new-round', requestId: 'duplicate-lost' })).orderId,
      once.orderId,
    );
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: once.orderId } }), 1);
    mock.timers.setTime(at + 65000);
    await ledger.balance(accountId, 3000n);
    const funds = await Promise.all([auth(a, q('remaining-a'), 0), auth(c, q('remaining-c'), 0)]);
    assert.equal(funds.filter((r) => r.status === 201).length, 1, '余额快照不得被跨矩阵并发透支');
    assert.equal(funds.find((r) => r.status === 200).value.reason, 'BALANCE');
    await ledger.balance(accountId, 20000000n);
    mock.timers.setTime(at + 70000);
    await policy({ accountRate: 1, endpointRate: 1 });
    redis('FLUSHDB');
    await auth(a, q('rate1'), 201);
    assert.equal((await auth(b, q('rate2'), 429)).code, 'RATE_LIMITED');
    redis('FLUSHDB');
    assert.equal((await auth(b, q('rate2'), 429)).code, 'RATE_LIMITED');
    redis('CLIENT', 'PAUSE', '2400', 'ALL');
    assert.equal((await auth(a, q('outage'), 503)).code, 'LIMIT_UNAVAILABLE');
    assert.equal((await lookup(a, 'rate1')).decision, 'WAIT');
    console.log('PASS A4-09 · Redis 丢失计数仍限流，不可用时新许可 503，已存原单可查');
  } finally {
    mock.timers.reset();
  }
}
