import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowance,
  effectiveLimit,
  subBudgetAvailable,
  statisticsLimit,
} from '../../src/modules/resources/quota.ts';
import { quotaBlocks, recordFault, nextDay } from '../../src/modules/resources/policy.ts';
import { youtubeProvider, videoMetadata } from '../../src/modules/resources/provider.ts';

test('both ledgers lend the common pool without spending peer floors or interactive capacity', () => {
  for (const [bucket, limit, floors, pool] of [
    ['search', 80, { zh: 20, en: 32 }, 20],
    ['data', 8000, { zh: 3600, en: 2400 }, 1200],
  ]) {
    for (const first of ['zh', 'en']) {
      const second = first === 'zh' ? 'en' : 'zh';
      const state = {
        day: '2026-12-16',
        active: ['zh', 'en'],
        ledger: [],
        caps: { [bucket]: limit },
      };
      const check = (scope, n, interactive = false) =>
        allowance(state, limit * 2, bucket, scope, interactive, n).error;
      const max = floors[first] + pool;
      assert.equal(check(first, max), null);
      assert.equal(check(first, max + 1), 'RESOURCE_THEATER_BUDGET');
      state.ledger.push({ bucket, scope: first, used: max, interactive: 0 });
      assert.equal(check(second, floors[second]), null);
      assert.equal(check(second, floors[second] + 1), 'RESOURCE_THEATER_BUDGET');
      assert.equal(check(first, 1), 'RESOURCE_THEATER_BUDGET');
      state.active = [first];
      assert.equal(check(first, floors[second]), null);
      state.ledger.push({ bucket, scope: second, used: floors[second], interactive: 0 });
      assert.equal(check(first, 1), 'RESOURCE_THEATER_BUDGET');
      assert.equal(check(first, 1, true), null);
      assert.equal(check(first, limit / 10 + 1, true), 'RESOURCE_MODULE_BUDGET');
    }
  }
});

test('verified project caps, statistics and rule rescans remain independent nested ceilings', () => {
  const cfg = {
    searchBudget: 80,
    dataBudget: 8000,
    projectSearchLimit: 55,
    projectDataLimit: 10000,
  };
  assert.equal(effectiveLimit(cfg, 'search'), 55);
  assert.equal(effectiveLimit(cfg, 'data'), 8000);
  assert.equal(effectiveLimit({ searchBudget: 150 }, 'search'), 100);
  assert.equal(effectiveLimit({ dataBudget: 20000 }, 'data'), 10000);
  assert.equal(statisticsLimit('zh', 8000), 105);
  assert.equal(statisticsLimit('en', 8000), 30);
  const usage = { zh: { statistics: 90, rescan: 20 }, en: { statistics: 29, rescan: 79 } };
  for (const kind of ['rescan', 'statistics']) {
    assert.equal(subBudgetAvailable({ usage }, 'en', kind, 8000), true);
    assert.equal(subBudgetAvailable({ usage }, 'en', kind, 8000, 2), false);
    usage.en[kind]++;
    assert.equal(subBudgetAvailable({ usage }, 'zh', kind, 8000), false);
  }
});

async function receiveFault(method, metadata) {
  const upstream = youtubeProvider(
    async () =>
      Response.json(
        {
          error: {
            errors: [{ reason: 'quotaExceeded' }],
            message: 'search.list daily secret',
            details: metadata
              ? [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', metadata }]
              : [],
          },
        },
        { status: 403 },
      ),
    undefined,
    async () => 'unit',
    'en',
  );
  const row = { theater: 'en', discoveryState: {}, encryptedCredential: Buffer.alloc(32) };
  const job = { kind: 'sync', id: 'fixture', params: { channelId: 'fixture' } };
  let fault;
  await assert.rejects(upstream.request(method, {}), (e) => {
    assert.equal(e.category, 'quota');
    fault = recordFault(row, job, e);
    return true;
  });
  assert.doesNotMatch(JSON.stringify(fault), /secret|quota_metric/);
  return fault;
}

test('only explicit matching YouTube quota metadata narrows project faults, with PT rollover', async () => {
  const service = 'youtube.googleapis.com';
  const search = await receiveFault('search', {
    service,
    quota_metric: service + '/search_list_requests',
  });
  const data = await receiveFault('playlistItems', {
    service,
    quota_limit: 'DataUnitsPerDayPerProject',
  });
  assert.notEqual(search.id, data.id);
  assert.equal(search.channelId, undefined);
  for (const method of ['search', 'channels', 'videos', 'playlistItems']) {
    assert.equal(quotaBlocks(search, method), method === 'search');
    assert.equal(quotaBlocks(data, method), method !== 'search');
    assert.equal(quotaBlocks(search, method, search.nextProbeAt), false);
  }
  for (const metadata of [
    undefined,
    { service, quota_metric: 'unknown' },
    { service, quota_metric: 'data_units' },
    { service: 'other', quota_metric: 'search_queries' },
    { service, quota_metric: 'search_queries', quota_limit: 'DataUnitsPerDayPerProject' },
  ]) {
    const project = await receiveFault('search', metadata);
    assert.equal(quotaBlocks(project, 'videos'), true);
    assert.equal(quotaBlocks(project, 'search'), true);
  }
  const fall = Date.parse('2026-11-01T07:00:00Z'),
    spring = Date.parse('2026-03-08T08:00:00Z');
  assert.equal(nextDay(fall) - fall, 25 * 3600000);
  assert.equal(nextDay(spring) - spring, 23 * 3600000);
});

test('failed, rejected and deleted upload states invalidate public eligibility', () => {
  for (const uploadStatus of ['processed', undefined, 'failed', 'rejected', 'deleted']) {
    const { eligibility } = videoMetadata({
      id: 'RK000000001',
      snippet: {
        channelId: 'UC' + 'x'.repeat(22),
        title: 'Drama',
        publishedAt: '2026-12-16T01:00:00Z',
      },
      contentDetails: { duration: 'PT1H' },
      status: { privacyStatus: 'public', uploadStatus },
    });
    assert.equal(eligibility.public, !uploadStatus || uploadStatus === 'processed');
  }
});
