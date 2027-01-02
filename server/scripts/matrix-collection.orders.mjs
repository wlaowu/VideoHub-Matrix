import { billing } from './matrix-collection.billing.mjs';
import { recovery } from './matrix-collection.recovery.mjs';
import assert from 'node:assert/strict';
import { sampleIds } from '../../scripts/quality/identifiers.mjs';
import { api, database, prisma, schema, wire } from './matrix-collection.fixture.mjs';

const { redis, restartRedis } = await database();
prisma('db', 'push', '--skip-generate', '--schema', schema);
const { app, db, call, callRaw, devices } = await api();
const { workstation: w, discovery: d, assigned: s, creators } = wire;
const auth = (a, body, status = 200) => call(a, s.authorize.path, body, status);
const report = (a, body, status = 200) => call(a, s.receipt.path, body, status);
const lookup = (a, id, status = 200) => call(a, 'collection/requests/' + id, undefined, status);
const receipt = (a, id, status = 200) => call(a, 'collection/receipts/' + id, undefined, status);
const register = async (organizationId, identityRef) => {
  const proof = { organizationId, identityRef };
  return { ...proof, ...(await call(proof, w.register.path, w.register.request)) };
};
const page = (grant, receiptId, extra = {}) => {
  const { requestId, orderId, executionId } = grant;
  return { ...s.receipt.request, requestId, orderId, executionId, receiptId, ...extra };
};
const attempt = (grant) =>
  db.matrixSourceAttempt.findUniqueOrThrow({ where: { executionId: grant.executionId } });
const accountId = 'isolated-account';
const policy = (data) => db.matrixSourceAccount.update({ where: { id: accountId }, data });
try {
  const org = await db.organization.create({ data: { name: 'A' } });
  const other = await db.organization.create({ data: { name: 'C' } });
  const [a, b, c] = await Promise.all([
    register(org.id, 'a'),
    register(org.id, 'b'),
    register(other.id, 'c'),
  ]);
  assert.equal(
    (await auth(a, d.authorize.request, 403)).code,
    'STATION_DENIED',
    'no policy, no paid discovery',
  );
  await db.matrixSourceAccount.create({
    data: {
      id: accountId,
      keyVersion: 'k1',
      upper: 2000n,
      price: 1800n,
      balance: 20000000n,
      accountRate: 1000,
      endpointRate: 500,
      policies: {
        create: [org, other].map((o) => ({
          organizationId: o.id,
          version: 'p1',
          batchId: 'batch-1',
        })),
      },
    },
  });
  const candidates = [a, b];
  const race = await Promise.all([
    auth(a, d.authorize.request, 0),
    auth(b, d.concurrent.request, 0),
  ]);
  assert.deepEqual(race.map((x) => x.status).sort(), [200, 201]);
  await auth(a, { ...d.authorize.request, requestId: 'stale-policy', policyVersion: 'p0' }, 409);
  const win = race.findIndex((x) => x.status === 201);
  const grant = race[win].value;
  assert.deepEqual(race[1 - win].value, { ...d.concurrent.response, orderId: grant.orderId });
  assert.equal(await db.matrixSourceOrder.count(), 1);
  assert.equal(await db.matrixSourceAttempt.count(), 1);
  assert.equal((await attempt(grant)).reserved, 2000n);
  assert.equal((await lookup(c, grant.requestId, 403)).code, 'STATION_DENIED');
  const key = creators.lookup.request.creators[0];
  const item = { ...key, source: 'SEARCH' };
  const discovered = page(grant, 'discovered', { items: [item] });
  assert.equal((await report(c, discovered, 403)).code, 'STATION_DENIED');
  await report(candidates[win], discovered);
  assert.deepEqual((await lookup(b, d.concurrent.request.requestId)).items, [item]);
  const browse = async (actor) =>
    (await call(actor, creators.lookup.path, creators.lookup.request)).creators[0];
  assert.equal((await browse(b)).state, 'UNASSIGNED');
  assert.equal((await browse(c)).state, 'NEW');
  assert.equal(await db.matrixAssignment.count(), 0);
  const claim = (actor) => call(actor, creators.claim.path, creators.claim.request);
  const claims = await Promise.all(candidates.map(claim));
  const owner = claims.findIndex((x) => x.result === 'OWNED_HERE');
  const first = candidates[owner],
    second = candidates[1 - owner];
  assert.deepEqual(claims[1 - owner], { ...creators.other, workstationId: first.workstationId });
  assert.deepEqual(await claim(first), claims[owner]);
  assert.equal(await db.matrixAssignment.count(), 1);
  assert.equal(await db.matrixCreatorSource.count(), 3);
  assert.deepEqual(await browse(second), {
    ...key,
    state: 'OWNED_ELSEWHERE',
    workstationId: first.workstationId,
  });
  console.log('PASS A4-02 · 1 GRANTED / 1 WAIT，1 原单和 1 预留，共享发现后并发添加，3 份来源');
  const assigned = { ...s.authorize.request, assignmentId: claims[owner].assignment.assignmentId };
  assert.equal((await auth(second, assigned, 409)).code, 'ASSIGNMENT_CHANGED');
  const many = (fn) => Promise.all(Array.from({ length: 20 }, fn));
  const results = await many(() => auth(first, assigned, 0));
  assert.equal(results.filter((x) => x.status === 201).length, 1);
  assert.equal(results.filter((x) => x.value.decision === 'WAIT').length, 19);
  const granted = results.find((x) => x.status === 201).value;
  const { orderId, executionId } = granted;
  assert.deepEqual(granted, { ...s.authorize.response, orderId, executionId });
  assert.equal(
    (await auth(first, { ...assigned, position: { cursor: '1' } }, 409)).code,
    'REQUEST_CONFLICT',
  );
  assert.equal((await auth(first, { ...assigned, upper: 0 }, 400)).code, 'INVALID_INPUT');
  assert.equal(
    (await auth(first, { ...assigned, params: { ...key, creatorUid: 42 } }, 400)).code,
    'INVALID_INPUT',
  );
  await policy({ price: 1900n });
  const body = page(granted, 'receipt-1');
  const ack = { ...s.receipt.response, orderId, executionId };
  const acks = await many(() => report(first, body));
  for (const value of acks) assert.deepEqual(value, ack);
  assert.deepEqual(await receipt(first, body.receiptId), { ...ack, pageSha256: s.pageSha256 });
  assert.deepEqual(await lookup(first, assigned.requestId), { ...s.lookup.response, orderId });
  assert.equal(
    (await report(first, { ...body, providerRequestId: 'different' }, 409)).code,
    'RECEIPT_CONFLICT',
  );
  assert.equal((await report(first, { ...body, items: [] }, 409)).code, 'RECEIPT_CONFLICT');
  assert.equal(await db.matrixSourceReceipt.count(), 2);
  const record = await attempt(granted);
  assert.equal(record.reserved, 0n);
  assert.equal(record.estimate, 1800n);
  assert.equal(record.occupied, 2000n);
  assert.equal(record.actual, null);
  console.log('PASS A4-05/07 · 申请与回执各 20 并发，原 ACK、页摘要、异参拒绝、冻结价各一次');
  const next = { ...assigned, requestId: 'next', position: body.nextPosition };
  const nextGrant = await auth(first, next, 201);
  assert.equal(new Set(sampleIds()).size, 26);
  const samples = sampleIds().map((workId) => ({ workId }));
  const v5 = { offset: '0001', search_id: '0012345678901234567890', backtrace: '0003', page: '2' };
  const cursor = { cursor: '00060' };
  const long = page(nextGrant, 'long', { items: samples, nextPosition: cursor });
  await report(first, { ...long, nextPosition: v5 }, 409);
  await report(first, { ...long, items: Array(101).fill(samples[0]) }, 413);
  await report(first, { ...long, nextPosition: next.position }, 409);
  await report(first, long);
  const parserBoundary = (size) => {
    const body = page(nextGrant, 'parser-' + size, {
      items: [{ workId: '1', padding: '' }],
      hasMore: false,
      nextPosition: null,
    });
    let padding = '';
    for (let i = 0; i < 8; i++) {
      body.items[0].padding = padding;
      const delta = size - Buffer.byteLength(JSON.stringify(body));
      if (delta === 0) return JSON.stringify(body);
      padding = delta > 0 ? padding + 'x'.repeat(delta) : padding.slice(0, delta);
    }
    throw new Error('could not size receipt body');
  };
  const oneMiB = await callRaw(first, s.receipt.path, parserBoundary(1048576), 0);
  assert.equal(oneMiB.status, 400, '1 MiB receipt reaches Matrix validation');
  assert.equal(oneMiB.value.code, 'INVALID_INPUT');
  const overMiB = await callRaw(first, s.receipt.path, parserBoundary(1048577), 0);
  assert.equal(overMiB.status, 413, 'receipts above 1 MiB are rejected at the transport boundary');
  const saved = await lookup(first, next.requestId);
  assert.deepEqual(saved.items, samples);
  assert.deepEqual(saved.nextPosition, cursor);
  const lateReq = { ...assigned, requestId: 'late', position: cursor };
  const late = await auth(first, lateReq, 201);
  // The same in-flight read may deliver a fault and then a delayed cached result.
  const staleFault = late;
  const moved = await devices.assign(org.id, key, second.workstationId, assigned.assignmentId);
  assert.equal((await lookup(first, lateReq.requestId, 409)).code, 'ASSIGNMENT_CHANGED');
  assert.equal((await auth(first, lateReq, 409)).code, 'ASSIGNMENT_CHANGED');
  assert.equal(
    (
      await auth(
        first,
        { ...wire.recovery.request, orderId: late.orderId, previousExecutionId: late.executionId },
        409,
      )
    ).code,
    'ASSIGNMENT_CHANGED',
  );
  const oldError = await report(first, {
    version: 1,
    orderId: staleFault.orderId,
    executionId: staleFault.executionId,
    requestId: staleFault.requestId,
    receiptId: 'stale-error',
    outcome: 'ERROR',
    error: '401',
  });
  assert.equal(oldError.result, 'EVIDENCE_ONLY');
  assert.equal(
    await db.matrixSourceAlert.count({ where: { accountId, blocking: true } }),
    0,
    '旧分配只能补证，不得停用当前账号',
  );
  const evidence = await report(first, page(late, 'late-evidence'));
  assert.equal(evidence.result, 'EVIDENCE_ONLY');
  assert.equal(
    (await auth(second, { ...lateReq, assignmentId: moved.assignmentId, requestId: 'new-owner' }))
      .decision,
    'REVIEW',
  );
  assert.equal(
    (await db.matrixSourceOrder.findUniqueOrThrow({ where: { id: late.orderId } })).page,
    null,
  );
  console.log(
    'PASS A4-03/06 · ' +
      samples.length +
      ' 个原始 ID，保留 App 游标前导零，拒绝重复页、超限、转派迟到只补证',
  );
  await policy({ price: 1800n });
  await recovery({ app, db, auth, report, attempt, a, b, policy, page, lookup, org, accountId });
  await billing({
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
  });
} finally {
  await app.close();
}
