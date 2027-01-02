import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const contracts = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/foundation/contracts.js');
const supplier = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/foundation/supplier.js');
const config = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/foundation/config.js');
const projection = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/foundation/projection.js');

test('foundation errors preserve category, code and a positive Retry-After', () => {
  assert.equal(
    contracts.retryAfterSeconds(
      new Date('2027-01-01T00:00:05Z'),
      new Date('2027-01-01T00:00:00.100Z'),
    ),
    5,
  );
  assert.equal(contracts.retryAfterSeconds(null), 1);
  assert.deepEqual(
    contracts.errorPayload({
      category: 'RATE_LIMITED',
      code: 'RATE_LIMITED',
      retryAfterSeconds: 3,
    }),
    {
      version: 1,
      category: 'RATE_LIMITED',
      code: 'RATE_LIMITED',
      retryAfterSeconds: 3,
    },
  );
});

test('supplier policy keeps opaque cursors and rejects cross-endpoint/page mixing', () => {
  const strategy = supplier.strategy({
    version: 1,
    provider: 'tikhub',
    endpoint: 'mock.catalog.page',
    scope: 'assigned',
  });
  assert.equal(strategy.cursorKind, 'app');
  assert.deepEqual(
    supplier.validatePage({ version: 1, items: [], hasMore: false, nextPosition: null }, strategy),
    {
      version: 1,
      items: [],
      hasMore: false,
      nextPosition: null,
    },
  );
  assert.throws(
    () =>
      supplier.validatePage({ version: 1, items: [], hasMore: true, nextPosition: null }, strategy),
    (error) => error.code === 'NEXT_POSITION_REQUIRED',
  );
  assert.throws(
    () =>
      supplier.strategy({
        version: 1,
        provider: 'tikhub',
        endpoint: 'mock.discovery.page',
        scope: 'assigned',
      }),
    (error) => error.code === 'SCOPE_ENDPOINT_MISMATCH',
  );
});

test('configuration snapshots fail closed on version or revision drift', () => {
  const snapshot = config.snapshot({
    version: 1,
    revision: 'r1',
    batchId: 'b1',
    flags: { catalog: true },
  });
  assert.equal(config.featureEnabled(snapshot, 'catalog'), true);
  assert.equal(config.featureEnabled(snapshot, 'missing'), false);
  assert.doesNotThrow(() =>
    config.assertSnapshot(snapshot, { version: 1, revision: 'r1', batchId: 'b1' }),
  );
  assert.throws(
    () => config.assertSnapshot(snapshot, { version: 1, revision: 'r2', batchId: 'b1' }),
    (error) => error.code === 'POLICY_CHANGED',
  );
});

test('history projection retains unknown cost and late evidence without mutating the source', () => {
  const event = projection.projectExecutionEvent({
    organizationId: 'org',
    workstationId: 'station',
    requestId: 'req',
    orderId: 'order',
    executionId: 'exec',
    endpoint: 'mock.catalog.page',
    state: 'TIMEOUT_UNKNOWN',
    createdAt: new Date('2027-01-01T00:00:00Z'),
    estimate: null,
    actual: null,
    receipts: [
      { createdAt: new Date('2027-01-01T00:00:01Z'), outcome: 'UNKNOWN', error: 'READ_TIMEOUT' },
    ],
  });
  assert.equal(event.kind, 'ERROR');
  assert.equal(event.estimatedUsdMicros, null);
  assert.equal(event.actualUsdMicros, null);
  assert.equal(event.fault, 'READ_TIMEOUT');
});
