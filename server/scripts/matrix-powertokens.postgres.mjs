import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { station } from './matrix-collection.fixture.mjs';
const fixture = createRequire(import.meta.url)('../contracts/fixtures/powertokens-v1.json');
// These relations exist only in the disposable lab. The API never creates or migrates a database.
export async function storage(db) {
  await db.$executeRaw`CREATE TABLE "MatrixModelPolicy" (org text PRIMARY KEY,revision text NOT NULL,operation text NOT NULL,model text NOT NULL,backup text,ceiling bigint NOT NULL,budget bigint NOT NULL,enabled boolean DEFAULT true)`;
  await db.$executeRaw`CREATE TABLE "MatrixModelGrant" (station text PRIMARY KEY,session text NOT NULL,generation int NOT NULL,request text NOT NULL,hash text UNIQUE NOT NULL,expires timestamptz NOT NULL)`;
  await db.$executeRaw`CREATE TABLE "MatrixModelOrder" (id text PRIMARY KEY,org text NOT NULL,business text NOT NULL,assignment text NOT NULL,uid text NOT NULL,revision text NOT NULL,operation text NOT NULL,model text NOT NULL,input text NOT NULL,ceiling bigint NOT NULL,held bigint NOT NULL,disputed boolean NOT NULL DEFAULT false,UNIQUE(org,business))`;
  await db.$executeRaw`CREATE TABLE "MatrixModelRelay" (org text NOT NULL,request text NOT NULL,source text NOT NULL REFERENCES "MatrixModelOrder"(id),attempt int NOT NULL CHECK(attempt IN (1,2)),model text NOT NULL,receipt jsonb,conflict jsonb,PRIMARY KEY(org,request),UNIQUE(source,attempt))`;
  await db.$executeRaw`INSERT INTO "MatrixModelPolicy"(org,revision,operation,model,backup,ceiling,budget) VALUES (${station.organizationId},'v2','screening','primary','backup',50000,100000)`;
}
const root = '/api/account/v1/powertokens/';
const relay = '/matrix/powertokens/';
const session = (s) => ({ authorization: 'Bearer ' + s.accessToken });
export async function modelCases({
  first,
  a,
  b,
  claimFixture,
  change,
  expect,
  request,
  db,
  restart,
}) {
  await storage(db);
  const service = randomBytes(32).toString('hex');
  process.env.MATRIX_POWERTOKENS_SERVICE_KEY = service;
  process.env.MATRIX_POWERTOKENS_MODE = 'mock';
  const take = (s, body, code = 200) => expect(root + 'grant', body, session(s), code);
  const req = () => ({ version: 1, requestId: randomUUID() });
  const original = await take(a, req());
  assert.equal(original.generation, fixture.grant.generation);
  assert.equal(Date.parse(original.expiresAt) - Date.parse(original.issuedAt), 86400000);
  assert.ok(original.token && original.token !== a.accessToken);
  await take(a, { ...req(), generation: 1 }, 409);
  const active = await claimFixture(a, '990001');
  const intent = {
    version: 1,
    businessKey: 'screen-01',
    assignmentId: active.assignmentId,
    revision: fixture.order.revision,
    operation: 'screening',
    model: 'primary',
    inputDigest: fixture.order.inputDigest,
  };
  const open = (data, code = 200, s = a) => expect(root + 'orders', data, session(s), code);
  const order = await open(intent);
  assert.equal(order.maxMicroCny, fixture.order.maxMicroCny);
  assert.deepEqual(await open(intent), order);
  await open({ ...intent, inputDigest: 'sha256:' + 'b'.repeat(64) }, 409);
  await open({ ...intent, orgId: 'other' }, 400);
  await open(intent, 409, b);
  await open({ ...intent, businessKey: 'changed-id' }, 409);
  const serviceHeaders = { authorization: 'Bearer ' + service };
  const message = {
    version: 1,
    ...fixture.verify,
    orderId: order.orderId,
    operation: intent.operation,
    model: intent.model,
  };
  const headers = (g, body) => {
    const hash = createHash('sha256').update(g.token).digest('hex');
    const payload = [
      'VideoHub-Matrix/powertokens/v1',
      hash,
      body.orderId,
      body.relayRequestId,
      body.model,
      body.operation,
      body.inputDigest,
      body.maxMicroCny,
    ].join('\n');
    return {
      ...serviceHeaders,
      'x-matrix-model-token': g.token,
      'x-matrix-device-proof': first.signModel(payload),
    };
  };
  const invoke = (g, body, status = 200) =>
    expect(relay + 'verify', body, headers(g, body), status);
  const receive = (data, code = 200) => expect(relay + 'receipts', data, serviceHeaders, code);
  const lookup = (s = a, code = 200) =>
    expect(root + 'orders/' + order.orderId, undefined, session(s), code);
  await expect(relay + 'verify', message, session(a), 403);
  await expect(
    relay + 'verify',
    message,
    { ...headers(original, message), 'x-matrix-device-proof': 'invalid' },
    403,
  );
  await db.$executeRaw`UPDATE "MatrixModelGrant" SET expires=now()+interval '29 minutes'`;
  const renew = () => request(root + 'grant', { ...req(), generation: 1 }, session(a));
  const concurrent = await Promise.all([renew(), renew()]);
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
  const next = concurrent.find((r) => r.status === 200).data;
  assert.equal(next.generation, fixture.renewed.generation);
  assert.notEqual(next.token, original.token);
  await invoke(original, message, 401);
  await invoke(next, { ...message, maxMicroCny: '50001' }, 409);
  await db.$executeRaw`UPDATE "MatrixModelPolicy" SET budget=1`;
  await invoke(next, message, 403);
  await db.$executeRaw`UPDATE "MatrixModelPolicy" SET budget=100000`;
  let sent = 0;
  const decisions = await Promise.all([invoke(next, message), invoke(next, message)]);
  for (const answer of decisions) if (answer.decision === 'ALLOW_ONCE') sent++;
  assert.equal(sent, 1);
  assert.ok(decisions.some((r) => r.decision === 'LOOKUP_ONLY'));
  assert.equal(
    (await invoke(next, { ...message, relayRequestId: 'other' })).decision,
    'LOOKUP_ONLY',
  );
  const alternate = { ...message, relayRequestId: 'switch', model: 'backup' };
  const uncertain = {
    version: 1,
    orderId: order.orderId,
    relayRequestId: message.relayRequestId,
    execution: 'UNKNOWN',
    billing: 'UNKNOWN',
    recoverable: false,
  };
  await receive(uncertain);
  await restart();
  assert.equal((await lookup()).execution, 'UNKNOWN');
  assert.equal((await invoke(next, alternate)).decision, 'LOOKUP_ONLY');
  const refused = {
    ...uncertain,
    execution: 'NOT_EXECUTED',
    billing: 'NOT_CHARGED',
    actualMicroCny: '0',
    reason: 'TEMPORARY',
  };
  await receive(refused);
  await receive(refused);
  const changed = await invoke(next, alternate);
  assert.equal(changed.decision, 'ALLOW_ONCE');
  assert.equal(
    (await invoke(next, { ...alternate, relayRequestId: 'third' })).decision,
    'LOOKUP_ONLY',
  );
  const receipt = {
    version: 1,
    ...fixture.receipt,
    orderId: order.orderId,
    relayRequestId: alternate.relayRequestId,
  };
  await expect(relay + 'receipts', receipt, session(a), 403);
  await receive(receipt);
  await receive(receipt);
  assert.equal((await lookup()).actualMicroCny, '35000');
  await receive({ ...receipt, actualMicroCny: '34000' }, 409);
  assert.equal((await lookup()).disputed, true);
  assert.equal((await lookup()).actualMicroCny, '35000');
  const secondDigest = 'sha256:' + 'c'.repeat(64);
  const another = await open({ ...intent, businessKey: 'screen-02', inputDigest: secondDigest });
  await open({ ...intent, businessKey: 'screen-03', inputDigest: 'sha256:' + 'd'.repeat(64) }, 403);
  const moved = await change('transfer', {
    workstationId: a.workstationId,
    targetWorkstationId: b.workstationId,
    assignmentId: active.assignmentId,
  });
  await invoke(next, { ...message, orderId: another.orderId, relayRequestId: 'new' }, 409);
  await lookup(a, 409);
  assert.equal((await lookup(b)).orderId, order.orderId);
  await open({ ...intent, assignmentId: moved.assignmentId }, 409, b);
  await db.$executeRaw`UPDATE "MatrixModelGrant" SET expires=now()-interval '1 second'`;
  await invoke(next, message, 401);
  const attempt = { ...req(), generation: next.generation };
  const lost = await take(a, attempt);
  const renewed = await take(a, { ...req(), recoverRequestId: attempt.requestId });
  assert.ok(renewed.generation === lost.generation + 1);
  await invoke(lost, message, 401);
  await take(a, { ...req(), recoverRequestId: attempt.requestId }, 409);
  await expect('/api/account/v1/workstations/logout', { version: 1 }, session(a));
  await invoke(renewed, message, 403);
  await take(a, { ...req(), generation: renewed.generation }, 401);
  const [total] = await db.$queryRaw`SELECT sum(held)::int total FROM "MatrixModelOrder"`;
  assert.equal(total.total, 85000);
  const records = await db.$queryRaw`SELECT * FROM "MatrixModelGrant"`;
  assert.ok(!JSON.stringify(records).includes(renewed.token));
  console.log(
    'PASS 模型令牌 24h、轮换、服务身份和设备证明、预算、重复、未知查单、明确未执行只切换一次、转派及退出',
  );
}
