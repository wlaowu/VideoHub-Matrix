// Called only inside matrix-access.postgres.mjs's disposable local PostgreSQL.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { recovery: fixture } = require('../contracts/fixtures/collection-v1.json');
const {
  MatrixRecovery,
  recoveryDay,
} = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/recovery');

export async function verifyRecovery(app, db, devices, org, other) {
  const service = app.get(MatrixRecovery);
  const a = await devices.register(org.id, 'recovery-a');
  const b = await devices.register(org.id, 'recovery-b');
  const c = await devices.register(other.id, 'recovery-c');
  const creator = { platform: 'douyin', creatorUid: '00012345678901234567890' };
  const assigned = await devices.assign(org.id, creator, a.workstationId);
  const budgetDate = recoveryDay(new Date());
  const accountId = 'shared-billing';
  const daily = () =>
    db.matrixTikHubRecoveryDay.findUniqueOrThrow({
      where: { accountId_budgetDate: { accountId, budgetDate } },
    });
  const request = fixture.request;
  const run = (session, req, patch = {}, assignmentId, allow = true, instance = service) =>
    instance.authorize(
      session,
      req,
      {
        async loadForUpdate(_tx, actor, orderId) {
          return {
            organizationId: actor.organizationId,
            orderId,
            executionId: req.previousExecutionId,
            scope: { kind: 'discovery' },
            operation: 'TIKHUB_READ',
            state: 'TIMEOUT_UNKNOWN',
            lookupComplete: true,
            timedOutAt: new Date(Date.now() - 310000),
            upperUsdMicros: '2000',
            accountId,
            keyVersion: 'k1',
            ...patch,
          };
        },
        async reserveExecution(tx, _source, executionId) {
          await tx.$executeRaw`INSERT INTO recovery_probe (execution) VALUES (${executionId})`;
          return allow;
        },
      },
      assignmentId,
    );
  const forOrder = (i) => ({
    ...request,
    orderId: 'order-' + i,
    requestId: 'req-' + i,
    previousExecutionId: 'prev-' + i,
  });
  const count = async () =>
    Number((await db.$queryRaw`SELECT COUNT(*) AS n FROM recovery_probe`)[0].n);
  await db.$executeRaw`CREATE TABLE recovery_probe (execution text PRIMARY KEY)`;

  const wait = await run(a, request, { timedOutAt: new Date() });
  assert.equal(wait.decision, 'WAIT');
  assert.ok(Date.parse(wait.retryAt) > Date.now());
  for (const patch of [
    { lookupComplete: false },
    { state: 'IN_FLIGHT' },
    { state: 'BLOCKED' },
    { operation: 'PUBLISH' },
    { operation: 'AI' },
    { organizationId: other.id },
    { executionId: 'other' },
    { upperUsdMicros: '10001' },
    { scope: { kind: 'assigned', ...creator } },
  ]) {
    assert.equal((await run(a, request, patch)).decision, 'REVIEW');
  }
  assert.equal((await run(a, request, { state: 'RESULT_AVAILABLE' })).decision, 'REUSE');
  assert.equal((await run(a, { ...request, upperUsdMicros: '1' })).reason, 'INVALID');
  assert.equal((await run(a, request, {}, undefined, false)).reason, 'POLICY_DENIED');
  assert.equal(await count(), 0, 'ordinary budget rejection rolls back the probe reservation');
  assert.equal(await db.matrixTikHubRecoveryDay.count(), 0);
  assert.equal(await db.matrixTikHubRecovery.count(), 0);

  const race = await Promise.all(Array.from({ length: 12 }, (_, i) => run(i % 2 ? a : b, request)));
  const winners = race.filter((r) => r.decision === 'GRANTED');
  assert.equal(winners.length, 1);
  assert.deepEqual({ ...winners[0], executionId: 'exec-2' }, fixture.grant);
  assert.notEqual(winners[0].executionId, request.previousExecutionId);
  assert.equal(await count(), 1);
  assert.equal((await daily()).usedUsdMicros, 2000);
  const restarted = new MatrixRecovery(devices);
  const replay = await run(
    b,
    { ...request, requestId: 'new-request' },
    { keyVersion: 'k2' },
    undefined,
    true,
    restarted,
  );
  assert.equal(replay.reason, 'ORDER_LIMIT');
  assert.equal((await daily()).usedUsdMicros, 2000);

  const scope = { kind: 'assigned', ...creator };
  const moved = await devices.assign(org.id, creator, b.workstationId, assigned.assignmentId);
  await assert.rejects(run(a, forOrder(2), { scope }, assigned.assignmentId), {
    status: 403,
  });
  const result = await run(b, forOrder(2), { scope, upperUsdMicros: '10000' }, moved.assignmentId);
  assert.equal(result.decision, 'GRANTED');
  await assert.rejects(run({ ...a, sessionId: 'obsolete' }, forOrder(3)), {
    status: 403,
  });
  await devices.disable(org.id, a.workstationId);
  await assert.rejects(run(a, forOrder(3)), { status: 403 });
  assert.equal((await daily()).usedUsdMicros, 12000);

  // Two organizations lock different rows but must compete for a single account limit.
  await db.matrixTikHubRecoveryDay.update({
    where: { accountId_budgetDate: { accountId, budgetDate } },
    data: { usedUsdMicros: 998000 },
  });
  const last = await Promise.all([run(b, forOrder(3)), run(c, forOrder(4))]);
  assert.deepEqual(last.map((r) => r.reason ?? r.decision).sort(), ['ACCOUNT_LIMIT', 'GRANTED']);
  assert.equal((await daily()).usedUsdMicros, 1000000);
  assert.equal(await db.matrixTikHubRecovery.count(), 3);
  assert.equal(await count(), 3);
  console.log('PASS · T09/T10/T11 分项 · 补发并发、普通预算回滚、换机、跨矩阵共享账号日上限');
}
