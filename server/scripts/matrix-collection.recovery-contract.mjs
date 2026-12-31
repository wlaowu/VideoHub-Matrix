// Exercise the published server examples without adding any missing fields.
// Only identifiers actually issued by the paired root application are rebound.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { device } from './matrix-workstation.cases.mjs';
import { wire } from './matrix-collection.fixture.mjs';
const contract = JSON.parse(
  readFileSync(new URL('./matrix-collection.recovery-contract.json', import.meta.url), 'utf8'),
);

export async function recoveryContract({ db, request, enroll, claim, client }) {
  const station = await enroll(device('恢复契约验证'));
  const api = client(station);
  const auth = { authorization: 'Bearer ' + station.accessToken };
  const proofFields = ['ended', 'localMissing', 'pendingMissing', 'cacheMissing', 'chargeUnknown'];
  assert.deepEqual(contract.proofRequiredAfterLookup, proofFields);
  assert.deepEqual(Object.keys(contract.cases).sort(), ['EMPTY_PAGE', 'READ_TIMEOUT']);
  assert.equal(contract.maxAdditionalAttempts, 1);
  assert.equal(contract.recoveryCheckTtlMs, 120000);
  for (const [reason, c] of Object.entries(contract.cases)) {
    const { platform, creatorUid, secUserId } = c.original.request.params;
    const setup = await api.issue({
      ...wire.catalog.profile.intent,
      requestId: 'setup-' + reason,
      params: { platform, secUserId },
    });
    await api.report(setup, {
      outcome: 'PAGE',
      items: [{ platform, creatorUid, secUserId, source: 'IMPORT', displayName: '样例' }],
      hasMore: false,
      nextPosition: null,
    });
    const job = await claim(station, creatorUid);
    const ids = new Map([[c.original.request.assignmentId, job.assignmentId]]);
    const bind = (obj) =>
      Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, ids.get(v) ?? v]));
    async function step(example, capture = []) {
      assert.equal(example.method, example.request ? 'POST' : 'GET');
      assert.ok(example.path.startsWith('/api/account/v1/collection/'));
      const r = await request(
        example.path,
        example.request ? bind(example.request) : undefined,
        auth,
      );
      if (r.status !== example.status)
        console.log(
          reason,
          example.method,
          example.path,
          'expected',
          example.status,
          'got',
          r.status,
        );
      assert.equal(
        r.status,
        example.status,
        reason + ' ' + example.path + ' HTTP ' + r.status + ' expected ' + example.status,
      );
      for (const key of capture) {
        assert.ok(typeof r.data[key] === 'string' && r.data[key].length > 0);
        assert.ok(!ids.has(example.response[key]) && ![...ids.values()].includes(r.data[key]));
        ids.set(example.response[key], r.data[key]);
      }
      assert.deepEqual(r.data, bind(example.response));
      return r.data;
    }
    const original = await step(c.original, ['orderId', 'executionId']);
    await step(c.firstDispatch);
    const ack = await step(c.receipt);
    assert.deepEqual([ack.result, ack.billing], ['ACK', 'REVIEW']);
    await step(c.receiptLookup);
    await step(c.beforeDeadline);
    assert.equal(c.waitMs, reason === 'READ_TIMEOUT' ? 300000 : 5000);
    const where = { executionId: original.executionId };
    const age = async (ms) =>
      db.matrixSourceAttempt.update({ where, data: { timedOutAt: new Date(Date.now() - ms) } });
    await age(c.waitMs - 1500);
    await step(c.beforeDeadline);
    await age(c.waitMs);
    const due = await step(c.eligible, ['recoveryCheck']);
    assert.equal(due.reason, reason);
    assert.equal(due.previousExecutionId, original.executionId);
    await step(c.missingEvidence);
    await step(c.invalidCheck);
    const retry = bind(c.authorize.request);
    for (const field of ['proof', 'recoveryCheck']) {
      const partial = { ...retry };
      delete partial[field];
      const refused = await request(c.authorize.path, partial, auth);
      assert.equal(refused.status, 400);
      assert.deepEqual(refused.data, c.missingEvidence.response);
    }
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: original.orderId } }), 1);
    for (const key of proofFields) {
      const partial = { ...retry, proof: { ...retry.proof } };
      delete partial.proof[key];
      const r = await request(c.authorize.path, partial, auth);
      assert.equal(r.status, 400);
      assert.deepEqual(r.data, c.missingEvidence.response);
    }
    assert.equal(await db.matrixTikHubRecovery.count({ where: { orderId: original.orderId } }), 0);
    const grant = await step(c.authorize, ['executionId']);
    assert.deepEqual(retry.proof, Object.fromEntries(proofFields.map((k) => [k, true])));
    assert.equal(retry.recoveryCheck, due.recoveryCheck);
    assert.notEqual(grant.requestId, original.requestId);
    assert.equal(grant.orderId, original.orderId);
    await step(c.replay);
    await step(c.dispatch);
    await step(c.secondReceipt);
    await step(c.secondReceiptLookup);
    assert.equal(await db.matrixTikHubRecovery.count({ where: { orderId: original.orderId } }), 1);
    await step(c.finalLookup);
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: original.orderId } }), 2);
    console.log(
      'PASS',
      reason,
      'ACK/REVIEW, missing evidence 400, invalid check 409, GRANTED 201, replay WAIT, two executions',
    );
  }
}
