import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const {
  MatrixDevices,
} = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/devices');
const fixture = require('../contracts/fixtures/workstation-v1.json');
const session = { organizationId: fixture.organizationId, ...fixture.station };
const { assignmentId } = fixture.assignment;

test('设备授权存储不可用时只读复核返回 v1 错误，受保护写入不执行', async () => {
  const unavailable = new Error('simulated storage outage');
  const devices = new MatrixDevices({
    async $transaction() {
      throw unavailable;
    },
  });
  await assert.rejects(devices.readAssignment(session, assignmentId), {
    status: 503,
    response: fixture.errors.find(({ status }) => status === 503),
  });
  let called = false;
  await assert.rejects(
    devices.withAssignment(session, assignmentId, async () => {
      called = true;
    }),
    unavailable,
  );
  assert.equal(called, false);
});
