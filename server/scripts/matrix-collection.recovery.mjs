import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { domain, wire } from './matrix-collection.fixture.mjs';

export async function recovery({
  app,
  db,
  auth,
  report,
  attempt,
  a,
  b,
  policy,
  page,
  lookup,
  org,
  accountId,
}) {
  const at = Date.parse('2026-12-31T15:50:00Z');
  mock.timers.enable({ apis: ['Date'], now: at });
  try {
    const query = {
      ...wire.discovery.authorize.request,
      requestId: 'timeout',
      params: { platform: 'douyin', query: 'timeout' },
    };
    const original = await auth(a, query, 201);
    const timeout = (grant) => ({
      version: 1,
      requestId: grant.requestId,
      executionId: grant.executionId,
      orderId: grant.orderId,
      receiptId: 'unknown-' + grant.requestId,
      outcome: 'UNKNOWN',
      error: 'READ_TIMEOUT',
    });
    const retry = (grant, requestId) => ({
      ...wire.recovery.request,
      orderId: grant.orderId,
      previousExecutionId: grant.executionId,
      requestId,
    });
    const req = retry(original, 'recovery-a');
    const unknown = timeout(original);
    const failure = await report(a, unknown);
    assert.equal(failure.result, 'ACK');
    assert.equal(failure.billing, 'REVIEW');
    assert.equal((await attempt(original)).reserved, 2000n);
    assert.equal((await auth(a, req)).decision, 'REVIEW');
    const ledger = app.get(domain('collection').SourceBilling);
    const waiting = { ...query, requestId: 'peer' };
    assert.equal((await auth(b, waiting)).orderId, original.orderId);
    const checked = (grant) =>
      ledger.verifyMissing(org.id, grant.executionId, {
        localMissing: true,
        cacheMissing: true,
        chargeUnknown: true,
      });
    await checked(original);
    mock.timers.setTime(at + 299000);
    assert.equal((await auth(a, req)).decision, 'WAIT');
    mock.timers.setTime(at + 300000);
    assert.equal((await auth(a, req)).decision, 'REVIEW', '到期必须再次核对');
    await checked(original);
    assert.deepEqual(await lookup(a, original.requestId), {
      version: 1,
      orderId: original.orderId,
      decision: 'RECOVERY_ELIGIBLE',
    });
    const occupied = (
      await db.matrixSourceAttempt.aggregate({
        where: { accountId, budgetDate: '2026-12-31' },
        _sum: { occupied: true },
      })
    )._sum.occupied;
    await policy({ daily: occupied + 1999n });
    assert.equal((await auth(a, req)).decision, 'REVIEW');
    assert.equal(await db.matrixTikHubRecoveryDay.count(), 0);
    await policy({ daily: null });
    await policy({ upper: 10001n });
    assert.equal((await auth(a, req)).reason, 'ORDER_LIMIT');
    await policy({ upper: null });
    assert.notEqual((await auth(a, req)).decision, 'GRANTED');
    await policy({ upper: 2000n });
    const race = await Promise.all([auth(a, req, 0), auth(b, retry(original, 'recovery-b'), 0)]);
    assert.deepEqual(race.map((x) => x.status).sort(), [200, 201]);
    const winner = race.findIndex((x) => x.status === 201),
      actor = [a, b][winner];
    const grant = race[winner].value;
    assert.deepEqual(grant, {
      ...wire.recovery.grant,
      requestId: winner ? 'recovery-b' : 'recovery-a',
      orderId: original.orderId,
      executionId: grant.executionId,
      previousExecutionId: original.executionId,
    });
    assert.equal((await db.matrixTikHubRecoveryDay.findFirstOrThrow()).usedUsdMicros, 2000);
    assert.equal((await attempt(grant)).reserved + (await attempt(original)).reserved, 4000n);
    const items = [{ ...wire.creators.lookup.request.creators[0], source: 'SEARCH' }];
    assert.equal((await lookup(actor, grant.requestId)).decision, 'WAIT');
    const recovered = page(grant, 'recovered', { items });
    assert.equal((await report(actor, recovered)).result, 'ACK');
    assert.equal(
      (await report(a, page(original, 'old-page', { items: [] }))).result,
      'EVIDENCE_ONLY',
    );
    assert.deepEqual((await lookup(a, original.requestId)).items, items);
    assert.deepEqual(await lookup(actor, grant.requestId), await lookup(b, 'peer'));
    for (const g of [grant, original]) assert.equal((await attempt(g)).estimate, 1800n);
    const reuse = await auth(a, retry(original, 'after'));
    assert.deepEqual(reuse, await lookup(a, original.requestId));
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: original.orderId } }), 2);
    const found = await auth(
      b,
      { ...query, params: { platform: 'douyin', query: 'found' }, requestId: 'found-before-retry' },
      201,
    );
    await report(b, timeout(found));
    await report(b, page(found, 'found-in-cache', { items }));
    assert.equal((await auth(b, retry(found, 'no-resend'))).decision, 'REUSE');
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: found.orderId } }), 1);
    const fresh = await auth(
      a,
      { ...query, params: { platform: 'douyin', query: 'twice' }, requestId: 'repeat-timeout' },
      201,
    );
    await report(a, timeout(fresh));
    mock.timers.setTime(at + 600000);
    await checked(fresh);
    const last = await auth(a, retry(fresh, 'last-chance'), 201);
    await report(a, timeout(last));
    mock.timers.setTime(at + 86400000);
    await checked(last);
    await policy({ keyVersion: 'k2' });
    assert.equal((await auth(b, retry(last, 'third'))).decision, 'REVIEW');
    assert.equal((await auth(b, retry(fresh, 'third-alt'))).decision, 'REVIEW');
    assert.equal((await attempt(fresh)).reserved + (await attempt(last)).reserved, 4000n);
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: fresh.orderId } }), 2);
    console.log(
      'PASS A4-04 · 未查不发，299 秒等待，300 秒重查，普通预算拒绝回滚，两机只补一次，双笔独立估算且只接收一个结果',
    );
  } finally {
    mock.timers.reset();
  }
}
