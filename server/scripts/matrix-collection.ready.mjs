import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { device } from './matrix-workstation.cases.mjs';
import { wire } from './matrix-collection.fixture.mjs';

export async function verifyReady({
  db,
  accountId,
  operator,
  claimFixture,
  change,
  enroll,
  pair,
  expect,
  request,
}) {
  const api = '/api/account/v1/collection/';
  const alice = device('待发甲'),
    bob = device('待发乙');
  const a = await enroll(alice),
    b = await enroll(bob);
  const config = (data) => db.matrixSourceAccount.update({ where: { id: accountId }, data });
  await config({ accountRate: 200, endpointRate: 100, price: 1800n, upper: null });
  const auth = (s) => ({ authorization: 'Bearer ' + s.accessToken });
  const assigned = (job, id) => ({
    ...wire.assigned.authorize.request,
    requestId: id,
    assignmentId: job.assignmentId,
    params: { platform: job.platform, creatorUid: job.creatorUid },
  });
  const search = (term, id) => ({
    ...wire.discovery.authorize.request,
    requestId: id,
    params: { platform: 'douyin', query: term },
  });
  const issue = (s, q, code = 201) => expect(api + 'authorize', q, auth(s), code);
  const move = async (s, job, to) => ({
    ...job,
    assignmentId: (
      await change('transfer', {
        workstationId: s.workstationId,
        targetWorkstationId: to.workstationId,
        assignmentId: job.assignmentId,
      })
    ).assignmentId,
  });
  const send = (s, { requestId, orderId, executionId, keyVersion }, code = 200) =>
    expect(
      api + 'dispatch',
      { version: 1, provider: 'mock', requestId, orderId, executionId, keyVersion },
      auth(s),
      code,
    );
  const lookup = (s, id, code = 200) => expect(api + 'requests/' + id, undefined, auth(s), code);
  const req = async (g) =>
    db.matrixSourceRequest.findFirstOrThrow({
      where: { orderId: g.orderId, requestId: g.requestId },
    });
  const dispatches = async () =>
    (await expect('/matrix/collection', undefined, operator)).stats.dispatched;
  const creatorUid = '00045678';
  const denied = await expect(
    '/api/account/v1/creators/claim',
    { ...wire.creators.claim.request, creatorUid },
    auth(a),
    403,
  );
  assert.equal(denied.code, 'STATION_DENIED');
  assert.equal(await db.matrixAssignment.count({ where: { creatorUid } }), 0);
  const original = await claimFixture(a, creatorUid);
  const g = await issue(a, assigned(original, 'ready-a'));
  const proof = await req(g);
  assert.equal((await issue(a, assigned(original, 'alias'), 200)).decision, 'WAIT');
  const moved = await move(a, original, b);
  await send(a, g, 409);
  await lookup(a, g.requestId, 409);
  const transfer = await request(api + 'authorize', assigned(moved, 'ready-b'), auth(b));
  console.log('READY transfer', transfer.status, transfer.data.decision);
  assert.equal(transfer.status, 201);
  const next = transfer.data;
  assert.equal(next.orderId, g.orderId);
  assert.notEqual(g.executionId, next.executionId);
  assert.deepEqual(await req(g), proof);
  const back = await move(b, moved, a);
  await send(b, next, 409);
  await lookup(b, next.requestId, 409);
  const race = await Promise.all(
    ['back-a', 'back-a-2'].map((id) => request(api + 'authorize', assigned(back, id), auth(a))),
  );
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 201]);
  const final = race.find((r) => r.status === 201).data;
  assert.equal(final.orderId, g.orderId);
  assert.equal(await dispatches(), 0);
  await send(a, g, 409);
  await send(a, final);
  await send(a, final, 409);
  assert.equal(await dispatches(), 1);
  const toB = await move(a, back, b);
  assert.equal((await issue(b, assigned(toB, 'after-send'), 200)).decision, 'WAIT');
  assert.deepEqual(await req(g), proof);
  const waiting = await issue(b, search('证据', 'pending'));
  assert.equal((await issue(a, search('证据', 'other'), 200)).decision, 'WAIT');
  const login = async () =>
    pair(
      'complete',
      bob.proof(await pair('challenge', { ...bob.identity, loginId: randomUUID() })),
    );
  const active = await login();
  await send(b, waiting, 401);
  await send(active, waiting, 409);
  const recovered = await issue(active, search('证据', 'fresh'));
  assert.equal(recovered.orderId, waiting.orderId);
  assert.notEqual(recovered.executionId, waiting.executionId);
  await send(active, recovered);
  await expect(
    api + 'receipts',
    {
      version: 1,
      receiptId: 'timeout',
      outcome: 'UNKNOWN',
      error: 'READ_TIMEOUT',
      requestId: recovered.requestId,
      executionId: recovered.executionId,
      orderId: recovered.orderId,
    },
    auth(active),
  );
  const again = await login();
  assert.equal((await issue(again, search('证据', 'uncertain'), 200)).decision, 'REVIEW');
  await send(again, recovered, 409);
  const old = await issue(again, search('密钥轮换', 'old'));
  await config({ keyVersion: 'v2' });
  await send(again, old, 409);
  const current = await issue(again, search('密钥轮换', 'new'));
  assert.equal(current.orderId, old.orderId);
  assert.equal(current.keyVersion, 'v2');
  await send(again, current);
  assert.equal(await dispatches(), 3);
  assert.equal(await db.matrixSourceAttempt.count({ where: { state: 'READY' } }), 0);
  assert.equal(await db.matrixSourceAttempt.count({ where: { state: 'SUPERSEDED' } }), 4);
  console.log(
    'PASS READY A→B→A、并发、会话与版本接替，同一原单仅一发，原始记录不变，已发与未决均不可重取',
  );
}
