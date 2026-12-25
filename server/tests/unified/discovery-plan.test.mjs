import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryPlan } from '../../src/modules/resources/discovery-plan.ts';

test('scheduled search interleaves shallow lanes, cools each filter independently and keeps scopes isolated', () => {
  const now = Date.now();
  const s = {
    theater: 'zh',
    rulesRevision: 1n,
    config: {
      autoDiscovery: true,
      queries: [
        ' Story ',
        'ＳＴＯＲＹ',
        'romance',
        'drama',
        'family',
        'marriage',
        'studio',
        'shortmax',
      ],
    },
    discoveryState: {},
  };
  const first = discoveryPlan(s, now);
  assert.equal(first.queries.length, 6);
  assert.deepEqual(
    first.lanes.map((l) => l.type),
    ['video', 'video', 'video', 'channel', 'video', 'video', 'video', 'channel'],
  );
  const completed = Object.fromEntries(first.lanes.map((l) => [l.key, now]));
  s.discoveryState = { schedule: { startedAt: now - 10800001, completed } };
  assert.equal(discoveryPlan(s, now).due, false);
  assert.equal(discoveryPlan({ ...s, theater: 'en' }, now).due, true);
  assert.equal(discoveryPlan({ ...s, rulesRevision: 2n }, now).due, true);
  assert.equal(discoveryPlan(s, now + 86400001).due, true);
  s.config.queries.push('new term');
  assert.equal(discoveryPlan(s, now).due, true);
  s.discoveryState.schedule.startedAt = now;
  assert.equal(discoveryPlan(s, now + 3599999).due, false);
});

test('English discovery rotates the full preset across quota days and respects the three-hour gap', async () => {
  const { englishDiscoveryQueries, discoveryLimit } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  const { discoveryBudgetAvailable, allowance } =
    await import('../../src/modules/resources/quota.ts');
  const queries = [...englishDiscoveryQueries];
  assert.equal(new Set(queries).size, 30);
  const now = Date.now(),
    gap = 3 * 3600000;
  const schedule = { completed: {} };
  const s = {
    theater: 'en',
    rulesRevision: 1n,
    config: { queries, autoDiscovery: true, searchBudget: 80, dataBudget: 8000 },
    discoveryState: { schedule },
  };
  const seen = new Set();
  for (let i = 0; i < 10; i++) {
    const at = now + gap * i;
    const batch = discoveryPlan(s, at);
    assert.ok(batch.due);
    assert.equal(batch.lanes.length, 4);
    for (const l of batch.lanes) {
      assert.ok(batch.queries[l.query]);
      if (l.type === 'video') seen.add(batch.queries[l.query]);
      assert.equal(schedule.completed[l.key], undefined);
      schedule.completed[l.key] = at;
    }
    Object.assign(schedule, { startedAt: at, nextLane: batch.nextLane });
    assert.equal(discoveryPlan(s, at + gap - 1).due, false);
  }
  assert.equal(seen.size, 30);
  assert.equal(discoveryLimit('en', 'search', 80), 32);
  assert.equal(discoveryLimit('zh', 'search', 80), 20);
  assert.equal(discoveryLimit('en', 'data', 8000), 2000);
  const day = '2026-12-16';
  const state = {
    day,
    active: ['zh', 'en'],
    ledger: [{ bucket: 'search', scope: 'en', used: 32, interactive: 0 }],
  };
  const budget = (s.discoveryState.continuousBudget = { day, search: 31, data: 0 });
  assert.ok(discoveryBudgetAvailable(state, s));
  budget.search++;
  assert.equal(discoveryBudgetAvailable(state, s), false);
  assert.equal(allowance(state, 80, 'search', 'zh', false, 36).error, null);
  // English has used its floor of 32 and can borrow 20 more, preserving 20 for zh.
  assert.equal(allowance(state, 80, 'search', 'en', false, 20).error, null);
  assert.equal(allowance(state, 80, 'search', 'en', false, 21).error, 'RESOURCE_THEATER_BUDGET');
  assert.equal(allowance(state, 80, 'search', 'zh', true, 8).error, null);
});

test('English rotation covers all presets for channel discovery and both video orders', async () => {
  const { englishDiscoveryQueries: queries } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  const { englishAdmission } = await import('../../src/modules/resources/classification.ts');
  const schedule = { completed: {} };
  const opts = {
    theater: 'en',
    rulesRevision: 2n,
    config: { queries, autoDiscovery: true },
    discoveryState: { schedule },
  };
  const coverage = { date: new Set(), relevance: new Set(), channel: new Set() };
  // One channel search per slot gives eight per full day, inside the same 32 requests.
  let channelCount = 0;
  for (let n = 0; n < 60; n++) {
    const now = Date.now() + n * 10800000;
    const plan = discoveryPlan(opts, now);
    assert.equal(plan.lanes.length, 4);
    for (const lane of plan.lanes) {
      if (n < 8 && lane.type === 'channel') channelCount++;
      coverage[lane.type === 'channel' ? 'channel' : (lane.order ?? 'relevance')].add(
        plan.queries[lane.query],
      );
      schedule.completed[lane.key] = now;
    }
    Object.assign(schedule, { startedAt: now, nextLane: plan.nextLane });
  }
  assert.equal(channelCount, 8);
  for (const set of Object.values(coverage)) assert.equal(set.size, 30);
  for (const title of queries)
    assert.ok(
      !englishAdmission({ title, channelTitle: 'Drama', description: '' }, 'US', false).blocked,
      title,
    );
});

test('queued pre-fingerprint timed discovery cannot send a stale search or acknowledge a lane', async () => {
  const { advanceContinuousDiscovery } =
    await import('../../src/modules/resources/acquisition-continuous.ts');
  const schedule = { startedAt: Date.now(), nextLane: 7 };
  await assert.rejects(
    advanceContinuousDiscovery({
      settings: {
        theater: 'en',
        rulesRevision: 1n,
        config: { autoDiscovery: true, maxChannels: 0, queries: ['replacement'] },
        discoveryState: { schedule },
      },
      params: {
        purpose: 'scheduled-discovery-v2',
        continuous: true,
        rulesVersion: '1',
        queries: ['removed'],
        lanes: [{ type: 'video', query: 0, key: 'old' }],
      },
      cursor: { version: 2 },
      counts: {},
      youtube: { searchPage: async () => assert.fail('stale search') },
    }),
    /RESOURCE_POLICY_CHANGED/,
  );
  assert.equal(schedule.nextLane, 7);
  assert.equal(schedule.completed, undefined);
});

test('English discovery rotates each query across six markets and keeps the market when resuming', async () => {
  const { englishDiscoveryQueries } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  const { youtubeProvider } = await import('../../src/modules/resources/provider.ts');
  const schedule = { completed: {} };
  const settings = {
    theater: 'en',
    rulesRevision: 1n,
    config: { queries: englishDiscoveryQueries, autoDiscovery: true },
    discoveryState: { schedule },
  };
  const seen = new Set(),
    keys = new Set(),
    markets = ['US', 'GB', 'CA', 'AU', 'SG', 'PH'];
  const urls = [];
  const api = youtubeProvider(
    async (url) => {
      urls.push(url.searchParams);
      return Response.json({ items: [] });
    },
    undefined,
    async () => 'fixture',
    'en',
  );
  for (let slot = 0; slot < 180; slot++) {
    const at = 1797878400000 + slot * 10800000;
    const plan = discoveryPlan(settings, at);
    assert.equal(plan.lanes.length, 4);
    assert.equal(plan.lanes.filter((l) => l.type === 'channel').length, 1);
    for (const lane of plan.lanes) {
      assert.ok(markets.includes(lane.region), JSON.stringify(lane));
      const term = plan.queries[lane.query];
      seen.add([term, lane.type, lane.order, lane.region].join('/'));
      keys.add(lane.key);
      if (slot < 8) {
        if (lane.type === 'channel') await api.searchChannelsPage(term, 'next', lane.region);
        else await api.searchPage(term, { regionCode: lane.region });
        assert.equal(urls.at(-1).get('regionCode'), lane.region);
        assert.equal(urls.at(-1).get('relevanceLanguage'), 'en');
      }
      schedule.completed[lane.key] = at;
    }
    Object.assign(schedule, {
      startedAt: at,
      nextLane: plan.nextLane,
      fingerprint: plan.fingerprint,
    });
  }
  assert.equal(seen.size, 30 * 3 * 6);
  assert.equal(keys.size, seen.size);
  assert.equal(new Set(urls.map((q) => q.get('regionCode'))).size, 6);
});

test('factory search terms do not promote excluded publishers', async () => {
  const { englishDiscoveryQueries } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  assert.equal(new Set(englishDiscoveryQueries).size, 30);
  for (const q of englishDiscoveryQueries)
    assert.doesNotMatch(
      q,
      /dramabox|reelshort|shortmax|goodshort|kalostv|flextv|moboreels|stardusttv/i,
    );
});

test('a different region never reuses a prior query result and operator casing preserves default aliases', async () => {
  const { identity } = await import('../../src/modules/resources/management-state.ts');
  const { targetedQuery } = await import('../../src/modules/resources/source-policy.ts');
  const { sourcePolicySchema } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  const search = (regionCode) => identity('search', { query: 'short story', regionCode }).operation;
  assert.notEqual(search('US'), search('CA'));
  assert.equal(search('CA'), search('CA'));
  const config = {
    sourcePolicy: sourcePolicySchema.parse({
      brands: ['dramabox', 'goodshort'],
      blockedChannels: [],
      reviewedVideos: [],
    }),
  };
  for (const term of [
    'Drama-Box full episodes',
    'DramaBoxOfficial',
    'ＤｒａｍａＢｏｘ',
    'GoodShort',
  ])
    assert.ok(targetedQuery(config, term), term);
  assert.ok(!targetedQuery(config, 'a good short drama'));
  assert.ok(!targetedQuery(config, 'DramaBoxing'));
});
