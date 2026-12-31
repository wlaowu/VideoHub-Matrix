// Used only by the loopback HTTPS harness. Sign and settle with ephemeral
// fixture identities. No model input, credential or request leaves this lab.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { storage } from './matrix-powertokens.postgres.mjs';
import { wire } from './matrix-collection.fixture.mjs';
const v = { version: 1 };
const sha = (s) => createHash('sha256').update(s).digest('hex');
function stable(v) {
  if (Array.isArray(v)) return v.map(stable);
  return v && typeof v === 'object'
    ? Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, val]) => [key, stable(val)]),
      )
    : v;
}
// Independent producer, in the same order and framing as Registration::digest in Rust.
function frame(parts) {
  const hash = createHash('sha256');
  for (const value of parts) {
    const data = Buffer.from(value);
    const size = Buffer.alloc(8);
    size.writeBigUInt64BE(BigInt(data.length));
    hash.update(size);
    hash.update(data);
  }
  return 'sha256:' + hash.digest('hex');
}
export async function screening({ db, call, stationProof, grant, assignmentId }) {
  const api = '/api/account/v1/';
  const assess = api + 'creators/assessment';
  const proof = ({ requestId, executionId, orderId }) => ({
    ...v,
    requestId,
    executionId,
    orderId,
  });
  const report = (g, page) =>
    call('receipts', { ...proof(g), receiptId: randomUUID(), outcome: 'PAGE', ...page });
  await report(grant, wire.catalog.profile.page);
  const g = await call('authorize', { ...wire.catalog.first.intent, assignmentId }, 201);
  await call('dispatch', { ...proof(g), provider: 'tikhub', keyVersion: g.keyVersion });
  await report(g, wire.catalog.first.page);
  const { creatorUid, workIds, outcome, topics, contentTypes, quality, fit, reason } =
    wire.scope18.review.request;
  const output = { outcome, topics, contentTypes, quality, fit, reason };
  const proposal = {
    ...v,
    creatorUid,
    assignmentId,
    workIds,
    revision: 0,
    ...output,
    modelRevision: 'v2',
  };
  await call(assess, proposal, 400);
  await call(assess, { ...proposal, orderId: 'unconfigured' }, 503);
  assert.equal(await db.matrixCreatorAssessment.count(), 0);
  await storage(db);
  const service = randomBytes(32).toString('hex');
  process.env.MATRIX_POWERTOKENS_SERVICE_KEY = service;
  process.env.MATRIX_POWERTOKENS_MODE = 'relay';
  try {
    const lease = await call(api + 'powertokens/grant', { ...v, requestId: randomUUID() });
    const { prompt, rules, topics: desired, revision } = await call(api + 'creators/policy');
    const sample = wire.catalog.first.page.items.map((w) => ({ ...w, details: null }));
    const payload = JSON.stringify(
      stable({ platform: 'douyin', creatorUid, revision, prompt, rules, topics: desired, sample }),
    );
    const operation = 'screening',
      model = 'primary';
    const inputDigest = frame([model, operation, 'v2', payload]);
    const intent = {
      ...v,
      businessKey: 'tls-sample',
      assignmentId,
      model,
      operation,
      revision: 'v2',
      inputDigest,
    };
    const order = await call(api + 'powertokens/orders', intent);
    assert.deepEqual(await call(api + 'powertokens/orders', intent), order);
    const { orderId, maxMicroCny } = order;
    const request = {
      ...v,
      orderId,
      relayRequestId: randomUUID(),
      model,
      operation,
      inputDigest,
      maxMicroCny,
    };
    const auth = { authorization: 'Bearer ' + service };
    const signature = stationProof.signModel(
      [
        'VideoHub-Matrix/powertokens/v1',
        sha(lease.token),
        orderId,
        request.relayRequestId,
        model,
        operation,
        inputDigest,
        maxMicroCny,
      ].join('\n'),
    );
    const message = {
      ...auth,
      'x-matrix-model-token': lease.token,
      'x-matrix-device-proof': signature,
    };
    const relay = '/matrix/powertokens/';
    const verify = () => call(relay + 'verify', request, 200, undefined, message);
    assert.equal((await verify()).decision, 'ALLOW_ONCE');
    assert.equal((await verify()).decision, 'LOOKUP_ONLY');
    await call(assess, { ...proposal, orderId }, 409);
    const release = () =>
      call(api + 'creators/release', { ...v, assignments: [{ creatorUid, assignmentId }] });
    assert.equal((await release()).results[0].state, 'BUSY');
    const receipt = {
      ...v,
      orderId,
      relayRequestId: request.relayRequestId,
      billing: 'NOT_CHARGED',
      actualMicroCny: '0',
      execution: 'SUCCEEDED',
      recoverable: false,
      resultDigest: 'sha256:' + sha(JSON.stringify(stable(output))),
    };
    await call(relay + 'receipts', receipt, 403);
    await call(relay + 'receipts', receipt, 200, undefined, auth);
    await call(assess, { ...proposal, orderId, outcome: 'PASSED' }, 409);
    assert.equal(await db.matrixCreatorAssessment.count(), 0);
    const rating = await call(assess, { ...proposal, orderId });
    assert.equal(rating.outcome, 'FILTERED');
    assert.equal(rating.reused, false);
    assert.equal((await call(assess, { ...proposal, orderId })).reused, true);
    assert.equal(await db.matrixCreatorAssessment.count(), 1);
    assert.equal((await release()).results[0].state, 'RELEASED');
    await call('claim', wire.creators.claim.request, 409);
    assert.equal(
      (await call('claim', { ...wire.creators.claim.request, manual: true })).result,
      'OWNED_HERE',
    );
    console.log(
      'PASS 站点令牌、设备证明、模型原单、未结拒退、摘要篡改拒绝、一次采纳及人工低分重领',
    );
  } finally {
    delete process.env.MATRIX_POWERTOKENS_SERVICE_KEY;
    delete process.env.MATRIX_POWERTOKENS_MODE;
  }
}
