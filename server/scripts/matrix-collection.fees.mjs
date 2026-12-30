import assert from 'node:assert/strict';
import { wire } from './matrix-collection.fixture.mjs';
import { device } from './matrix-workstation.cases.mjs';

// v7 through the production controllers. Only the station's outbound service is simulated.
export async function verifyFees({ db, accountId, operator, expect, enroll }) {
  const api = '/api/account/v1/collection/';
  const first = await enroll(device('费用甲')),
    second = await enroll(device('费用乙'));
  const call = (s, path, body, code = 200) =>
    expect(api + path, body, { authorization: 'Bearer ' + s.accessToken }, code);
  const issue = (name, s = first, code = 201) =>
    call(
      s,
      'authorize',
      {
        ...wire.discovery.authorize.request,
        requestId: name,
        params: { platform: 'douyin', query: name },
      },
      code,
    );
  const ref = (g) => ({
    version: 1,
    requestId: g.requestId,
    orderId: g.orderId,
    executionId: g.executionId,
  });
  const dispatch = (g) =>
    call(first, 'dispatch', { ...ref(g), keyVersion: g.keyVersion, provider: 'mock' });
  const save = (g, data) =>
    call(first, 'receipts', { ...ref(g), receiptId: 'receipt-' + g.requestId, ...data });
  const success = (g, id) =>
    save(g, {
      outcome: 'PAGE',
      items: [{ platform: 'douyin', creatorUid: id, source: 'SEARCH' }],
      hasMore: false,
      nextPosition: null,
    });
  const config = (data) => db.matrixSourceAccount.update({ where: { id: accountId }, data });
  const results = [];
  async function check(stage, g, expected, total, dispatched) {
    const view = await expect('/matrix/collection', undefined, operator);
    const row = view.jobs.find((job) => job.id === g.requestId);
    const personal = (await call(first, 'workspace')).jobs.find((job) => job.id === g.requestId);
    assert.equal(view.stats.dispatched, dispatched);
    assert.equal(view.stats.actualUsdMicros, null);
    assert.equal(row.actualUsdMicros, null);
    const stored = await db.matrixSourceAttempt.findUniqueOrThrow({
      where: { executionId: g.executionId },
    });
    const values = [
      row.estimatedUsdMicros,
      personal.estimatedUsdMicros,
      stored.estimate?.toString() ?? null,
      view.stats.estimatedUsdMicros,
    ];
    console.log(stage, 'admin/station/database/total', JSON.stringify(values));
    results.push({ values, want: [expected, expected, expected, total] });
  }
  await config({
    daily: 0n,
    monthly: 0n,
    price: 1800n,
    upper: null,
    balance: 1n,
    endpointRate: 100,
    accountRate: 100,
  });
  const one = await issue('cost-one');
  await check('READY', one, null, null, 0);
  await dispatch(one);
  await check('IN_FLIGHT', one, null, null, 1);
  await save(one, { outcome: 'UNKNOWN', error: 'READ_TIMEOUT' });
  await check('TIMEOUT', one, null, null, 1);
  const two = await issue('cost-two');
  await config({ price: 2700n });
  await dispatch(two);
  await config({ price: 3300n });
  const ack = await success(two, '001');
  assert.deepEqual(await success(two, '001'), ack);
  await check('CONFIRMED', two, '2700', '2700', 2);
  const reused = await issue('cost-two', second, 200);
  assert.equal(reused.decision, 'REUSE');
  const reuseRow = (await call(second, 'workspace')).jobs.find((j) => j.id === two.requestId);
  assert.equal(reuseRow.estimatedUsdMicros, null);
  const three = await issue('cost-three');
  await config({ price: null });
  await dispatch(three);
  await config({ price: 9999n });
  const noPrice = await success(three, '002');
  await check('UNPRICED', three, null, '2700', 3);
  assert.equal(await db.matrixSourceAttempt.count(), 3);
  assert.equal(await db.matrixSourceReceipt.count(), 3);
  assert.equal(
    await db.matrixSourceAttempt.count({
      where: { OR: [{ reserved: { not: 0n } }, { occupied: { not: 0n } }] },
    }),
    0,
  );
  assert.equal(ack.estimatedUsdMicros, '2700');
  assert.equal(noPrice.estimatedUsdMicros, null);
  for (const { values, want } of results) assert.deepEqual(values, want);
  console.log('PASS READY、在途、待核、按发送核验时单价、未知价、重复回执及跨站复用无重复金额');

  // Only the disposable database receives these partial and complete billing records.
  const four = await issue('cost-four');
  await dispatch(four);
  const record = (data) =>
    db.matrixSourceAttempt.update({ where: { executionId: four.executionId }, data });
  const verifyCharge = async (amount) => {
    const view = await expect('/matrix/collection', undefined, operator);
    const row = view.jobs.find((j) => j.id === four.requestId);
    const own = await call(first, 'requests/' + four.requestId);
    const shared = await issue('cost-four', second, 200);
    assert.equal(own.decision, 'REUSE');
    assert.equal(shared.decision, 'REUSE');
    assert.equal(row.actualUsdMicros, amount);
    assert.equal(view.stats.actualUsdMicros, amount);
    assert.equal(own.billing, amount === null ? 'ESTIMATED' : 'CHARGED');
    assert.equal(shared.billing, own.billing);
  };
  await record({ actual: 0n });
  const partial = await success(four, '003');
  console.log('Missing charge evidence, ACK billing', partial.billing);
  assert.equal(partial.billing, 'ESTIMATED');
  await verifyCharge(null);
  await record({ actual: 1234n, chargedAt: new Date(), chargeEvidence: '' });
  await verifyCharge(null);
  await record({ chargeEvidence: 'isolated-charge-four' });
  await verifyCharge('1234');
  assert.deepEqual(await success(four, '003'), partial);
  assert.equal(await db.matrixSourceAttempt.count(), 4);
  console.log('PASS 缺凭证或空凭证均无实扣，完整证据仅合计一次，查单与异机复用一致，原回执不改写');
}
