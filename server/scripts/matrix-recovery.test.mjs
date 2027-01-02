import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const domain = '../apps/backend/dist/libraries/nestjs-libraries/src/matrix/recovery';
const at = Date.parse('2026-12-26T15:55:00Z');

test('T09 · 只读超时等待满五分钟，跨零点不恢复原单次数', () => {
  const { evaluateRecovery, recoveryDay, recoveryLimits } = require(domain);
  const { recovery } = require('../contracts/fixtures/collection-v1.json');
  assert.deepEqual(recoveryLimits, recovery.limits);
  const input = {
    timedOutAt: new Date(at),
    usedAttempts: 0,
    upperUsdMicros: '10000',
    accountUsedUsdMicros: 990000,
  };
  const decide = (patch = {}, elapsed = 300000) =>
    evaluateRecovery({ ...input, ...patch }, new Date(at + elapsed));
  assert.equal(recoveryDay(new Date(at + 299999)), '2026-12-26');
  assert.equal(recoveryDay(new Date(at + 300000)), '2026-12-27');
  assert.equal(decide({}, 299999), 'WAIT');
  assert.equal(decide(), 'ELIGIBLE');
  assert.equal(decide({ usedAttempts: 1 }, 86400000), 'ORDER_LIMIT');
  assert.equal(decide({ upperUsdMicros: '10001' }), 'ORDER_LIMIT');
  assert.equal(decide({ accountUsedUsdMicros: 990001 }), 'ACCOUNT_LIMIT');
  assert.equal(decide({ accountUsedUsdMicros: 1000000, upperUsdMicros: '1' }), 'ACCOUNT_LIMIT');
  for (const upperUsdMicros of [
    null,
    undefined,
    -1,
    '0',
    '-1',
    '1.1',
    '001',
    '1e2',
    '10000 ',
    '9'.repeat(40),
  ]) {
    assert.equal(decide({ upperUsdMicros }), 'INVALID');
  }
  for (const patch of [
    { timedOutAt: new Date(NaN) },
    { usedAttempts: -1 },
    { accountUsedUsdMicros: NaN },
  ]) {
    assert.equal(decide(patch), 'INVALID');
  }
});
