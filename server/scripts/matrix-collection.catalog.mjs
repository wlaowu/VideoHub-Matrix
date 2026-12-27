// Explicit integration test. Identity is bound to the loopback connection by the fixture.
import { catalogReview } from './matrix-collection.catalog-review.mjs';
import { readFileSync } from 'node:fs';
import { setCatalogPolicy } from './matrix-collection.catalog-fixture.mjs';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { api, database, domain, prisma, schema, wire } from './matrix-collection.fixture.mjs';

await database();
prisma('db', 'push', '--skip-generate', '--schema', schema);
const { app, call, db, devices } = await api();
after(() => app.close());
const {
  catalog: { profile, first, last, view },
  assigned,
  workstation,
  creators,
} = wire;
const { creatorUid: uid, platform, secUserId } = first.intent.params;
const key = { platform, creatorUid: uid };
const authorize = (actor, body, status = 201) => call(actor, assigned.authorize.path, body, status);
const read = (a, id, status = 200) => call(a, 'collection/requests/' + id, undefined, status);
const claim = (actor, status = 200) =>
  call(actor, creators.claim.path, creators.claim.request, status);
const pageFor = ({ orderId, executionId, requestId }, page) => ({
  version: 1,
  orderId,
  executionId,
  requestId,
  receiptId: 'receipt-' + requestId,
  providerRequestId: 'provider-' + requestId,
  outcome: 'PAGE',
  ...page,
});
const save = (a, grant, page, status = 200) =>
  call(a, assigned.receipt.path, pageFor(grant, page), status);
const snapshot = (a) => domain('collection').catalogSnapshot(db, a.organizationId);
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
  return { a, b, register, organizationId: org.id };
}
async function preview(a) {
  const grant = await authorize(a, profile.intent);
  const result = await save(a, grant, profile.page);
  assert.equal(result.result, 'ACK');
  return grant;
}
test('profile preview is durable and never claims a creator', async () => {
  const { a, b, organizationId } = await setup();
  await preview(a);
  assert.equal(await db.matrixAssignment.count({ where: { organizationId } }), 0);
  assert.deepEqual(await snapshot(a), [
    {
      uid,
      catalog: { ...view, status: 'UNREAD', screening: 'PENDING', pages: 0, items: [] },
      nextPosition: { cursor: '0' },
    },
  ]);
  assert.deepEqual((await authorize(b, profile.intent, 200)).items, profile.page.items);
});
test('catalog first page needs both an assignment and the verified pair', async () => {
  const { a } = await setup();
  const { assignmentId } = (await claim(a)).assignment;
  const intent = { ...first.intent, assignmentId };
  await authorize(a, intent, 409);
  await preview(a);
  const grant = await authorize(a, intent);
  assert.equal((await save(a, grant, first.page)).result, 'ACK');
  assert.deepEqual((await read(a, intent.requestId)).items, first.page.items);
});

const setPolicy = (a, data) => setCatalogPolicy(db, a.organizationId, uid, data);
async function assignedPreview() {
  const ctx = await setup();
  await preview(ctx.a);
  const { assignmentId } = (await claim(ctx.a)).assignment;
  return {
    ...ctx,
    assignmentId,
    start: { ...first.intent, assignmentId },
    end: { ...last.intent, assignmentId },
  };
}
const attempts = ({ organizationId }) =>
  db.matrixSourceAttempt.count({ where: { organizationId } });
test('T02/T04/T08 two stations share a preview and resume after rebuilding the API instance', async () => {
  const { a, b, organizationId } = await setup();
  const pair = await Promise.all([a, b].map((actor) => authorize(actor, profile.intent, 0)));
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 201]);
  const winner = pair.findIndex((r) => r.status === 201);
  const actor = [a, b][winner],
    grant = pair[winner].value;
  assert.equal(pair[1 - winner].value.decision, 'WAIT');
  await save(actor, grant, profile.page);
  const owners = await Promise.all([a, b].map((x) => claim(x)));
  assert.deepEqual(owners.map((x) => x.result).sort(), ['OWNED_ELSEWHERE', 'OWNED_HERE']);
  const owner = owners.findIndex((x) => x.result === 'OWNED_HERE');
  const station = [a, b][owner],
    other = [a, b][1 - owner];
  assert.equal(owners[1 - owner].assignment, undefined);
  const { assignmentId } = owners[owner].assignment;
  const start = { ...first.intent, assignmentId },
    end = { ...last.intent, assignmentId };
  await authorize(other, start, 409);
  const run = await authorize(station, start);
  const acks = await Promise.all(Array.from({ length: 5 }, () => save(station, run, first.page)));
  for (const ack of acks) assert.deepEqual(ack, acks[0]);
  const saved = await call(station, 'collection/receipts/' + acks[0].receiptId);
  assert.equal(saved.pageSha256, domain('collection/input').digest(first.page));
  assert.equal((await authorize(station, { ...start, requestId: 'again' }, 200)).decision, 'REUSE');
  assert.equal((await authorize(station, end, 409)).code, 'SCREENING_REQUIRED');
  assert.equal(await attempts(a), 2);
  assert.deepEqual(await snapshot(a), [
    {
      uid,
      catalog: {
        ...view,
        items: first.page.items,
        screening: 'PENDING',
        status: 'INCOMPLETE',
        pages: 1,
      },
      nextPosition: first.page.nextPosition,
    },
  ]);
  await setPolicy(a, { screening: 'PASSED' });
  const restarted = await api();
  try {
    const afterRestart = await restarted.call(station, 'collection/requests/' + start.requestId);
    assert.equal(afterRestart.decision, 'REUSE');
    assert.deepEqual(afterRestart.nextPosition, end.position);
    assert.deepEqual(
      await restarted.call(station, assigned.receipt.path, pageFor(run, first.page)),
      acks[0],
    );
    const next = await restarted.call(station, assigned.authorize.path, end, 201);
    await restarted.call(station, assigned.receipt.path, pageFor(next, last.page));
    assert.deepEqual(await domain('collection').catalogSnapshot(restarted.db, organizationId), [
      { uid, catalog: view, nextPosition: null },
    ]);
    assert.equal(await attempts(a), 3);
    const totals = await db.matrixSourceAttempt.aggregate({
      where: { organizationId },
      _sum: { estimate: true, reserved: true },
    });
    assert.deepEqual(totals._sum, { estimate: 5400n, reserved: 0n });
    await authorize(station, { ...end, requestId: 'extra', position: { cursor: '777' } }, 409);
  } finally {
    await restarted.app.close();
  }
});
test('T05/T12 current ownership, blacklist and old request paths checked before reuse', async () => {
  const { a, b, start, end, assignmentId, organizationId } = await assignedPreview();
  const grant = await authorize(a, start);
  await save(a, grant, first.page);
  const legacy = { ...assigned.authorize.request, assignmentId };
  await authorize(a, legacy, 409);
  await setPolicy(a, { screening: 'PASSED', blocked: true });
  await claim(b, 403);
  await authorize(a, legacy, 403);
  await authorize(a, profile.intent, 403);
  await authorize(a, start, 403);
  await read(a, start.requestId, 403);
  await authorize(a, end, 403);
  await assert.rejects(devices.assign(organizationId, key, b.workstationId, assignmentId));
  await setPolicy(a, { blocked: false });
  const lastGrant = await authorize(a, end);
  const moved = await devices.assign(organizationId, key, b.workstationId, assignmentId);
  await authorize(a, start, 409);
  await read(a, start.requestId, 409);
  assert.equal((await save(a, lastGrant, last.page)).result, 'EVIDENCE_ONLY');
  assert.equal((await snapshot(a))[0].catalog.pages, 1);
  assert.equal(
    (await authorize(b, { ...start, assignmentId: moved.assignmentId }, 200)).decision,
    'REUSE',
  );
  assert.equal(
    (await authorize(b, { ...end, assignmentId: moved.assignmentId }, 200)).decision,
    'REVIEW',
  );
  assert.equal(await attempts(a), 3);
});
test('T03 conflicting second identifier held for review. Another matrix remains independent', async () => {
  const { a, start, assignmentId } = await assignedPreview();
  const second = {
    ...profile.intent,
    requestId: 'second',
    params: { platform, secUserId: 'other' },
  };
  const grant = await authorize(a, second);
  const conflict = { ...profile.page, items: [{ ...profile.page.items[0], secUserId: 'other' }] };
  assert.equal((await save(a, grant, conflict, 409)).code, 'IDENTITY_CONFLICT');
  assert.equal((await snapshot(a))[0].catalog.secUserId, secUserId);
  await claim(a, 409);
  await authorize(a, start, 409);
  await authorize(a, { ...assigned.authorize.request, assignmentId }, 409);
  const independent = await assignedPreview();
  await authorize(independent.a, independent.start);
  assert.equal(await attempts(a), 2);
});
test('T08 invalid catalog pages cannot change cursor, work or reservation', async () => {
  const { a, start, organizationId } = await assignedPreview();
  const grant = await authorize(a, start);
  for (const [patch, status] of [
    [{ nextPosition: null }, 400],
    [{ nextPosition: { cursor: '0' } }, 409],
    [{ items: [] }, 400],
    [{ items: Array(21).fill(first.page.items[0]) }, 413],
    [{ items: [{ workId: '11' }] }, 400],
    [{ items: profile.page.items }, 400],
    [{ items: [{ ...first.page.items[0], episode: 0 }] }, 400],
  ]) {
    await save(a, grant, { ...first.page, ...patch }, status);
  }
  assert.equal(await db.matrixCatalogWork.count({ where: { organizationId } }), 0);
  assert.equal((await snapshot(a))[0].catalog.status, 'UNREAD');
  assert.equal((await read(a, start.requestId)).decision, 'WAIT');
  await save(a, grant, first.page);
  await setPolicy(a, { screening: 'PASSED' });
  const next = await authorize(a, { ...last.intent, assignmentId: start.assignmentId });
  await save(a, next, { ...last.page, hasMore: true, nextPosition: { cursor: '0' } }, 409);
  assert.equal((await snapshot(a))[0].catalog.status, 'INCOMPLETE');
});

test('T04 App archive retains 20 IDs, titles, 18 episode numbers and two unknowns', async () => {
  const { a, start } = await assignedPreview();
  const archive = new URL(
    '../../docs/01-六阶段方案/依据/VideoHub-TikHub-App-Web-94871878180-20261224.json',
    import.meta.url,
  );
  const {
    app: { rows },
  } = JSON.parse(readFileSync(archive, 'utf8'));
  const items = rows.map((row) => ({
    workId: row.id,
    title: row.title,
    episode: row.episode,
    publishedAt: new Date(row.created * 1000).toISOString(),
    durationMs: row.duration,
    mixId: row.mix_id,
  }));
  assert.equal(items.length, 20);
  assert.equal(items.filter((item) => item.episode === null).length, 2);
  const run = await authorize(a, start);
  await save(a, run, { ...first.page, items });
  const [{ catalog }] = await snapshot(a);
  assert.deepEqual(catalog.items, items);
  assert.equal(catalog.status, 'INCOMPLETE');
});
test('T10 budget interruption and READ_TIMEOUT use one original, blocked recovery cannot allocate', async () => {
  const { a, start, end, organizationId } = await assignedPreview();
  await save(a, await authorize(a, start), first.page);
  await setPolicy(a, { screening: 'PASSED' });
  const budget = (daily) =>
    db.matrixSourceAccount.update({ where: { id: organizationId }, data: { daily } });
  await budget(0n);
  assert.equal((await authorize(a, end, 200)).decision, 'PAUSED');
  assert.equal(await attempts(a), 2);
  assert.equal((await snapshot(a))[0].catalog.status, 'INCOMPLETE');
  await budget(null);
  const grant = await authorize(a, end);
  const { orderId, executionId: previousExecutionId, requestId } = grant;
  const error = {
    ...wire.edge.timeout.request,
    orderId,
    executionId: previousExecutionId,
    requestId,
  };
  assert.equal((await call(a, assigned.receipt.path, error)).result, 'ACK');
  const retry = { ...wire.recovery.request, orderId, previousExecutionId };
  await setPolicy(a, { blocked: true });
  await authorize(a, retry, 403);
  await setPolicy(a, { blocked: false, screening: 'PENDING' });
  await authorize(a, retry, 409);
  assert.equal(await attempts(a), 3);
  await setPolicy(a, { screening: 'PASSED' });
  assert.notEqual((await authorize(a, retry, 200)).decision, 'GRANTED');
  await db.matrixSourceAttempt.update({
    where: { executionId: previousExecutionId },
    data: { timedOutAt: new Date(Date.now() - 360000) },
  });
  await app
    .get(domain('collection').SourceBilling)
    .verifyMissing(organizationId, previousExecutionId, {
      localMissing: true,
      cacheMissing: true,
      chargeUnknown: true,
    });
  const recovered = await authorize(a, retry);
  assert.equal(recovered.orderId, orderId);
  await save(a, recovered, last.page);
  assert.equal((await read(a, retry.requestId)).decision, 'REUSE');
  assert.equal((await save(a, grant, last.page)).result, 'EVIDENCE_ONLY');
  assert.deepEqual((await snapshot(a))[0].catalog, view);
});
test('one work cannot be assigned to two creators. Other creators continue after a rejected transaction', async () => {
  const { a, start, organizationId } = await assignedPreview();
  await save(a, await authorize(a, start), first.page);
  const creatorUid = '002',
    otherSec = 'Ab_02';
  const grant = await authorize(a, {
    ...profile.intent,
    requestId: 'who',
    params: { platform, secUserId: otherSec },
  });
  const item = { ...profile.page.items[0], creatorUid, secUserId: otherSec };
  await save(a, grant, { ...profile.page, items: [item] });
  const { assignment } = await call(a, creators.claim.path, {
    ...creators.claim.request,
    creatorUid,
  });
  const next = await authorize(a, {
    ...first.intent,
    requestId: 'other-1',
    assignmentId: assignment.assignmentId,
    params: { platform, creatorUid, secUserId: otherSec },
  });
  await save(a, next, last.page, 409);
  assert.equal(await db.matrixCatalogWork.count({ where: { organizationId } }), 2);
  assert.equal((await snapshot(a)).find((r) => r.uid === creatorUid).catalog.pages, 0);
  assert.equal((await read(a, next.requestId)).decision, 'REVIEW');
  assert.deepEqual((await read(a, start.requestId)).items, first.page.items);
});

test('T03 a conflicted profile cannot replace its result or bind the alias to another UID', async () => {
  const { a } = await assignedPreview();
  const alias = 'Other_sec';
  const grant = await authorize(a, {
    ...profile.intent,
    requestId: 'alias',
    params: { platform, secUserId: alias },
  });
  const other = { ...profile.page.items[0], secUserId: alias };
  await save(a, grant, { ...profile.page, items: [other] }, 409);
  assert.equal((await read(a, grant.requestId)).decision, 'REVIEW');
  await save(a, grant, { ...profile.page, items: [{ ...other, creatorUid: '003' }] }, 409);
  assert.equal((await snapshot(a)).length, 1);
  await assert.rejects(domain('collection').catalogSnapshot(db, undefined));
});

test('T05 active receipt and new assignment cannot bypass a newly applied blacklist', async () => {
  const { a, start } = await assignedPreview();
  const run = await authorize(a, start);
  await setPolicy(a, { blocked: true });
  assert.equal((await save(a, run, first.page)).result, 'EVIDENCE_ONLY');
  assert.equal((await snapshot(a))[0].catalog.pages, 0);
  await setPolicy(a, { blocked: false });
  assert.equal((await authorize(a, start, 200)).decision, 'REVIEW');
  assert.equal(await attempts(a), 2);
});

test('T03 mismatched echoed identifier, mixed scopes and cross-matrix reuse are denied', async () => {
  const { a, b } = await setup();
  const grant = await authorize(a, profile.intent);
  const second = await setup();
  await read(second.a, grant.requestId, 403);
  await save(second.a, grant, profile.page, 403);
  await save(
    a,
    grant,
    { ...profile.page, items: [{ ...profile.page.items[0], secUserId: secUserId.toLowerCase() }] },
    400,
  );
  assert.deepEqual(await snapshot(a), []);
  await save(a, grant, profile.page);
  const { assignmentId } = (await claim(a)).assignment;
  const start = { ...first.intent, assignmentId };
  await authorize(
    a,
    { ...start, params: { ...start.params, secUserId: secUserId.toLowerCase() } },
    409,
  );
  await authorize(b, start, 409);
  assert.equal(await attempts(a), 1);
  assert.deepEqual(await snapshot(second.a), []);
  const other = await authorize(second.a, profile.intent);
  await save(second.a, other, {
    ...profile.page,
    items: [{ ...profile.page.items[0], creatorUid: '77' }],
  });
  assert.equal((await snapshot(second.a))[0].uid, '77');
  assert.equal((await snapshot(a))[0].uid, uid);
});

catalogReview({
  db,
  app,
  devices,
  call,
  authorize,
  assignedPreview,
  attempts,
  read,
  save,
  snapshot,
  setPolicy,
  pageFor,
  key,
});
