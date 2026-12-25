import test from 'node:test';
import assert from 'node:assert/strict';
import example from '../contracts/fixtures/resource-summary-v2.json' with { type: 'json' };
import { resourceSummarySchema, resourceQuerySchema } from '../contracts/resource-library.ts';

test('summary contract checks Beijing day boundaries, precise decimal counts and TTL', () => {
  const data = { ...example.data, validForMs: 60000 };
  assert(resourceSummarySchema.safeParse(data).success);
  assert(resourceQuerySchema.safeParse({ kind: 'summary' }).success);
  assert(!resourceQuerySchema.safeParse({ kind: 'summary', page: 1 }).success);
  for (const counts of [
    { ...data.counts, total: '6' },
    { ...data.counts, week: '0' },
    { ...data.counts, today: 'unknown' },
    { ...data.counts, today: '-1' },
  ])
    assert(!resourceSummarySchema.safeParse({ ...data, counts }).success);
  assert(!resourceSummarySchema.safeParse({ ...data, todayStart: '2026-11-05T00:00:00Z' }).success);
  assert(!resourceSummarySchema.safeParse({ ...data, validForMs: 60001 }).success);
  assert(
    resourceSummarySchema.safeParse({
      ...data,
      counts: {
        total: '99999999999999999999',
        liveAction: '99999999999999999999',
        today: '0',
        week: '0',
        animation: '0',
        aiAnimation: '0',
        unknownListing: '0',
      },
    }).success,
  );
});
