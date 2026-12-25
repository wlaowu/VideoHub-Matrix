import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryPlan } from '../../src/modules/resources/discovery-plan.ts';
import { englishDiscoveryQueries } from '../../packages/business-contracts/src/resource-library-v1.ts';

const gap = 3 * 3600000;
const begin = Date.parse('2026-12-16T09:00Z');
function settings(queries) {
  return {
    theater: 'en',
    rulesRevision: 4n,
    config: { queries, autoDiscovery: true, searchBudget: 80 },
    discoveryState: { schedule: { completed: {} } },
  };
}

test('paced English search coalesces missed slots without compounding scheduler jitter', () => {
  const s = settings(englishDiscoveryQueries);
  const state = s.discoveryState.schedule;
  state.startedAt = begin;
  const late = discoveryPlan(s, begin + gap + 55000);
  assert.equal(late.slotAt, begin + gap);
  assert.equal(state.startedAt, begin);
  state.startedAt = late.slotAt;
  assert.equal(discoveryPlan(s, begin + 2 * gap - 1).due, false);
  assert.equal(discoveryPlan(s, begin + 2 * gap).due, true);
  state.startedAt = discoveryPlan(s, begin + 7 * gap + 55000).slotAt;
  assert.equal(state.startedAt, begin + 7 * gap);
  assert.equal(discoveryPlan(s, begin + 7 * gap + 60000).due, false);
});

test('English rotation does not starve channel terms when the query count is divisible by seven', () => {
  const s = settings(englishDiscoveryQueries.slice(0, 28));
  const state = s.discoveryState.schedule;
  const seen = { date: new Set(), relevance: new Set(), channel: new Set() };
  let channels = 0;
  for (let i = 0; i < 56; i++) {
    const now = begin + i * gap;
    const plan = discoveryPlan(s, now);
    assert.ok(plan.due);
    assert.equal(plan.lanes.length, 4);
    for (const lane of plan.lanes) {
      const type = lane.type === 'channel' ? 'channel' : lane.order;
      seen[type].add(plan.queries[lane.query]);
      if (type === 'channel') channels++;
      state.completed[lane.key] = now;
    }
    if (i === 7) assert.equal(channels, 8);
    Object.assign(state, {
      startedAt: plan.slotAt,
      fingerprint: plan.fingerprint,
      nextLane: plan.nextLane,
    });
  }
  for (const covered of Object.values(seen)) assert.deepEqual(covered, new Set(s.config.queries));
});

test('normalized query identity preserves a slot across cosmetic edits and invalidates it after query or rule changes', () => {
  const s = settings(['  Ｍovie ', 'movie', 'short series', 'drama', 'show']);
  const first = discoveryPlan(s, begin);
  const state = s.discoveryState.schedule;
  Object.assign(state, { fingerprint: first.fingerprint, nextLane: first.nextLane });
  s.config.queries[0] = 'movie';
  assert.equal(discoveryPlan(s, begin).fingerprint, first.fingerprint);
  s.config.queries[0] = 'new series';
  const next = discoveryPlan(s, begin);
  assert.notEqual(next.fingerprint, first.fingerprint);
  assert.equal(next.queries[0], 'new series');
  s.rulesRevision++;
  assert.notEqual(discoveryPlan(s, begin).fingerprint, next.fingerprint);
});
