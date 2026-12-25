import assert from 'node:assert/strict';
import test from 'node:test';
import { recordFault } from '../../src/modules/resources/policy.ts';
import { ProviderError, videoMetadata } from '../../src/modules/resources/provider.ts';
import {
  cleanResourceSourceText,
  SOURCE_TEXT_POLICY,
} from '../../src/modules/resources/source-text.ts';
import { allowance } from '../../src/modules/resources/quota.ts';
import {
  ResourceQueryCache,
  parseResourceVersions,
} from '../../apps/admin-web/src/resource-query-cache.ts';

test('transient retry jitter is capped locally and a longer Retry-After takes precedence', (t) => {
  const when = Date.parse('2026-12-12T10:00:00Z');
  t.mock.method(Date, 'now', () => when);
  t.mock.method(Math, 'random', () => 0.5);
  const row = { theater: 'en', discoveryState: {}, encryptedCredential: Buffer.alloc(32) };
  const job = { id: 'fixture', kind: 'sync', params: {} };
  const failure = (category, retryAfter = 0) =>
    recordFault(
      row,
      job,
      new ProviderError(
        category,
        'fixture',
        'playlistItems',
        { playlistId: 'UU-test' },
        retryAfter,
      ),
    );
  for (const minutes of [2.1, 5.25, 15.75, 31.5, 60, 60])
    assert.equal(failure('transient').nextProbeAt, when + minutes * 60000);
  assert.equal(failure('transient', when + 75 * 60000).nextProbeAt, when + 75 * 60000);
  for (const minutes of [1440, 2880, 10080, 10080])
    assert.equal(failure('source').nextProbeAt, when + minutes * 60000 * 1.05);
});

test('brand text cleaning respects Unicode Latin boundaries and generic English exemptions', () => {
  assert.equal(SOURCE_TEXT_POLICY, 'source-channel-text-v2');
  assert.equal(
    cleanResourceSourceText({
      title: 'Starting Over With My Billionaire Ex | Star',
      description: 'Subscribe to @Star for more!',
      channelTitle: 'Star',
    }).title,
    'Starting Over With My Billionaire Ex',
  );
  assert.equal(
    cleanResourceSourceText({
      title: 'Climax of Revenge [Max]',
      description: 'Variables of Love',
      channelTitle: 'Max',
    }).title,
    'Climax of Revenge',
  );
  assert.equal(
    cleanResourceSourceText({
      title: 'Cafe\u0301 Romance',
      description: '',
      channelTitle: 'Cafe',
    }).title,
    'Cafe\u0301 Romance',
  );
  assert.equal(
    cleanResourceSourceText({
      title: 'CEO Secret Baby Full Movie | Short Drama',
      description: '',
      channelTitle: 'Short Drama',
    }).title,
    'CEO Secret Baby Full Movie',
  );
  assert.equal(
    cleanResourceSourceText({
      title: '九州短剧《大明反了》1-80集全',
      description: '',
      channelTitle: '九州短剧',
    }).title,
    '《大明反了》1-80集全',
  );
});

test('data interactive reserve holds one connection test point while preserving theater shares', () => {
  const day = '2026-12-12';
  // limit=50 => reserved=5, background=45 (zh=23, en=22). Theater short interactions cap at 4 interactive units.
  const fullTheaterState = {
    day,
    active: ['zh', 'en'],
    ledger: [
      { day, bucket: 'data', scope: 'zh', used: 25, interactive: 2 },
      { day, bucket: 'data', scope: 'en', used: 24, interactive: 2 },
    ],
  };
  assert.equal(
    allowance(fullTheaterState, 50, 'data', 'zh', true).error,
    'RESOURCE_THEATER_BUDGET',
  );
  const globalTest = allowance(fullTheaterState, 50, 'data', 'global', true);
  assert.equal(globalTest.error, null);
  assert.equal(globalTest.interactive, true);
});

test('videoMetadata normalizes valid offset ISO timestamps to UTC Z', () => {
  const meta = videoMetadata({
    id: 'STDIrh3YOcI',
    snippet: {
      channelId: 'UC' + 'a'.repeat(22),
      channelTitle: 'ReelShort',
      title: 'Billionaire Romance',
      description: 'Full Movie',
      publishedAt: '2026-12-12T16:30:00+08:00',
    },
    contentDetails: { duration: 'PT10M' },
    status: { privacyStatus: 'public' },
  });
  assert.equal(meta.publishedAt, '2026-12-12T08:30:00.000Z');
});

test('ResourceQueryCache preserves both theater partitions within one session and clears on session change', async () => {
  const cache = new ResourceQueryCache();
  cache.activate('youtube-access-admin:zh');
  await cache.acquire('youtube-access-admin:zh:ns1', 'v1:list', async () => ({ items: ['zh'] }))
    .promise;
  cache.activate('youtube-access-admin:en');
  await cache.acquire('youtube-access-admin:en:ns2', 'v1:list', async () => ({ items: ['en'] }))
    .promise;
  assert.deepEqual(cache.peek('youtube-access-admin:zh:ns1', 'v1:list'), { items: ['zh'] });
  assert.deepEqual(cache.peek('youtube-access-admin:en:ns2', 'v1:list'), { items: ['en'] });
  cache.activate('another-admin-session:zh');
  assert.equal(cache.peek('youtube-access-admin:zh:ns1', 'v1:list'), null);
  assert.equal(cache.peek('youtube-access-admin:en:ns2', 'v1:list'), null);
  assert.deepEqual(parseResourceVersions('catalog=3;settings=4;rules=2;jobs=9'), {
    catalog: '3',
    settings: '4',
    rules: '2',
    jobs: '9',
  });
});
