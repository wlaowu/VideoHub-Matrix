import test from 'node:test';
import assert from 'node:assert/strict';
import {
  publisherCreditPeriod,
  publisherCreditTimeline,
  loadPublisherCreditTimeline,
} from '../apps/web/src/domain/publisher-credit-trend.ts';

const now = Date.parse('2026-11-05T16:05:00Z');
const period = publisherCreditPeriod(7, now);
const row = (id, category, spentDelta, availableDelta = 0, createdAt = '2026-11-05T16:00:00Z') => ({
  id,
  category,
  spentDelta,
  availableDelta,
  createdAt,
  kind: 'synthetic',
  delta: availableDelta,
  balanceBefore: 100,
  balanceAfter: 100 + availableDelta,
  availableAfter: 100 + availableDelta,
  heldDelta: 0,
  heldAfter: 0,
  spentAfter: Math.max(0, spentDelta),
  walletVersion: 1,
  description: 'synthetic',
  taskId: null,
  operation: null,
  orderId: null,
  reversalOf: null,
});
test('publisher chart periods use Beijing midnight and current time as the inclusive upper bound', () => {
  assert.equal(period.from, '2026-10-30T16:00:00.000Z');
  assert.equal(period.to, '2026-11-05T16:05:00.000Z');
  const result = publisherCreditTimeline([], period);
  assert.equal(result.points[0].date, '2026-10-31');
  assert.equal(result.points.at(-1).date, '2026-11-06');
});
test('chart totals count actual settlement spentDelta and keep holds releases refunds and package bonus separate', () => {
  const charge = row('charge', 'ai_charge', 30);
  const result = publisherCreditTimeline(
    [
      row('hold', 'ai_hold', 0, -30),
      charge,
      charge,
      row('release', 'ai_release', 0, 10),
      row('refund', 'service_refund', -5, 5),
      row('topup', 'recharge', 0, 20),
      row('bonus', 'recharge_bonus', 0, 5),
      row('gift', 'manual_gift', 0, 100),
      row('future', 'ai_charge', 500, 0, '2026-11-05T17:00:00Z'),
    ],
    period,
  );
  assert.equal(result.spent, 30);
  assert.equal(result.settled, 1);
  assert.equal(result.refunded, 5);
  assert.equal(result.recharged, 25);
  assert.equal(result.activeDays, 1);
  assert.equal(result.points.at(-1).spent, 30);
});
test('trend waits for all pages and deduplicates identical overlap without changing the tab ledger', async () => {
  const charge = row('charge', 'ai_charge', 30);
  const cursors = [];
  const result = await loadPublisherCreditTimeline(
    period,
    async (cursor) => {
      cursors.push(cursor);
      return {
        items: cursor ? [charge, row('charge-2', 'ai_charge', 20)] : [charge],
        nextCursor: cursor ? null : 'next-one',
      };
    },
    () => true,
  );
  assert.deepEqual(cursors, [null, 'next-one']);
  assert.equal(result.spent, 50);
  assert.equal(result.settled, 2);
});
test('trend rejects incomplete repeated cursors, changed duplicates and exhausted page budgets', async () => {
  await assert.rejects(
    loadPublisherCreditTimeline(
      period,
      async () => ({ items: [], nextCursor: 'loop' }),
      () => true,
    ),
    { message: /分页位置重复/ },
  );
  let page = 0;
  await assert.rejects(
    loadPublisherCreditTimeline(
      period,
      async () => ({
        items: [row('one', 'ai_charge', ++page)],
        nextCursor: page === 1 ? 'next' : null,
      }),
      () => true,
    ),
    { message: /发生变化/ },
  );
  page = 0;
  await assert.rejects(
    loadPublisherCreditTimeline(
      period,
      async () => ({ items: [], nextCursor: 'page-' + ++page }),
      () => true,
    ),
    { message: /尚未完整读取/ },
  );
  assert.equal(page, 50);
});
test('cancellation after IO prevents totals and further pages; invalid dates and charge direction are rejected', async () => {
  let active = true,
    calls = 0;
  await assert.rejects(
    loadPublisherCreditTimeline(
      period,
      async () => {
        calls++;
        active = false;
        return { items: [row('one', 'ai_charge', 10)], nextCursor: 'next' };
      },
      () => active,
    ),
    { message: /已改变/ },
  );
  assert.equal(calls, 1);
  assert.throws(() => publisherCreditTimeline([row('one', 'ai_charge', 1, 0, 'invalid')], period), {
    message: /时间无法核对/,
  });
  assert.throws(() => publisherCreditTimeline([row('one', 'ai_charge', -1)], period), {
    message: /方向无法核对/,
  });
});
