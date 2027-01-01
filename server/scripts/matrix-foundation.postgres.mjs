import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const supplier = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/foundation/supplier.js');
const projection = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/foundation/projection.js');

assert.equal(supplier.retryBoundary('READ_TIMEOUT', 'UNSENT'), 'RETRY');
assert.equal(supplier.retryBoundary('READ_TIMEOUT', 'UNKNOWN'), 'REVIEW');
assert.equal(supplier.retryBoundary('READ_TIMEOUT', 'ACKED'), 'EVIDENCE_ONLY');
const page = supplier.validatePage(
  { version: 1, items: [{ workId: 'opaque-01' }], hasMore: true, nextPosition: { cursor: '0009' } },
  supplier.strategy({
    version: 1,
    provider: 'mock',
    endpoint: 'mock.catalog.page',
    scope: 'assigned',
  }),
);
assert.equal(page.nextPosition.cursor, '0009');
const events = projection.projectExecutionHistory([
  {
    organizationId: 'o',
    workstationId: 's',
    requestId: 'r',
    orderId: 'q',
    executionId: 'old',
    endpoint: 'mock.catalog.page',
    state: 'PAGE',
    createdAt: new Date('2027-01-01T00:00:01Z'),
    estimate: null,
    actual: null,
    receipts: [{ createdAt: new Date('2027-01-01T00:00:02Z'), outcome: 'PAGE' }],
  },
  {
    organizationId: 'o',
    workstationId: 's',
    requestId: 'r',
    orderId: 'q',
    executionId: 'late',
    endpoint: 'mock.catalog.page',
    state: 'LATE_PAGE',
    createdAt: new Date('2027-01-01T00:00:03Z'),
    estimate: 0n,
    actual: null,
    receipts: [
      { createdAt: new Date('2027-01-01T00:00:04Z'), outcome: 'UNKNOWN', error: 'READ_TIMEOUT' },
    ],
  },
]);
assert.equal(events[0].executionId, 'late');
assert.equal(events[0].kind, 'ERROR');
assert.equal(events[0].estimatedUsdMicros, '0');
assert.equal(events[1].kind, 'PAGE');
console.log(
  'PASS foundation retry boundary, opaque cursor, stale/late receipt and unknown-cost history projection',
);
