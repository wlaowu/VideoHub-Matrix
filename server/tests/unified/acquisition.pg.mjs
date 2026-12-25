import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { sealKey } from '../../src/infra/crypto.ts';
import * as worker from '../../src/modules/resources/collector.ts';

const channel = 'UC' + 'x'.repeat(22),
  video = 'RK000000000',
  other = 'RK000000001';
const vault = Buffer.alloc(32, 9);
const publishedAt = new Date(Date.now() - 3600000).toISOString();
const snippet = {
  channelId: channel,
  channelTitle: '频道',
  title: '短剧 漫剧 全集',
  description: '',
  publishedAt,
  thumbnails: { high: { url: 'https://i.ytimg.com/example.jpg' } },
};
const videoItem = (id, title = snippet.title) => ({
  id,
  snippet: { ...snippet, title },
  statistics: { viewCount: '9007199254740993' },
  contentDetails: { duration: 'PT1H' },
  status: { privacyStatus: 'public' },
});
const channelItem = {
  id: channel,
  snippet: { title: '频道' },
  contentDetails: { relatedPlaylists: { uploads: 'UU' + 'x'.repeat(22) } },
};
async function setup(t) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  assert.match((await pool.query('show server_version')).rows[0].server_version, /^17\./);
  await pool.query('update resource_library_connection set encrypted_credential=$1', [
    sealKey(vault, 'resource-library:youtube', 'fixture-key-0123456789012345'),
  ]);
  await pool.query(
    'update resource_library_settings set config=config || $1::jsonb where theater=$$zh$$',
    [{ enabled: true, autoDiscovery: false }],
  );
  const enqueue = async (kind, params) =>
    (
      await pool.query(
        'insert into resource_library_jobs(theater,kind,params) values($$zh$$,$1,$2) returning id',
        [kind, params],
      )
    ).rows[0].id;
  const read = async (id) =>
    (await pool.query('select * from resource_library_jobs where id=$1', [id])).rows[0];
  const tick = (fetcher, kind) =>
    (worker.runResourceJob ?? worker.resourceProbe)(db, vault, fetcher, undefined, kind);
  async function finish(id, fetcher) {
    let job = await read(id);
    for (let i = 0; i < 80 && job.state === 'queued'; i++) {
      await tick(fetcher, job.kind);
      job = await read(id);
    }
    assert.equal(
      job.state,
      'succeeded',
      JSON.stringify({ state: job.state, error: job.error_code, cursor: job.cursor }),
    );
    return job;
  }
  return { db, pool, enqueue, read, tick, finish };
}

test('manual import atomically publishes a mixed-genre match and preserves an exact observation', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const id = await enqueue('import', { inputs: [{ kind: 'video', id: video }] });
  const fetcher = async (url) =>
    Response.json({
      items: url.pathname.endsWith('/channels') ? [channelItem] : [videoItem(video)],
    });
  const job = await finish(id, fetcher);
  assert.equal(job.counts.addedVideos, 1);
  const row = (await pool.query('select * from resource_library_videos')).rows[0];
  assert.equal(row.state, 'published');
  assert.equal(row.genre, 'live_action');
  assert.equal(row.matches.length, 2);
  assert.equal(row.view_count, '9007199254740993');
  assert.ok(row.catalog_published_at);
  assert.equal(
    (await pool.query('select view_count from resource_library_observations')).rows[0].view_count,
    row.view_count,
  );
  const duplicate = await finish(
    await enqueue('import', { inputs: [{ kind: 'video', id: video }] }),
    async () => {
      throw Error('duplicate network');
    },
  );
  assert.equal(duplicate.counts.duplicates, 1);
});

test('channel verification resumes through empty historical pages and enqueues exactly one child', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const tokens = [];
  const job = await finish(
    await enqueue('import', {
      purpose: 'channel-collect',
      inputs: [{ kind: 'channel', id: channel }],
    }),
    async (url) => {
      const method = url.pathname.split('/').at(-1);
      if (method === 'channels') return Response.json({ items: [channelItem] });
      if (method === 'playlistItems') {
        const token = url.searchParams.get('pageToken');
        tokens.push(token);
        return Response.json({
          items: [{ contentDetails: { videoId: token ? video : other } }],
          ...(token ? {} : { nextPageToken: 'page2' }),
        });
      }
      const id = url.searchParams.get('id');
      return Response.json({ items: [videoItem(id, id === video ? snippet.title : 'news')] });
    },
  );
  assert.deepEqual(tokens, [null, 'page2']);
  assert.equal(job.counts.relatedJobs.length, 1);
  assert.equal(
    (await pool.query('select count(*)::int n from resource_library_videos')).rows[0].n,
    0,
  );
  assert.equal(
    (
      await pool.query(
        "select params->>'channelId' id from resource_library_jobs where kind='sync'",
      )
    ).rows[0].id,
    channel,
  );
});

test('credentialed search previews results, reuses its cache, and leaves the catalog empty', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  let calls = 0;
  const fetcher = async (url) => {
    calls++;
    return Response.json({
      items: url.pathname.endsWith('search') ? [{ id: { videoId: video } }] : [videoItem(video)],
    });
  };
  for (let n = 0; n < 2; n++) {
    const job = await finish(await enqueue('search', { query: '短剧' }), fetcher);
    assert.equal(job.results[0].id, video);
  }
  assert.equal(calls, 2);
  assert.equal(
    (await pool.query('select count(*)::int n from resource_library_videos')).rows[0].n,
    0,
  );
});

test('daily search limits stop network and continuous discovery resumes the correct lane and token', async (t) => {
  const { pool, enqueue, read, tick } = await setup(t);
  await pool.query('update resource_library_connection set search_budget=4');
  const id = await enqueue('discovery', { queries: ['短剧'], continuous: true });
  let calls = 0;
  const fetcher = async (url) => {
    calls++;
    assert.equal(url.searchParams.get('type'), 'video');
    return Response.json({ items: [], nextPageToken: 'second-video-page' });
  };
  for (let i = 0; i < 8 && (await read(id)).state === 'queued'; i++)
    await tick(fetcher, 'discovery');
  const job = await read(id);
  assert.equal(job.state, 'waiting_quota');
  assert.equal(calls, 1);
  assert.equal(job.cursor.continuous.lanes[0].token, 'second-video-page');
  assert.equal(
    (await pool.query("select used from resource_library_quota where bucket='search'")).rows[0]
      .used,
    1,
  );
});

test('cancel during an in-flight videos request fences all acquisition writes', async (t) => {
  const { pool, enqueue, read, tick } = await setup(t);
  const id = await enqueue('import', { inputs: [{ kind: 'video', id: video }] });
  await tick(async () => {
    await pool.query(
      "update resource_library_jobs set state='cancelled',lease_owner=null,lease_until=null where id=$1",
      [id],
    );
    return Response.json({ items: [videoItem(video)] });
  }, 'import');
  assert.equal((await read(id)).state, 'cancelled');
  assert.equal(
    (await pool.query('select count(*)::int n from resource_library_videos')).rows[0].n,
    0,
  );
});

test('concurrent schedulers enqueue due lanes once, respect syncHours and retain moderation at TTL', async (t) => {
  const { db, pool } = await setup(t);
  await pool.query(
    'update resource_library_settings set config=config || \'{"syncHours":6}\', discovery_state=\'{"automation":{"enabled":true}}\'',
  );
  await pool.query(
    "insert into resource_library_channels(theater,id,last_scan_at,next_scan_at) values($$zh$$,$1,now()-interval '7 hours',now()-interval '1 hour'),($$zh$$,$2,now()-interval '5 hours',now()+interval '1 hour')",
    [channel, 'UC' + 'y'.repeat(22)],
  );
  assert.equal(typeof worker.scheduleResourceJobs, 'function');
  await Promise.all([worker.scheduleResourceJobs(db), worker.scheduleResourceJobs(db)]);
  const { rows } = await pool.query("select params from resource_library_jobs where kind='sync'");
  assert.equal(rows.filter((r) => r.params.lane === 'latest').length, 1);
  assert.equal(rows.find((r) => r.params.lane === 'latest').params.channelId, channel);
  assert.equal(rows.filter((r) => r.params.lane === 'popular').length, 0);
});

test('endpoint failures gate other jobs and budget a scoped recovery probe', async (t) => {
  const { db, pool, tick, read, enqueue } = await setup(t);
  const first = await enqueue('search', { query: 'first' });
  const second = await enqueue('search', { query: 'second' });
  let calls = 0;
  const fail = async () => {
    calls++;
    return Response.json({ error: {} }, { status: 503 });
  };
  await tick(fail, 'search');
  await tick(fail, 'search');
  assert.equal(calls, 1);
  assert.equal((await read(second)).error_code, 'RESOURCE_CIRCUIT_OPEN');
  const { failureCircuits } = (
    await pool.query('select discovery_state from resource_library_connection')
  ).rows[0].discovery_state;
  const [fault] = Object.values(failureCircuits);
  assert.equal(fault.scope, 'endpoint');
  const probe = await enqueue('refresh', { purpose: 'failure-probe', failureId: fault.id });
  await pool.query(
    "update resource_library_connection set discovery_state=jsonb_set(discovery_state,array['failureCircuits',$1,'nextProbeAt'],'0')",
    [fault.id],
  );
  await tick(async () => Response.json({ items: [] }), 'refresh');
  assert.equal((await read(probe)).state, 'succeeded');
  assert.equal((await read(first)).state, 'queued');
});

test('statistics-refresh uses a daily data sub-budget and leaves collection and publication times intact', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  await pool.query('insert into resource_library_channels(theater,id) values($$zh$$,$1)', [
    channel,
  ]);
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,published_at,genre,source,view_count,metadata,duration_seconds) values($$zh$$,$1,$2,now()-interval '1 day','ai_animation','import',1,'{\"durationSeconds\":3600}',3600)",
    [video, channel],
  );
  const before = (await pool.query('select fetched_at,created_at from resource_library_videos'))
    .rows[0];
  const day = (
    await pool.query("select ((now() at time zone 'America/Los_Angeles')::date)::text d")
  ).rows[0].d;
  const j = await finish(
    await enqueue('refresh', { purpose: 'statistics-refresh', quotaDate: day }),
    async (url) => {
      assert.equal(url.searchParams.get('part'), 'statistics,status');
      return Response.json({
        items: [
          {
            id: video,
            status: { privacyStatus: 'public' },
            statistics: { viewCount: '18446744073709551615' },
          },
        ],
      });
    },
  );
  assert.equal(j.cursor.statisticsRequests, 1);
  assert.equal(j.counts.matched, 1);
  assert.deepEqual(
    (await pool.query('select fetched_at,created_at from resource_library_videos')).rows[0],
    before,
  );
  assert.equal(
    (await pool.query('select view_count from resource_library_observations')).rows[0].view_count,
    '18446744073709551615',
  );
});

test('concurrent equal searches share the in-flight provider page and resume without a second search charge', async (t) => {
  const { pool, enqueue, tick, read } = await setup(t);
  const first = await enqueue('search', { query: 'equal' }),
    second = await enqueue('search', { query: 'equal' });
  let release, received;
  const paused = new Promise((r) => (release = r)),
    started = new Promise((r) => (received = r));
  let calls = 0;
  const remote = async () => {
    calls++;
    received();
    if (calls === 1) await paused;
    return Response.json({ items: [] });
  };
  const pending = tick(remote, 'search');
  try {
    await started;
    await tick(remote, 'search');
  } finally {
    release();
    await pending;
  }
  for (let i = 0; i < 6; i++) {
    await pool.query("update resource_library_jobs set next_attempt_at=now() where state='queued'");
    await tick(remote, 'search');
  }
  assert.equal((await read(first)).state, 'succeeded');
  assert.equal((await read(second)).state, 'succeeded');
  assert.equal(calls, 1);
});

test('explicit reimport honors the removal watermark and automatically reviews above the old revision', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const { resourceHash } = await import('../../src/modules/resources/policy.ts');
  const {
    rows: [r],
  } = await pool.query(
    "insert into resource_library_removals(theater,kind,resource_hash,prior_revision,prior_state) values($$zh$$,'video',$1,11,'published') returning seq",
    [resourceHash(video)],
  );
  const inputs = [{ kind: 'video', id: video }];
  let calls = 0;
  const remote = async (url) => {
    calls++;
    return Response.json({
      items: url.pathname.endsWith('channels') ? [channelItem] : [videoItem(video)],
    });
  };
  await finish(await enqueue('import', { inputs }), remote);
  assert.equal(calls, 0);
  await finish(await enqueue('import', { inputs, restoreThrough: String(r.seq) }), remote);
  assert.equal(calls, 2);
  assert.deepEqual((await pool.query('select revision,state from resource_library_videos')).rows, [
    { revision: '13', state: 'published' },
  ]);
  assert.ok(
    (await pool.query('select restored_at from resource_library_removals')).rows[0].restored_at,
  );
});

test('latest and popular lanes have distinct windows, minimum views and budgets', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  await pool.query(
    'insert into resource_library_channels(theater,id,metadata) values($$zh$$,$1,$2)',
    [channel, { _uploads: channel.replace('UC', 'UU') }],
  );
  await pool.query(
    'update resource_library_settings set rules=(select jsonb_agg(rule || \'{"minViews":"999999999999999999"}\') from jsonb_array_elements(rules) rule),discovery_state=\'{"automation":{"enabled":true}}\'',
  );
  let pages = 0;
  const remote = async (url) => {
    const method = url.pathname.split('/').at(-1);
    if (method === 'playlistItems') {
      pages++;
      return Response.json({
        items: [{ contentDetails: { videoId: video, videoPublishedAt: publishedAt } }],
        ...(pages === 1 ? { nextPageToken: 'more' } : {}),
      });
    }
    if (method === 'search') {
      assert.equal(url.searchParams.get('order'), 'viewCount');
      assert.equal(url.searchParams.get('channelId'), channel);
      return Response.json({ items: [{ id: { videoId: other } }] });
    }
    return Response.json({ items: [videoItem(url.searchParams.get('id'))] });
  };
  const latest = await finish(
    await enqueue('sync', { channelId: channel, lane: 'latest' }),
    remote,
  );
  assert.equal(pages, 2);
  assert.equal(latest.counts.addedVideos, 1);
  assert.equal(latest.counts.duplicates, 1);
  assert.ok(
    (await pool.query('select last_scan_at from resource_library_channels')).rows[0].last_scan_at,
  );
  const pop = await finish(await enqueue('sync', { channelId: channel, lane: 'popular' }), remote);
  assert.equal(pop.counts.excluded, 1);
  assert.equal(
    (await pool.query('select discovery_state from resource_library_settings where theater=$$zh$$'))
      .rows[0].discovery_state.automation.popularUsed,
    1,
  );
});

test('channel search and upstream preview return snapshots without admission; local preview spends no quota', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const remote = async (url) => {
    const method = url.pathname.split('/').at(-1);
    if (method === 'search')
      return Response.json({
        items: [
          {
            id:
              url.searchParams.get('type') === 'channel'
                ? { channelId: channel }
                : { videoId: video },
          },
        ],
      });
    if (method === 'channels') return Response.json({ items: [channelItem] });
    if (method === 'playlistItems')
      return Response.json({ items: [{ contentDetails: { videoId: video } }] });
    return Response.json({ items: [videoItem(video)] });
  };
  const found = await finish(
    await enqueue('search', { target: 'channel', query: 'short' }),
    remote,
  );
  assert.equal(found.cursor.channelResults[0].id, channel);
  const preview = () =>
    enqueue('import', { purpose: 'channel-preview', inputs: [{ kind: 'channel', id: channel }] });
  const online = await finish(await preview(), remote);
  assert.deepEqual(online.cursor.preview.items[0].lanes, ['latest', 'popular']);
  assert.equal(
    (await pool.query('select count(*)::int n from resource_library_channels')).rows[0].n,
    0,
  );
  await finish(await enqueue('import', { inputs: [{ kind: 'video', id: video }] }), remote);
  const local = await finish(await preview(), async () => {
    throw Error('unexpected request');
  });
  assert.equal(local.cursor.preview.source, 'local');
});

test('continuous discovery alternates video and channel pages, admits a verified author, and records completion', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const calls = [];
  const remote = async (url) => {
    const method = url.pathname.split('/').at(-1);
    if (method === 'search') {
      const type = url.searchParams.get('type'),
        token = url.searchParams.get('pageToken');
      calls.push([type, token]);
      return Response.json(
        type === 'video' && !token
          ? { items: [{ id: { videoId: video } }], nextPageToken: 'next' }
          : { items: [] },
      );
    }
    return Response.json({ items: method === 'channels' ? [channelItem] : [videoItem(video)] });
  };
  const job = await finish(
    await enqueue('discovery', { queries: ['short'], continuous: true }),
    remote,
  );
  assert.deepEqual(calls, [
    ['video', null],
    ['channel', null],
    ['video', 'next'],
  ]);
  assert.equal(job.counts.addedChannels, 1);
  assert.equal(job.counts.relatedJobs.length, 1);
  assert.equal(job.counts.discovery.phase, 'completed');
  assert.equal(
    (await pool.query('select count(*)::int n from resource_library_videos')).rows[0].n,
    0,
  );
});

test('legacy single-run discovery checkpoints the next page across separate scheduled runs', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  await pool.query('update resource_library_settings set config=config||\'{"discoveryPages":1}\'');
  const tokens = [];
  const remote = async (url) => {
    const method = url.pathname.split('/').at(-1);
    if (method === 'search') {
      const token = url.searchParams.get('pageToken');
      tokens.push(token);
      return Response.json(
        token ? { items: [] } : { items: [{ id: { videoId: video } }], nextPageToken: 'next' },
      );
    }
    return Response.json({ items: method === 'channels' ? [channelItem] : [videoItem(video)] });
  };
  for (let i = 0; i < 2; i++)
    await finish(await enqueue('discovery', { queries: ['short'] }), remote);
  assert.deepEqual(tokens, [null, 'next']);
  assert.equal(
    (await pool.query('select source from resource_library_videos')).rows[0].source,
    'discovery',
  );
});

test('seeded channel exploration verifies history and never imports the evidence video', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const seed = 'UC' + 's'.repeat(22);
  await pool.query('insert into resource_library_channels(theater,id) values($$zh$$,$1)', [seed]);
  const job = await finish(
    await enqueue('discovery', {
      purpose: 'channel-explore',
      seedChannelId: seed,
      queries: ['short'],
    }),
    async (url) => {
      const method = url.pathname.split('/').at(-1);
      const items = {
        search: [{ id: { channelId: channel } }],
        channels: [channelItem],
        playlistItems: [{ contentDetails: { videoId: video } }],
        videos: [videoItem(video)],
      };
      return Response.json({ items: items[method] });
    },
  );
  assert.deepEqual(job.cursor.explorationUsage, { search: 1, data: 3 });
  assert.equal(job.counts.relatedJobs.length, 1);
  assert.equal(
    (await pool.query('select count(*)::int n from resource_library_videos')).rows[0].n,
    0,
  );
});

test('one unavailable source defers only that input, then resumes it after a successful probe', async (t) => {
  const { pool, enqueue, tick, read, finish } = await setup(t);
  const id = await enqueue('import', {
    inputs: [
      { kind: 'video', id: other },
      { kind: 'video', id: video },
    ],
  });
  let recovered = false;
  const remote = async (url) => {
    if (url.pathname.endsWith('channels')) return Response.json({ items: [channelItem] });
    const target = url.searchParams.get('id');
    if (target === other && !recovered)
      return Response.json({ error: { errors: [{ reason: 'videoNotFound' }] } }, { status: 404 });
    return Response.json({ items: [videoItem(target)] });
  };
  for (let i = 0; i < 6; i++) await tick(remote, 'import');
  assert.deepEqual((await pool.query('select id from resource_library_videos')).rows, [
    { id: video },
  ]);
  const pending = await read(id);
  assert.equal(pending.state, 'queued');
  const [fault] = Object.values(
    (await pool.query('select discovery_state from resource_library_settings where theater=$$zh$$'))
      .rows[0].discovery_state.failureCircuits,
  );
  recovered = true;
  await finish(await enqueue('refresh', { purpose: 'failure-probe', failureId: fault.id }), remote);
  const final = await finish(id, remote);
  assert.equal(final.counts.addedVideos, 2);
  assert.equal(final.counts.completedInputs, 2);
});

test('source probe rediscovers a changed uploads playlist before resuming the channel', async (t) => {
  const { pool, enqueue, finish, tick } = await setup(t);
  const old = channel.replace('UC', 'UU'),
    fresh = 'UU' + 'a'.repeat(22);
  await pool.query(
    'insert into resource_library_channels(theater,id,metadata) values($$zh$$,$1,$2)',
    [channel, { _uploads: old }],
  );
  await enqueue('sync', { channelId: channel, lane: 'latest' });
  await tick(
    async () =>
      Response.json({ error: { errors: [{ reason: 'playlistNotFound' }] } }, { status: 404 }),
    'sync',
  );
  const [fault] = Object.values(
    (await pool.query('select discovery_state from resource_library_settings where theater=$$zh$$'))
      .rows[0].discovery_state.failureCircuits,
  );
  const probe = await enqueue('refresh', {
    purpose: 'failure-probe',
    failureId: fault.id,
    channelId: channel,
  });
  const calls = [];
  await finish(probe, async (url) => {
    calls.push(url.pathname.split('/').at(-1));
    if (url.pathname.endsWith('channels'))
      return Response.json({
        items: [{ ...channelItem, contentDetails: { relatedPlaylists: { uploads: fresh } } }],
      });
    if (url.searchParams.get('playlistId') !== fresh)
      return Response.json(
        { error: { errors: [{ reason: 'playlistNotFound' }] } },
        { status: 404 },
      );
    return Response.json({ items: [] });
  });
  assert.deepEqual(calls, ['channels', 'playlistItems']);
  assert.equal(
    (await pool.query('select metadata from resource_library_channels')).rows[0].metadata._uploads,
    fresh,
  );
});

test('scheduler recovers an expired in-flight provider request, ignores the stale response, and retains its quota', async (t) => {
  const { db, pool, enqueue, tick, read } = await setup(t);
  const id = await enqueue('search', { query: 'expired' });
  let started, release;
  const ready = new Promise((r) => (started = r)),
    wait = new Promise((r) => (release = r));
  const pending = tick(async () => {
    started();
    await wait;
    return Response.json({ items: [] });
  }, 'search');
  try {
    await ready;
    await pool.query(
      "update resource_library_jobs set lease_until=now()-interval '1 second' where id=$1",
      [id],
    );
    await worker.scheduleResourceJobs(db);
  } finally {
    release();
    await pending;
  }
  const job = await read(id);
  assert.equal(job.state, 'queued');
  assert.equal(job.error_code, 'RESOURCE_UPSTREAM_UNAVAILABLE');
  assert.equal(job.lease_owner, null);
  const [f] = Object.values(
    (await pool.query('select discovery_state from resource_library_connection')).rows[0]
      .discovery_state.failureCircuits,
  );
  assert.equal(f.reason, 'requestOutcomeUnknown');
  assert.equal(
    (await pool.query("select used from resource_library_quota where bucket='search'")).rows[0]
      .used,
    1,
  );
});

test('retention prunes expired observations, quota and cached results while preserving decisions and curated records', async (t) => {
  const { db, pool, enqueue } = await setup(t);
  const id = await enqueue('search', { query: 'old' });
  await pool.query(
    "update resource_library_jobs set state='succeeded',results='[{}]',updated_at=now()-interval '31 days' where id=$1",
    [id],
  );
  await pool.query(
    "insert into resource_library_quota(scope,day,bucket,used) values($$zh$$,current_date-40,'data',2)",
  );
  await pool.query(
    "insert into resource_library_search_cache(theater,cache_key,expires_at) values($$zh$$,'old',now()-interval '1 day')",
  );
  await pool.query('insert into resource_library_channels(theater,id) values($$zh$$,$1)', [
    channel,
  ]);
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,published_at,genre,source,created_at,state,curated_title,metadata,duration_seconds) values($$zh$$,$1,$2,now()-interval '31 days','ai_animation','import',now()-interval '31 days','unpublished','manual','{\"durationSeconds\":3600}',3600)",
    [video, channel],
  );
  await pool.query(
    "insert into resource_library_observations(theater,video_id,observed_at,view_count) values($$zh$$,$1,now()-interval '9 days',10)",
    [video],
  );
  await pool.query(
    "insert into resource_library_decisions(theater,resource_hash,state) values($$zh$$,'moderated','unpublished')",
  );
  await worker.scheduleResourceJobs(db);
  assert.deepEqual(
    (
      await pool.query(
        'select (select count(*) from resource_library_quota)::int q,(select count(*) from resource_library_search_cache)::int cache,(select count(*) from resource_library_observations)::int obs,(select curated_title from resource_library_videos) title,(select state from resource_library_decisions) decision,(select results from resource_library_jobs where id=$1) results',
        [id],
      )
    ).rows[0],
    { q: 0, cache: 0, obs: 0, title: 'manual', decision: 'unpublished', results: [] },
  );
});

test('a delayed rejection cannot reopen an endpoint after a newer probe closed it', async (t) => {
  const { enqueue, tick, pool, finish } = await setup(t);
  let release, started;
  const waiting = new Promise((r) => (release = r)),
    ready = new Promise((r) => (started = r));
  await enqueue('search', { query: 'racing1' });
  await enqueue('search', { query: 'racing2' });
  const bad = () => Response.json({ error: {} }, { status: 503 });
  const slow = tick(async () => {
    started();
    await waiting;
    return bad();
  }, 'search');
  try {
    await ready;
    await tick(async () => bad(), 'search');
    const [fault] = Object.values(
      (await pool.query('select discovery_state from resource_library_connection')).rows[0]
        .discovery_state.failureCircuits,
    );
    await finish(
      await enqueue('refresh', { purpose: 'failure-probe', failureId: fault.id }),
      async () => Response.json({ items: [] }),
    );
  } finally {
    release();
    await slow;
  }
  const [f] = Object.values(
    (await pool.query('select discovery_state from resource_library_connection')).rows[0]
      .discovery_state.failureCircuits,
  );
  assert.equal(f.phase, 'closed');
});

test('credential validation returns public sample metadata and rate-limits repeated validation on the same key', async (t) => {
  const { pool, enqueue, finish, tick, read } = await setup(t);
  const remote = async () => Response.json({ items: [videoItem(video)] });
  const j = await finish(await enqueue('test', { videoId: video }), remote);
  assert.equal(j.results[0]?.id, video);
  const second = await enqueue('test', { videoId: video });
  await tick(remote, 'test');
  assert.equal((await read(second)).error_code, 'RESOURCE_PROBE_COOLDOWN');
  assert.equal(
    (await pool.query("select used from resource_library_quota where bucket='data'")).rows[0].used,
    1,
  );
});

test('search-cache fill counts result bytes against the 32 MiB aggregate cap', async (t) => {
  const { pool, finish, enqueue } = await setup(t);
  await pool.query(
    "insert into resource_library_search_cache(theater,cache_key,bytes,expires_at) values($$zh$$,'prior',33554175,now()+interval '1 hour')",
  );
  const job = await finish(await enqueue('search', { query: 'large' }), async (url) =>
    Response.json({
      items: url.pathname.endsWith('search') ? [{ id: { videoId: video } }] : [videoItem(video)],
    }),
  );
  assert.equal(job.results.length, 1);
  assert.equal(
    (await pool.query('select coalesce(sum(bytes),0)::int n from resource_library_search_cache'))
      .rows[0].n <= 33554432,
    true,
  );
});

test('newly due automatic discovery retains its reserved search budget before its scheduler tick', async (t) => {
  const { pool, enqueue, tick, read } = await setup(t);
  await pool.query(
    'update resource_library_settings set config=config || \'{"autoDiscovery":true,"searchBudget":2,"discoverySearchReserve":1}\'',
  );
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  await pool.query('update resource_library_connection set search_budget=2');
  await pool.query(
    "insert into resource_library_quota(day,bucket,scope,used,interactive) values($1,'search','zh',1,1)",
    [quotaDay()],
  );
  const id = await enqueue('search', { query: 'manual' });
  let calls = 0;
  await tick(async () => {
    calls++;
    return Response.json({ items: [] });
  }, 'search');
  const j = await read(id);
  assert.equal(j.state, 'waiting_quota');
  assert.equal(j.error_code, 'RESOURCE_DISCOVERY_RESERVE');
  assert.equal(calls, 0);
});

test('a malformed metadata response gets bounded backoff with an endpoint circuit', async (t) => {
  const { enqueue, tick, read } = await setup(t);
  const id = await enqueue('import', { inputs: [{ kind: 'video', id: video }] });
  await tick(
    async () =>
      Response.json({
        items: [{ id: video, snippet: { title: 'missing channel and timestamp' } }],
      }),
    'import',
  );
  const j = await read(id);
  assert.equal(j.state, 'queued');
  assert.ok(Date.parse(j.next_attempt_at) > Date.now());
  assert.equal(j.error_code, 'RESOURCE_UPSTREAM_UNAVAILABLE');
});

test('claim racing the scheduler cannot steal an expired request before its unknown outcome is recorded', async (t) => {
  const { db, pool, enqueue, tick } = await setup(t);
  const { claimJob } = await import('../../src/modules/resources/jobs.ts');
  const id = await enqueue('search', { query: 'lease' });
  let started, release;
  const ready = new Promise((r) => (started = r)),
    wait = new Promise((r) => (release = r));
  const pending = tick(async () => {
    started();
    await wait;
    return Response.json({ items: [] });
  }, 'search');
  try {
    await ready;
    await pool.query(
      "update resource_library_jobs set lease_until=now()-interval '1 second' where id=$1",
      [id],
    );
    assert.equal(await claimJob(db, 'search'), null);
  } finally {
    release();
    await pending;
  }
});

test('unlimited channel collection keeps scheduling and admitting beyond 1000 active channels', async (t) => {
  const { db, pool, enqueue, finish } = await setup(t);
  await pool.query(`insert into resource_library_channels(theater,id,last_scan_at,next_scan_at)
    select 'zh','UC'||lpad(i::text,22,'0'),now(),now()+interval '1 day' from generate_series(1,1001) i`);
  await pool.query("update resource_library_settings set config=config||$1 where theater='zh'", [
    { autoDiscovery: true, queries: ['短剧'], maxChannels: 0 },
  ]);
  await worker.scheduleResourceJobs(db);
  const scheduled = await pool.query(
    "select id from resource_library_jobs where kind='discovery' and theater='zh'",
  );
  assert.equal(scheduled.rowCount, 1);
  const id = await enqueue('import', { inputs: [{ kind: 'video', id: video }] });
  await finish(id, async (url) =>
    Response.json({
      items: url.pathname.endsWith('/channels') ? [channelItem] : [videoItem(video)],
    }),
  );
  const active = await pool.query(
    "select count(*)::int n from resource_library_channels where theater='zh' and state='active'",
  );
  assert.equal(active.rows[0].n, 1002);
});

test('English admission checks each video and automatically excludes ambiguous sources without a manual queue', async (t) => {
  const { pool, finish } = await setup(t);
  const englishId = 'UC' + 'e'.repeat(22);
  const cases = [
    // Verified status cannot make an excluded publisher eligible.
    ...['DramaBox', 'ReelShort', 'ShortMax', 'Kalos TV Official', 'MoboReels'].map((name) => [
      'HK',
      name,
      'Vertical Drama Full Movie',
      'en-US',
      true,
      null,
    ]),
    ['HK', 'River Studio', 'Vertical Drama Full Movie', 'en-US', true, 'published'],
    ['HK', 'River Studio', 'The Secret Heiress Episode 1-60', 'en-US', true, null],
    ['SG', 'Secret Garden', 'Vertical Drama Full Movie', null, true, 'published'],
    ['US', 'River Studio', 'Vertical Drama Full Movie', null, false, 'published'],
    ['SG', 'Secret Garden', 'Vertical Drama Full Movie', 'en', false, 'published'],
    ['HK', 'Movie House', 'Vertical Drama Full Movie', 'en', false, 'published'],
    ['SG', 'Secret Garden', 'Vertical Drama Full Movie', 'es', false, 'rejected'],
    ['US', 'Indie Films', 'Daily Campus Vlog', 'en-US', true, null],
    [null, 'Indie Films', 'Vertical Drama Full Movie', null, false, 'published'],
    [
      'US',
      'Indie Films',
      'Daily Campus Vlog',
      'en-US',
      false,
      'rejected',
      'automatic',
      'Watching a vertical drama tonight',
    ],
    ['US', 'Indie Films', 'Vertical Drama Full Movie', 'zh-CN', false, 'rejected'],
    ['GB', 'Indie Films', 'Vertical Drama Full Movie Eng-Sub', 'en', false, 'published'],
    ['GB', 'Indie Films', 'Vertical Drama Full Movie Eng-Sub', null, false, 'rejected'],
    ['GB', 'Indie Films', 'Vertical Drama Full Movie Eng-Sub', 'zh', true, 'rejected'],
    [
      'US',
      'Drama House',
      'She Married Her Enemy',
      'en-US',
      false,
      'published',
      'automatic',
      'Full short drama #cdrama English Subtitles © 版权所有',
    ],
    [
      'US',
      'Drama House',
      'She Married Her Enemy',
      null,
      true,
      'published',
      'automatic',
      'An original short drama',
    ],
    [
      'US',
      'Drama House',
      'She Married Her Enemy',
      null,
      false,
      'rejected',
      'automatic',
      'An original short drama',
    ],
    ['US', 'Indie Films', '短剧 Vertical Drama Full Movie', 'en', false, null],
    [null, 'Indie Films', 'Vertical Drama Full Movie', null, false, 'published', 'manual'],
    [
      'US',
      'Passion Twist Drama',
      'He Sacrificed His Wife to Save His Brother',
      'en-US',
      false,
      'published',
      'automatic',
      'Watch this short drama',
    ],
    [
      'US',
      'Passion Twist Drama',
      'The Billionaire Returns',
      null,
      false,
      'rejected',
      'automatic',
      'Watch this short drama',
    ],
    ...['IN', 'PK', 'BD', 'NG', 'GH'].map((country) => [
      country,
      'Local Drama',
      'Vertical Drama Full Movie',
      'en',
      false,
      null,
    ]),
  ];
  for (const [
    index,
    [country, channelTitle, title, audio, official, state, mode, description],
  ] of cases.entries()) {
    const id = 'EN' + String(index).padStart(9, '0');
    const author = index === 0 ? englishId : 'UC' + String(index).padStart(22, '0');
    await pool.query("update resource_library_settings set config=config||$1 where theater='en'", [
      {
        enabled: true,
        reviewMode: mode ?? 'automatic',
        verifiedEnglishChannels: official ? [author] : [],
      },
    ]);
    const {
      rows: [job],
    } = await pool.query(
      "insert into resource_library_jobs(theater,kind,params) values('en','import',$1) returning id",
      [{ inputs: [{ kind: 'video', id }] }],
    );
    await finish(job.id, async (url) =>
      Response.json({
        items: url.pathname.endsWith('/channels')
          ? [
              {
                id: author,
                snippet: { title: channelTitle, country },
                contentDetails: { relatedPlaylists: { uploads: 'UU' + author.slice(2) } },
              },
            ]
          : [
              {
                ...videoItem(id),
                snippet: {
                  ...snippet,
                  title,
                  description: description ?? snippet.description,
                  channelId: author,
                  channelTitle,
                  defaultAudioLanguage: audio,
                },
              },
            ],
      }),
    );
    const { rows } = await pool.query(
      "select state,metadata from resource_library_videos where theater='en' and id=$1",
      [id],
    );
    assert.equal(rows[0]?.state ?? null, state, title + ' ' + country);
    if (state === 'rejected') assert.ok(rows[0].metadata._admission.length);
  }
  assert.equal(
    (await pool.query("select count(*)::int n from resource_library_decisions where theater='en'"))
      .rows[0].n,
    0,
  );
});

test('concurrent background reservations stop at theater guarantees and leave the final unit for interaction', async (t) => {
  const { db, pool } = await setup(t);
  const { claimJob } = await import('../../src/modules/resources/jobs.ts');
  const { reserve, quotaDay, nextDay } = await import('../../src/modules/resources/policy.ts');
  await pool.query('update resource_library_settings set config=config||\'{"enabled":true}\'');
  await pool.query('update resource_library_connection set data_budget=5');
  const {
    rows: [connection],
  } = await pool.query('select encrypted_credential from resource_library_connection');
  for (const theater of ['zh', 'en']) {
    await pool.query(
      "insert into resource_library_jobs(theater,kind) select $1,'import' from generate_series(1,3)",
      [theater],
    );
    const jobs = await Promise.all([claimJob(db), claimJob(db), claimJob(db)]);
    const results = await Promise.allSettled(
      jobs.map((j) =>
        reserve(db, j, connection.encrypted_credential, vault, 'videos', { id: video }),
      ),
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2);
    assert.equal(
      results.find((r) => r.status === 'rejected').reason.message,
      'RESOURCE_THEATER_BUDGET',
    );
  }
  await pool.query("insert into resource_library_jobs(theater,kind) values('global','test')");
  const j = await claimJob(db, 'test');
  await reserve(db, j, connection.encrypted_credential, vault, 'videos', { id: video });
  assert.equal(
    (await pool.query('select sum(used)::int n from resource_library_quota')).rows[0].n,
    5,
  );
  const midnight = Date.parse('2026-03-09T07:00:00Z');
  assert.equal(nextDay(midnight - 1000), midnight);
  assert.notEqual(quotaDay(midnight - 1), quotaDay(midnight));
});

test('short interactions lead the next claim and the lower-usage theater receives the next ordinary claim', async (t) => {
  const { db, pool } = await setup(t);
  const { claimJob } = await import('../../src/modules/resources/jobs.ts');
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  await pool.query(
    "update resource_library_settings set config=jsonb_set(config,'{enabled}','true')",
  );
  await pool.query(
    "insert into resource_library_quota(day,bucket,scope,used) values ($1,'data','zh',5)",
    [quotaDay()],
  );
  await pool.query(
    "insert into resource_library_jobs(theater,kind,next_attempt_at) values ('zh','import',now()-interval '2 hours'),('en','import',now()-interval '1 hour'),('zh','search',now())",
  );
  assert.equal((await claimJob(db)).kind, 'search');
  assert.equal((await claimJob(db)).theater, 'en');
  assert.equal((await claimJob(db)).theater, 'zh');
});

test('scheduled mixed discovery ingests known and new authors, deduplicates details and never rejects unrelated search hits', async (t) => {
  const { db, pool, finish } = await setup(t);
  const existing = 'UC' + 'z'.repeat(22);
  await pool.query("insert into resource_library_channels(theater,id) values('zh',$1)", [existing]);
  await pool.query("update resource_library_settings set config=config || $1 where theater='zh'", [
    { autoDiscovery: true, queries: ['短剧'] },
  ]);
  await worker.scheduleResourceJobs(db);
  const {
    rows: [job],
  } = await pool.query("select * from resource_library_jobs where kind='discovery'");
  assert.equal(job.params.purpose, 'scheduled-discovery-v2');
  let metadataCalls = 0;
  const done = await finish(job.id, async (url) => {
    const method = url.pathname.split('/').at(-1);
    if (method === 'search')
      return Response.json({
        items:
          url.searchParams.get('type') === 'channel'
            ? []
            : [video, other, 'RK000000002'].map((videoId) => ({ id: { videoId } })),
      });
    if (method === 'channels') {
      metadataCalls++;
      assert.equal(url.searchParams.get('maxResults'), '50');
      assert.equal(url.searchParams.get('id'), channel);
      return Response.json({ items: [channelItem] });
    }
    assert.equal(method, 'videos');
    return Response.json({
      items: [
        videoItem(video),
        { ...videoItem(other), snippet: { ...snippet, channelId: existing } },
        videoItem('RK000000002', '晚间新闻'),
      ],
    });
  });
  assert.equal(metadataCalls, 1);
  assert.equal(done.counts.addedVideos, 2);
  assert.equal(done.counts.addedChannels, 1);
  const { dailyCounts } = await import('../../src/modules/resources/daily-counts.ts');
  const { settingsFor } = await import('../../src/modules/resources/theaters.ts');
  const daily = await db.transaction(async (tx) =>
    dailyCounts(tx, await settingsFor(tx, 'zh'), Date.now(), '2'),
  );
  assert.equal(daily.discoveryStats.newChannels, 2);
  assert.equal(daily.discoveryStats.held, 0);
  assert.deepEqual(daily.discoveryStats.byQuery, [
    {
      query: '短剧',
      searches: 2,
      addedVideos: 2,
      addedChannels: 1,
      duplicates: done.counts.duplicates,
    },
  ]);
  assert.equal(done.counts.relatedJobs.length, 1);
  assert.equal((await pool.query('select * from resource_library_decisions')).rowCount, 0);
  await pool.query(
    "update resource_library_settings set discovery_state=jsonb_set(discovery_state,'{schedule,startedAt}','0') where theater='zh'",
  );
  await worker.scheduleResourceJobs(db);
  assert.equal(
    (await pool.query("select * from resource_library_jobs where kind='discovery'")).rowCount,
    1,
  );
});

test('scheduled discovery sheds a historical circuit and isolated 404s, then verifies a healthy author and advances', async (t) => {
  const { pool, read, tick, finish } = await setup(t);
  const bad = 'UC' + 'b'.repeat(22);
  const missing = 'UC' + 'm'.repeat(22);
  const historical = 'UC' + 'h'.repeat(22);
  const uploads = (id) => 'UU' + id.slice(2);
  const {
    rows: [s],
  } = await pool.query(
    'update resource_library_settings set config=config || \'{"autoDiscovery":true,"discoveryPages":1}\' where theater=\'zh\' returning rules_revision',
  );
  const {
    rows: [{ id }],
  } = await pool.query(
    "insert into resource_library_jobs(theater,kind,params,cursor) values('zh','discovery',$1,'{\"version\":2}') returning id",
    [
      {
        purpose: 'scheduled-discovery-v2',
        continuous: true,
        queries: ['initial', 'next'],
        rulesVersion: String(s.rules_revision),
        lanes: [
          { type: 'channel', query: 0, key: 'first' },
          { type: 'video', query: 1, key: 'next' },
        ],
      },
    ],
  );
  const searches = [];
  const details = [];
  const playlists = [];
  const unavailable = (reason) =>
    Response.json({ error: { errors: [{ reason }] } }, { status: 404 });
  const remote = async (url) => {
    switch (url.pathname.split('/').at(-1)) {
      case 'search': {
        const query = url.searchParams.get('q');
        searches.push(query);
        return Response.json(
          query === 'initial'
            ? {
                items: [bad, missing, channel, historical].map((channelId) => ({
                  id: { channelId },
                })),
                nextPageToken: 'first-page-token',
              }
            : { items: [] },
        );
      }
      case 'channels': {
        const ids = url.searchParams.get('id').split(',');
        details.push(ids);
        if (ids.includes(missing)) return unavailable('channelNotFound');
        assert.ok(!ids.includes(historical));
        return Response.json({
          items: ids.map((id) => ({
            ...channelItem,
            id,
            contentDetails: { relatedPlaylists: { uploads: uploads(id) } },
          })),
        });
      }
      case 'playlistItems': {
        const playlist = url.searchParams.get('playlistId');
        playlists.push(playlist);
        return playlist === uploads(bad)
          ? unavailable('playlistNotFound')
          : Response.json({ items: [{ contentDetails: { videoId: video } }] });
      }
      case 'videos':
        return Response.json({ items: [videoItem(video)] });
      default:
        throw Error('unexpected provider method');
    }
  };
  await tick(remote, 'discovery');
  assert.equal((await read(id)).cursor.continuous.pool.length, 4);
  const { createHash } = await import('node:crypto');
  const {
    rows: [{ encrypted_credential }],
  } = await pool.query('select encrypted_credential from resource_library_connection');
  const faultId = 'e'.repeat(64);
  await pool.query(
    "update resource_library_settings set discovery_state=jsonb_set(discovery_state,'{failureCircuits}',$1) where theater='zh'",
    [
      {
        [faultId]: {
          id: faultId,
          scope: 'playlist',
          target: uploads(historical),
          channelId: historical,
          category: 'source',
          method: 'playlistItems',
          phase: 'open',
          nextProbeAt: Date.now() + 86400000,
          credential: createHash('sha256')
            .update(encrypted_credential.toString('base64'))
            .digest('hex'),
        },
      },
    ],
  );
  const done = await finish(id, remote);
  assert.deepEqual(searches, ['initial', 'next']);
  assert.ok(details.some((ids) => ids.length > 1 && ids.includes(missing)));
  assert.ok(details.some((ids) => ids.length === 1 && ids[0] === missing));
  assert.deepEqual(playlists.sort(), [uploads(bad), uploads(channel)].sort());
  assert.equal(done.counts.addedChannels, 1);
  assert.equal(done.counts.unavailable, 3);
  assert.equal(done.cursor.continuous.lanes[0].token, 'first-page-token');
  assert.ok(done.cursor.continuous.seen.includes(historical));
  const {
    rows: [history],
  } = await pool.query(
    "select discovery_state->'failureCircuits' as faults from resource_library_settings where theater='zh'",
  );
  assert.deepEqual(Object.keys(history.faults), [faultId]);
  assert.equal((await pool.query('select 1 from resource_library_decisions')).rowCount, 0);
});

test('initial uploads backfill stops at three pages and daily increments keep their complete checkpoint', async (t) => {
  const { pool, finish, enqueue } = await setup(t);
  const since = new Date(Date.now() - 5 * 86400000).toISOString();
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata,last_scan_at) values('zh',$1,$2,$3)",
    [channel, { _uploads: 'UU' + 'x'.repeat(22) }, since],
  );
  await pool.query(
    "update resource_library_settings set config=config || $1, rules=(select jsonb_agg(r||$2) from jsonb_array_elements(rules) r) where theater='zh'",
    [{ popularLimit: 1 }, { minViews: '9000' }],
  );
  let pages = 0;
  const remote = async (url) => {
    const method = url.pathname.split('/').at(-1);
    if (method === 'playlistItems') {
      const n = ++pages;
      return Response.json({
        items: [
          {
            contentDetails: { videoId: 'RK' + String(n).padStart(9, '0'), videoPublishedAt: since },
          },
        ],
        ...(n < 5 ? { nextPageToken: 'page' + n } : {}),
      });
    }
    assert.equal(method, 'videos');
    const item = videoItem(url.searchParams.get('id'));
    return Response.json({
      items: [
        {
          ...item,
          snippet: { ...item.snippet, publishedAt: since },
          statistics: { viewCount: pages === 1 ? '1' : '10000' },
        },
      ],
    });
  };
  const first = await finish(
    await enqueue('sync', { channelId: channel, lane: 'latest', trigger: 'resume' }),
    remote,
  );
  assert.match(first.counts.phase, /回溯已截断/);
  assert.equal(first.counts.addedVideos, 1);
  assert.equal(pages, 3);
  assert.equal(
    new Date(
      (await pool.query('select last_scan_at from resource_library_channels')).rows[0].last_scan_at,
    ).toISOString(),
    since,
  );
  pages = 0;
  const next = await finish(await enqueue('sync', { channelId: channel }), remote);
  assert.equal(pages, 5);
  assert.equal(next.counts.addedVideos, 4);
});

test('dual 3000-channel workload bounds runnable scans, preserves waiting IDs, serves interactive work and growth observations', async (t) => {
  const { db, pool, tick, enqueue, read } = await setup(t);
  await pool.query('update resource_library_settings set config=config||$1', [
    { enabled: true, autoDiscovery: false },
  ]);
  await pool.query(`insert into resource_library_channels(theater,id,metadata)
    select theater, 'UC'||lpad(i::text,22,'0'),jsonb_build_object('id','UC'||lpad(i::text,22,'0'),'title','fixture','description','','thumbnail',null,'url','https://www.youtube.com/channel/UC'||lpad(i::text,22,'0'),'subscriberCount',null,'videoCount',null,'fetchedAt','2026-01-01T00:00:00.000Z')
    from resource_library_settings cross join generate_series(1,3000) i`);
  await pool.query(`insert into resource_library_videos(theater,id,channel_id,published_at,genre,source,view_count,duration_seconds,metadata,state)
    select theater,lpad((right(id,4)::int*10+i)::text,11,'0'),id,now(),'live_action','latest',10,3600,'{"durationSeconds":3600}'::jsonb,'published' from resource_library_channels cross join generate_series(1,10) i`);
  await pool.query(`insert into resource_library_jobs(theater,kind,state,params)
    select theater::text::resource_scope,'sync','succeeded',jsonb_build_object('channelId',id,'lane','latest') from resource_library_channels cross join generate_series(1,4)`);
  await pool.query(`insert into resource_library_jobs(theater,kind,state,params,next_attempt_at)
    select theater::text::resource_scope,'sync','waiting_quota',jsonb_build_object('channelId',id),now()+interval '1 day' from resource_library_channels where right(id,4)::int<=24`);
  for (const table of ['channels', 'videos', 'jobs'])
    await pool.query('analyze resource_library_' + table);
  const times = [];
  for (let i = 0; i < 6; i++) {
    const start = performance.now();
    await worker.scheduleResourceJobs(db);
    times.push(performance.now() - start);
  }
  const { rows } = await pool.query(
    "select theater,count(*)::int n,count(distinct params->>'channelId')::int ids from resource_library_jobs where kind='sync' and state='queued' group by theater",
  );
  assert.deepEqual(
    rows.map((x) => [x.n, x.ids]),
    [
      [24, 24],
      [24, 24],
    ],
  );
  assert.equal(
    (
      await pool.query(
        "select 1 from resource_library_jobs where kind='sync' and state='queued' and right(params->>'channelId',4)::int<=24",
      )
    ).rowCount,
    0,
  );
  // At midnight previously paid checkpoints become due together. Admit only free queue slots.
  await pool.query(
    "update resource_library_jobs set next_attempt_at=now() where state='waiting_quota'",
  );
  await worker.scheduleResourceJobs(db);
  assert.equal(
    (await pool.query("select 1 from resource_library_jobs where kind='sync' and state='queued'"))
      .rowCount,
    48,
  );
  await pool.query(
    "update resource_library_jobs set state='succeeded' where id in (select id from resource_library_jobs where kind='sync' and state='queued' and theater='zh' limit 4)",
  );
  await worker.scheduleResourceJobs(db);
  assert.equal(
    (
      await pool.query(
        "select 1 from resource_library_jobs where state='waiting_quota' and theater='zh'",
      )
    ).rowCount,
    20,
  );
  const { channelList } = await import('../../src/modules/resources/management-library.ts');
  const { settingsFor } = await import('../../src/modules/resources/theaters.ts');
  const listStart = performance.now();
  await db.transaction(async (tx) => {
    const page = await channelList(
      tx,
      { page: 30, pageSize: 50, includeProgress: true, includeAutomation: true },
      await settingsFor(tx, 'zh'),
    );
    assert.equal(page.total, 3000);
    assert.equal(page.items.length, 50);
  });
  t.diagnostic(
    '6000 channels, 60000 videos, 24000 historical jobs; schedule ms ' +
      times.map(Math.round).join('/') +
      '; management page ms ' +
      Math.round(performance.now() - listStart),
  );
  const interactive = await enqueue('search', { query: 'priority test' });
  const remote = async (url) => {
    if (url.pathname.endsWith('videos')) {
      assert.equal(url.searchParams.get('part'), 'statistics,status');
      assert.equal(url.searchParams.get('id').split(',').length, 50);
    }
    return Response.json({
      items: url.pathname.endsWith('videos')
        ? url.searchParams
            .get('id')
            .split(',')
            .map((id) => ({
              id,
              statistics: { viewCount: '25' },
              status: { privacyStatus: 'public' },
            }))
        : [],
    });
  };
  await tick(remote);
  assert.ok(
    (await read(interactive)).state === 'succeeded' ||
      (await read(interactive)).counts.version === 2,
  );
  for (let i = 0; i < 125; i++) {
    const remaining = await pool.query(
      "select 1 from resource_library_jobs where params->>'purpose'='statistics-refresh' and state<>'succeeded'",
    );
    if (!remaining.rowCount) break;
    await tick(remote);
  }
  const stats = await pool.query(
    "select theater,state,(cursor->>'statisticsRequests')::int used from resource_library_jobs where params->>'purpose'='statistics-refresh'",
  );
  assert.equal(stats.rowCount, 2);
  // 30,000 rows per theater need ceil(30,000 / 7 / 50) calls. English
  // can borrow the 15 shared slots on top of its guaranteed 15.
  assert.ok(stats.rows.every((r) => r.state === 'succeeded'));
  assert.deepEqual(Object.fromEntries(stats.rows.map((r) => [r.theater, r.used])), {
    zh: 86,
    en: 30,
  });
  const checked = await pool.query(
    'select theater,count(*)::int n from resource_library_videos where status_checked_at is not null group by theater',
  );
  assert.deepEqual(Object.fromEntries(checked.rows.map((r) => [r.theater, r.n])), {
    zh: 4300,
    en: 1500,
  });
});
test('three complete quiet scans demote a mature channel and a qualified upload restores daily cadence', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata,created_at,last_scan_at,backfill_pending) values('zh',$1,$2,now()-interval '30 days',now()-interval '1 day',false)",
    [channel, { _uploads: 'UU' + 'x'.repeat(22) }],
  );
  let found = false;
  const fetcher = async (url) =>
    Response.json({
      items: !found
        ? []
        : url.pathname.endsWith('videos')
          ? [videoItem(video)]
          : [{ contentDetails: { videoId: video, videoPublishedAt: publishedAt } }],
    });
  const interval = async () =>
    (
      await pool.query(
        'select extract(epoch from next_scan_at-last_scan_at)/3600 as hours,quiet_scans,last_qualified_at from resource_library_channels',
      )
    ).rows[0];
  for (const hours of [24, 24, 72]) {
    await finish(await enqueue('sync', { channelId: channel, lane: 'latest' }), fetcher);
    assert.equal(Number((await interval()).hours), hours);
  }
  found = true;
  await finish(await enqueue('sync', { channelId: channel, lane: 'latest' }), fetcher);
  const row = await interval();
  assert.equal(Number(row.hours), 24);
  assert.equal(row.quiet_scans, 0);
  assert.equal(row.last_qualified_at.toISOString(), publishedAt);
});

test('a full theater retains already paid video and author details until capacity returns', async (t) => {
  const { db, pool, tick, read } = await setup(t);
  await pool.query("update resource_library_settings set config=config||$1 where theater='zh'", [
    { autoDiscovery: true, queries: ['短剧'], maxChannels: 1 },
  ]);
  await worker.scheduleResourceJobs(db);
  const {
    rows: [{ id }],
  } = await pool.query("select id from resource_library_jobs where kind='discovery'");
  const second = 'UC' + 'z'.repeat(22);
  let searches = 0,
    details = 0,
    authors = 0;
  const fetcher = async (url) => {
    const m = url.pathname.split('/').at(-1);
    if (m === 'search') {
      searches++;
      return Response.json({ items: [video, other].map((videoId) => ({ id: { videoId } })) });
    }
    if (m === 'videos') {
      details++;
      return Response.json({
        items: [
          videoItem(video),
          { ...videoItem(other), snippet: { ...snippet, channelId: second } },
        ],
      });
    }
    assert.equal(m, 'channels');
    authors++;
    return Response.json({ items: [{ ...channelItem, id: second }, channelItem] });
  };
  for (let i = 0; i < 5 && !(await read(id)).cursor.waitingAuthors; i++)
    await tick(fetcher, 'discovery');
  const pending = await read(id);
  assert.equal(pending.counts.addedVideos, 1);
  assert.equal(pending.cursor.waitingAuthors.length, 1);
  await pool.query("update resource_library_channels set state='paused' where theater='zh'");
  await pool.query('update resource_library_jobs set next_attempt_at=now() where id=$1', [id]);
  await tick(fetcher, 'discovery');
  const resumed = await read(id);
  assert.equal(resumed.counts.addedVideos, 2);
  assert.equal(resumed.cursor.waitingAuthors, undefined);
  assert.deepEqual([searches, details, authors], [1, 1, 1]);
});

test('automation.save preserves in-flight leases, orphaned requestTickets recover with backoff, and mixed batches isolate dirty items', async (t) => {
  const { db, pool, enqueue, tick, read, finish } = await setup(t);
  const { applyCommand } = await import('../../src/modules/resources/commands.ts');
  const { claimJob } = await import('../../src/modules/resources/jobs.ts');
  await pool.query(
    'insert into resource_library_channels(theater,id,metadata) values($$zh$$,$1,$2)',
    [
      channel,
      {
        id: channel,
        title: '频道',
        description: '',
        thumbnail: null,
        url: 'https://www.youtube.com/channel/' + channel,
        subscriberCount: null,
        videoCount: null,
        fetchedAt: publishedAt,
      },
    ],
  );

  // 1. Orphaned requestTicket on a queued job cannot be claimed directly and is recovered via recoverBeforeClaim
  const {
    rows: [conn],
  } = await pool.query('select encrypted_credential from resource_library_connection');
  const generation = createHash('sha256')
    .update(conn.encrypted_credential.toString('base64'))
    .digest('hex');
  const orphanId = await enqueue('search', { query: 'orphan' });
  await pool.query('update resource_library_jobs set cursor=$1 where id=$2', [
    {
      requestTicket: {
        method: 'search',
        params: { q: 'orphan' },
        generation,
        epochs: {},
      },
    },
    orphanId,
  ]);
  assert.equal(await claimJob(db, 'search'), null);
  await tick(async () => Response.json({ items: [] }), 'search');
  const recovered = await read(orphanId);
  assert.equal(recovered.cursor.requestTicket, undefined);
  assert.equal(recovered.error_code, 'RESOURCE_UPSTREAM_UNAVAILABLE');
  assert.ok(Date.parse(recovered.next_attempt_at) > Date.now());

  // 2. automation.save preserves running job lease while stamping lane on legacy sync
  const runningSync = await enqueue('sync', { channelId: channel });
  await pool.query(
    "update resource_library_jobs set state='running', lease_owner=$1, lease_until=now()+interval '90 seconds' where id=$2",
    [randomUUID(), runningSync],
  );
  await applyCommand(
    db,
    {
      theater: 'zh',
      action: 'automation.save',
      expectedRevision: 0,
      enabled: true,
      requestId: randomUUID(),
      reason: '开启自动发布',
    },
    'staging',
    vault,
  );
  const afterAuto = await read(runningSync);
  assert.equal(afterAuto.state, 'running');
  assert.ok(afterAuto.lease_owner);
  assert.equal(afterAuto.params.lane, 'latest');

  // 3. Valid offset-timestamp video imports cleanly and multi-item batch isolates one malformed sibling
  const cleanId = 'Cl3anOffs3t';
  const offsetTs = new Date(Date.now() - 1800000).toISOString().replace('Z', '+00:00');
  await finish(
    await enqueue('import', { inputs: [{ kind: 'video', id: cleanId }] }),
    async (url) => {
      if (url.pathname.endsWith('/channels')) return Response.json({ items: [channelItem] });
      return Response.json({
        items: [
          {
            ...videoItem(cleanId),
            snippet: { ...snippet, publishedAt: offsetTs },
          },
        ],
      });
    },
  );
  assert.equal(
    (
      await pool.query('select published_at from resource_library_videos where id=$1', [cleanId])
    ).rows[0].published_at.toISOString(),
    new Date(offsetTs).toISOString(),
  );

  // Multi-item youtube.videos() batch: 1 valid + 1 malformed item in same playlist page
  const validBatchVid = 'Val1dBatch1';
  const dirtyBatchVid = 'D1rtyBatch2';
  const syncJobId = await enqueue('sync', { channelId: channel, lane: 'latest' });
  const batchFetcher = async (url) => {
    const m = url.pathname.split('/').at(-1);
    if (m === 'channels') return Response.json({ items: [channelItem] });
    if (m === 'playlistItems')
      return Response.json({
        items: [
          { contentDetails: { videoId: validBatchVid } },
          { contentDetails: { videoId: dirtyBatchVid } },
        ],
      });
    return Response.json({
      items: [
        {
          ...videoItem(validBatchVid),
          snippet: { ...snippet, publishedAt: offsetTs },
        },
        { id: dirtyBatchVid, snippet: { title: 'corrupt missing channelId and publishedAt' } },
      ],
    });
  };
  await finish(syncJobId, batchFetcher);
  assert.equal(
    (
      await pool.query('select count(*)::int n from resource_library_videos where id=$1', [
        validBatchVid,
      ])
    ).rows[0].n,
    1,
  );
});

test('cross-day statistics-refresh settles gracefully as succeeded without discarding paid samples', async (t) => {
  const { pool, enqueue, tick, read } = await setup(t);
  await pool.query('insert into resource_library_channels(theater,id) values($$zh$$,$1)', [
    channel,
  ]);
  await pool.query(
    `insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,state,metadata,view_count,duration_seconds)
     values ('zh',$1,$2,'live_action','import',now(),'published',$3,100,3600)`,
    [
      video,
      channel,
      {
        id: video,
        channelId: channel,
        channelTitle: 'c',
        url: 'https://www.youtube.com/watch?v=' + video,
        durationSeconds: 3600,
        viewCount: '100',
        publishedAt: new Date().toISOString(),
        language: null,
        fetchedAt: new Date().toISOString(),
        thumbnail: null,
        title: '短剧 1',
        description: '',
      },
    ],
  );
  const oldJob = await enqueue('refresh', {
    purpose: 'statistics-refresh',
    quotaDate: '2025-01-01',
  });
  let upstreamCalls = 0;
  await tick(async () => {
    upstreamCalls++;
    return Response.json({ items: [] });
  }, 'refresh');
  const settled = await read(oldJob);
  assert.equal(settled.state, 'succeeded');
  assert.equal(settled.error_code, 'RESOURCE_STATISTICS_DAY_CLOSED');
  assert.equal(upstreamCalls, 0);
});

test('duration gate keeps only eligible videos, reports short imports and avoids repeat detail charges', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata) values('zh',$1,$2)",
    [channel, { _uploads: channelItem.contentDetails.relatedPlaylists.uploads }],
  );
  const ids = Array.from({ length: 7 }, (_, n) => 'DURATION00' + n);
  const fixtures = [
    [undefined, null],
    ['PT39M59S', null],
    ['PT40M', null],
    ['PT40M1S', null],
    ['PT1H', null],
    ['PT0S', 'live'],
    ['PT1H', 'shorts'],
  ];
  let details = 0;
  const remote = async (input) => {
    const url = new URL(input);
    const method = url.pathname.split('/').at(-1);
    if (method === 'playlistItems') {
      assert.equal(url.searchParams.has('videoDuration'), false);
      return Response.json({ items: ids.map((videoId) => ({ contentDetails: { videoId } })) });
    }
    if (method === 'search') {
      if (url.searchParams.get('type') === 'channel') {
        assert.equal(url.searchParams.has('videoDuration'), false);
        return Response.json({ items: [] });
      }
      assert.equal(url.searchParams.get('type'), 'video');
      assert.equal(url.searchParams.get('videoDuration'), 'long');
      return Response.json({ items: ids.map((videoId) => ({ id: { videoId } })) });
    }
    assert.equal(method, 'videos');
    details++;
    return Response.json({
      items: url.searchParams
        .get('id')
        .split(',')
        .map((id) => {
          const [duration, format] = fixtures[ids.indexOf(id)];
          const result = videoItem(id);
          return {
            ...result,
            contentDetails: { duration },
            snippet: {
              ...result.snippet,
              ...(format === 'live' ? { liveBroadcastContent: 'live' } : {}),
              ...(format === 'shorts' ? { tags: ['#shorts'] } : {}),
            },
          };
        }),
    });
  };
  const imports = await finish(
    await enqueue('import', {
      inputs: [ids[2], ids[0], ids[1], ...ids.slice(3)].map((id) => ({ kind: 'video', id })),
    }),
    remote,
  );
  assert.equal(imports.error_code, 'RESOURCE_DURATION_TOO_SHORT');
  assert.equal(imports.counts.excluded, 5);
  assert.deepEqual(
    (await pool.query('select id,duration_seconds from resource_library_videos order by id')).rows,
    [
      { id: ids[3], duration_seconds: 2401 },
      { id: ids[4], duration_seconds: 3600 },
    ],
  );
  const blocked = (
    await pool.query(
      'select policy_reason,recheck_at from resource_library_removals order by policy_reason',
    )
  ).rows;
  assert.deepEqual(
    blocked.map((row) => row.policy_reason),
    ['duration_unknown', 'live', 'shorts', 'too_short', 'too_short'],
  );
  assert.equal(blocked.filter((row) => row.recheck_at === null).length, 2);
  const spent = details;
  assert.equal(spent, 7);

  const restored = await finish(
    await enqueue('import', {
      inputs: [{ kind: 'video', id: ids[2] }],
      forceRefresh: true,
      restoreThrough: '999999',
    }),
    remote,
  );
  assert.equal(restored.error_code, 'RESOURCE_DURATION_TOO_SHORT');
  assert.equal(restored.counts.excluded, 1);
  await finish(await enqueue('sync', { channelId: channel, lane: 'latest' }), remote);
  await finish(await enqueue('sync', { channelId: channel, lane: 'popular' }), remote);
  await finish(await enqueue('search', { query: 'fixture longs', forceRefresh: true }), remote);
  await finish(await enqueue('search', { query: 'fixture channels', target: 'channel' }), remote);
  assert.equal(details, spent);
});

test('expired duration exclusion updates its active receipt and can admit a finalized long video', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const id = 'DURATION100';
  await pool.query("insert into resource_library_channels(theater,id) values('zh',$1)", [channel]);
  let responseDuration;
  const remote = async () =>
    Response.json({
      items: [{ ...videoItem(id), contentDetails: { duration: responseDuration } }],
    });
  const run = async () =>
    finish(await enqueue('import', { inputs: [{ kind: 'video', id }] }), remote);
  const active = async () =>
    (
      await pool.query(
        'select seq, policy_reason, recheck_at, restored_at from resource_library_removals',
      )
    ).rows;
  const expire = () =>
    pool.query("update resource_library_removals set recheck_at=now()-interval '1 second'");
  assert.equal((await run()).error_code, 'RESOURCE_DURATION_UNKNOWN');
  const [first] = await active();
  await expire();
  assert.equal((await run()).error_code, 'RESOURCE_DURATION_UNKNOWN');
  const [second] = await active();
  assert.equal(second.seq, first.seq);
  assert.equal(second.policy_reason, 'duration_unknown');
  assert.ok(new Date(second.recheck_at) > new Date());
  assert.equal((await active()).length, 1);
  await expire();
  responseDuration = 'PT40M1S';
  assert.equal((await run()).error_code, null);
  assert.ok((await active())[0].restored_at);
  assert.equal(
    (await pool.query('select duration_seconds from resource_library_videos')).rows[0]
      .duration_seconds,
    2401,
  );
});

test('legacy candidates are rechecked offline once regardless of age without reviving hidden or moderated videos', async (t) => {
  const { db, pool } = await setup(t);
  const { reviewBacklog } = await import('../../src/modules/resources/automatic-review.ts');
  const { videoMetadata } = await import('../../src/modules/resources/provider.ts');
  const ids = Array.from({ length: 8 }, (_, i) => 'OLD' + String(i).padStart(8, '0'));
  await pool.query(
    "update resource_library_settings set config=config||'{\"enabled\":true}' where theater='en'",
  );
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata) values('en',$1,$2)",
    [channel, { title: 'Indie Films' }],
  );
  const publicationDecisions = {},
    reviewOutcomes = {};
  for (const [i, id] of ids.entries()) {
    const v = videoMetadata({
      ...videoItem(id),
      snippet: {
        ...snippet,
        channelTitle: 'Indie Films',
        title: 'She Married Her Enemy',
        description: 'An original short drama',
        defaultAudioLanguage: i === 1 ? 'es' : 'en',
      },
    });
    await pool.query(
      `insert into resource_library_videos(theater,id,channel_id,metadata,published_at,duration_seconds,state,genre,source,created_at,available)
      values ('en',$1,$2,$3,now(),3600,$4,'live_action','latest',now()-($5::int*interval '1 day'),$6)`,
      [
        id,
        channel,
        { ...v, _audioLanguage: v.audioLanguage },
        [
          'candidate',
          'candidate',
          'candidate',
          'candidate',
          'candidate',
          'unpublished',
          'rejected',
          'published',
        ][i],
        i === 2 ? 8 : 0,
        i !== 4,
      ],
    );
    if (i !== 3) {
      publicationDecisions[id] = { checkedAt: new Date().toISOString() };
      reviewOutcomes[id] = { evidence: v.eligibility };
    }
  }
  await pool.query(
    "insert into resource_library_jobs(theater,kind,state,cursor) values('en','sync','succeeded',$1)",
    [{ publicationDecisions, reviewOutcomes }],
  );
  const version = async () =>
    Number(
      (
        await pool.query(
          "select catalog_version from resource_library_cache_state where theater='en'",
        )
      ).rows[0].catalog_version,
    );
  const before = await version();
  assert.equal(await reviewBacklog(db, 'en'), 5);
  assert.equal(await reviewBacklog(db, 'en'), 0);
  assert.equal(await version(), before + 1);
  const { rows } = await pool.query(
    "select state,revision,catalog_published_at,created_at from resource_library_videos where theater='en' order by id",
  );
  assert.deepEqual(
    rows.map((r) => r.state),
    [
      'published',
      'rejected',
      'published',
      'rejected',
      'rejected',
      'unpublished',
      'rejected',
      'published',
    ],
  );
  assert.ok(rows[0].catalog_published_at);
  assert.ok(rows[2].created_at.getTime() < Date.now() - 7 * 86400000);
  assert.deepEqual(
    rows.map((r) => Number(r.revision)),
    [2, 2, 2, 2, 2, 1, 1, 1],
  );
  assert.equal(
    (await pool.query('select count(*)::int n from resource_library_quota')).rows[0].n,
    0,
  );
  await pool.query(
    "update resource_library_videos set state='candidate' where theater='en' and id=$1",
    [ids[0]],
  );
  await pool.query("update resource_library_channels set state='hidden' where theater='en'");
  assert.equal(await reviewBacklog(db, 'en'), 1);
  assert.equal(
    (
      await pool.query("select state from resource_library_videos where theater='en' and id=$1", [
        ids[0],
      ])
    ).rows[0].state,
    'rejected',
  );
});

test('English scans recover from 72/48 hour backoff to 6 hours for recent uploads and 12 for ordinary channels', async (t) => {
  const { pool, finish } = await setup(t);
  await pool.query(
    'update resource_library_settings set config=config||\'{"enabled":true,"autoDiscovery":false,"syncHours":12}\'::jsonb where theater=\'en\'',
  );
  await pool.query(
    `insert into resource_library_channels(theater,id,metadata,created_at,last_scan_at,backfill_pending,quiet_scans)
 values('en',$1,$2,now()-interval '30 days',now()-interval '1 day',false,3)`,
    [channel, { _uploads: 'UU' + 'x'.repeat(22) }],
  );
  for (const [days, hours, quiet] of [
    [null, 72, 3],
    [8, 48, 3],
    [2, 6, 3],
    [null, 12, 0],
  ]) {
    await pool.query(
      "update resource_library_channels set last_qualified_at=now()-$1::int*interval '1 day',quiet_scans=$2 where theater='en'",
      [days, quiet],
    );
    const {
      rows: [{ id }],
    } = await pool.query(
      "insert into resource_library_jobs(theater,kind,params) values('en','sync',$1) returning id",
      [{ channelId: channel, lane: 'latest' }],
    );
    await finish(id, async () => Response.json({ items: [] }));
    const row = (
      await pool.query(
        "select extract(epoch from next_scan_at-last_scan_at)/3600 as hours from resource_library_channels where theater='en'",
      )
    ).rows[0];
    assert.equal(Number(row.hours), hours);
  }
});

test('English timed discovery persists its next group, limits search pages and leaves the Chinese quota intact', async (t) => {
  const { pool, db, finish } = await setup(t);
  const { englishDiscoveryQueries } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  await pool.query('update resource_library_connection set search_budget=80');
  await pool.query(
    "update resource_library_settings set config=config||$1, discovery_state=$2 where theater='en'",
    [
      { enabled: true, autoDiscovery: true, queries: englishDiscoveryQueries },
      { continuousBudget: { day: quotaDay(), search: 20, data: 0 } },
    ],
  );
  await Promise.all([worker.scheduleResourceJobs(db), worker.scheduleResourceJobs(db)]);
  const jobs = await pool.query("select * from resource_library_jobs where kind='discovery'");
  assert.equal(jobs.rowCount, 1);
  const [job] = jobs.rows;
  assert.equal(job.theater, 'en');
  assert.deepEqual(job.params.queries, englishDiscoveryQueries.slice(0, 3));
  const searches = [],
    orders = [];
  await finish(job.id, async (url) => {
    assert.ok(url.pathname.endsWith('/search'));
    assert.equal(url.searchParams.has('pageToken'), false);
    searches.push(url.searchParams.get('type'));
    if (url.searchParams.get('type') === 'video') orders.push(url.searchParams.get('order'));
    return Response.json({ items: [], nextPageToken: 'page-two' });
  });
  assert.deepEqual(searches, ['video', 'video', 'video', 'channel']);
  assert.deepEqual(orders, ['relevance', 'date', 'relevance']);
  const {
    rows: [{ discovery_state: p }],
  } = await pool.query("select discovery_state from resource_library_settings where theater='en'");
  assert.equal(p.schedule.nextLane, 4);
  assert.equal(p.continuousBudget.search, 24);
  assert.equal(Object.keys(p.schedule.completed).length, 4);
  assert.equal(
    (await pool.query("select * from resource_library_quota where scope='zh'")).rowCount,
    0,
  );
  await worker.scheduleResourceJobs(db);
  assert.equal(
    (await pool.query("select * from resource_library_jobs where kind='discovery'")).rowCount,
    1,
  );
});

test('English rejection suppresses repeat detail calls only for the same rules and preserves first discovery', async (t) => {
  const { pool, finish } = await setup(t);
  await pool.query(
    "update resource_library_settings set config=config||'{\"enabled\":true}' where theater='en'",
  );
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata,backfill_pending) values('en',$1,$2,false)",
    [channel, { title: 'Cinema', _uploads: 'UU' + 'x'.repeat(22) }],
  );
  let calls = 0;
  async function scan() {
    const {
      rows: [{ id }],
    } = await pool.query(
      "insert into resource_library_jobs(theater,kind,params) values('en','sync',$1) returning id",
      [{ channelId: channel, lane: 'latest' }],
    );
    return finish(id, async (url) => {
      if (url.pathname.endsWith('/playlistItems'))
        return Response.json({
          items: [{ contentDetails: { videoId: video, videoPublishedAt: publishedAt } }],
        });
      calls++;
      return Response.json({
        items: [
          {
            ...videoItem(video),
            snippet: {
              ...snippet,
              channelTitle: 'Cinema',
              title: 'Ocean Stories',
              defaultAudioLanguage: 'en',
            },
          },
        ],
      });
    });
  }
  const first = await scan();
  await scan();
  assert.equal(calls, 1);
  await pool.query(
    "update resource_library_settings set rules_revision=rules_revision+1,rules=jsonb_set(rules,'{2,include}', '[[\"ocean stories\"]]') where theater='en'",
  );
  const again = await scan();
  assert.equal(calls, 2);
  assert.equal(again.cursor.publicationDecisions[video].state, 'published');
  assert.equal(again.cursor.reviewOutcomes[video].firstSeenAt, first.cursor.discoveryEvents[video]);
});

test('English built-in keywords match the 20/4/6 mix and reserve animation for animated formats', async (t) => {
  const { pool } = await setup(t);
  const {
    rows: [{ config, rules }],
  } = await pool.query("select config,rules from resource_library_settings where theater='en'");
  const { englishDiscoveryQueries } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  const { reviewVideo, englishAdmission } =
    await import('../../src/modules/resources/classification.ts');
  assert.deepEqual(config.queries, englishDiscoveryQueries);
  const found = {};
  for (const title of config.queries) {
    const v = {
      title,
      description: '',
      channelTitle: 'Studio',
      thumbnail: 'image',
      durationSeconds: 3600,
      audioLanguage: 'en',
      eligibility: { public: true },
    };
    const result = reviewVideo(v, rules, 'discovery', englishAdmission(v, 'US', false));
    assert.equal(result.state, 'published', title);
    found[result.genre] = (found[result.genre] ?? 0) + 1;
  }
  assert.deepEqual(found, { live_action: 20, ai_animation: 4, animation: 6 });
  const {
    rows: [zh],
  } = await pool.query("select rules from resource_library_settings where theater='zh'");
  for (const [title, genre, english] of [
    ['AI真人短剧 全集', 'ai_animation', false],
    ['AI漫剧 全集', 'animation', false],
    ['AI动画 短剧', 'animation', false],
    ['AI generated short drama | 3D animated drama', 'animation', true],
    ['AI generated short drama | Her Last Wish', 'ai_animation', true],
    ['English Dubbed Motion Comic', 'animation', true],
  ]) {
    const v = {
      title,
      description: '',
      channelTitle: 'Studio',
      thumbnail: 'image',
      durationSeconds: 3600,
      audioLanguage: 'en',
      eligibility: { public: true },
    };
    const result = reviewVideo(
      v,
      english ? rules : zh.rules,
      'discovery',
      english ? englishAdmission(v, 'US', false) : null,
    );
    assert.equal(result.state, 'published', title);
    assert.equal(result.genre, genre, title);
  }
});

test('statistics anomalies are confirmed before withdrawal and public hidden counts stay visible', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  const ids = [video, other, 'RK000000002', 'RK000000003'];
  await pool.query("insert into resource_library_channels(theater,id) values('zh',$1)", [channel]);
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,published_at,genre,source,metadata,duration_seconds,state) select 'zh',id,$1,now(),'live_action','latest','{}',3600,'published' from unnest($2::text[]) id",
    [channel, ids],
  );
  let calls = 0;
  const job = await finish(
    await enqueue('refresh', { purpose: 'statistics-refresh', quotaDate: quotaDay() }),
    async (url) => {
      calls++;
      if (calls === 1) {
        assert.equal(url.searchParams.get('part'), 'statistics,status');
        return Response.json({
          kind: 'youtube#videoListResponse',
          pageInfo: { totalResults: 2, resultsPerPage: 2 },
          items: [
            { id: video, statistics: { viewCount: '100' }, status: { privacyStatus: 'public' } },
            { id: other },
          ],
        });
      }
      assert.equal(
        (await pool.query('select * from resource_library_videos where not available')).rowCount,
        0,
      );
      assert.equal(url.searchParams.get('part'), 'status');
      assert.ok(!url.searchParams.get('id').includes(video));
      return Response.json({
        kind: 'youtube#videoListResponse',
        items: [
          { id: other, status: { privacyStatus: 'public' } },
          { id: ids[2], status: { privacyStatus: 'private' } },
        ],
        pageInfo: { totalResults: 2, resultsPerPage: 2 },
      });
    },
  );
  assert.equal(job.cursor.statisticsRequests, 2);
  assert.deepEqual(
    (await pool.query('select available from resource_library_videos order by id')).rows.map(
      (r) => r.available,
    ),
    [true, true, false, false],
  );
});

test('statistics anomalies at budget cap are carried to the next day and incomplete lists never retract', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  await pool.query('update resource_library_connection set data_budget=20');
  await pool.query("insert into resource_library_channels(theater,id) values('zh',$1)", [channel]);
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,published_at,genre,source,metadata,duration_seconds,state) values('zh',$1,$2,now(),'live_action','latest','{}',3600,'published')",
    [video, channel],
  );
  const requests = [];
  const run = () =>
    enqueue('refresh', { purpose: 'statistics-refresh', quotaDate: quotaDay() }).then((id) =>
      finish(id, async (url) => {
        requests.push(url.searchParams.get('part'));
        return Response.json({ items: [] });
      }),
    );
  const first = await run();
  assert.deepEqual(requests, ['statistics,status']);
  assert.equal(first.cursor.statusPending.length, 1);
  await pool.query(
    "update resource_library_jobs set params=jsonb_set(params,'{quotaDate}',to_jsonb($1::text)) where id=$2",
    [quotaDay(Date.now() - 86400000), first.id],
  );
  await pool.query(
    "update resource_library_settings set discovery_state=discovery_state-'requestBudget' where theater='zh'",
  );
  await run();
  const unresolved = (await pool.query('select status_pending from resource_library_videos'))
    .rows[0];
  assert.equal(unresolved.status_pending.missing, false);
  assert.deepEqual(requests, ['statistics,status', 'status']);
  assert.equal(
    (await pool.query('select available from resource_library_videos')).rows[0].available,
    true,
  );
});

test('statistics restore legacy pending evidence past an empty day, then clear it exactly once', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  const day = quotaDay();
  await pool.query("insert into resource_library_channels(theater,id) values('zh',$1)", [channel]);
  const {
    rows: [entry],
  } = await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,published_at,genre,source,metadata,duration_seconds,state) values('zh',$1,$2,now()-interval '35 days','live_action','latest','{}',3600,'published') returning id,revision::text,fetched_at::text as fetched,true as missing",
    [video, channel],
  );
  await pool.query(
    `insert into resource_library_jobs(theater,kind,state,params,cursor) values
    ('zh','refresh','succeeded',$1,$2),('zh','refresh','cancelled',$3,'{}')`,
    [
      { purpose: 'statistics-refresh', quotaDate: quotaDay(Date.now() - 2 * 86400000) },
      { statusPending: [entry], statisticsRequests: 1, ids: [video] },
      { purpose: 'statistics-refresh', quotaDate: quotaDay(Date.now() - 86400000) },
    ],
  );
  const params = { purpose: 'statistics-refresh', quotaDate: day };
  const calls = [];
  await finish(await enqueue('refresh', params), async (url) => {
    calls.push(url.searchParams.get('part'));
    return Response.json({ items: [] });
  });
  const {
    rows: [row],
  } = await pool.query(
    'select available,status_pending,status_checked_at from resource_library_videos',
  );
  assert.equal(row.available, true);
  assert.equal(row.status_pending.missing, true);
  assert.equal(row.status_checked_at, null);
  await pool.query(
    "update resource_library_jobs set params=jsonb_set(params,'{quotaDate}',to_jsonb($1::text)) where params->>'quotaDate'=$2",
    [quotaDay(Date.now() - 86400000), day],
  );
  await finish(await enqueue('refresh', params), async (url) => {
    calls.push(url.searchParams.get('part'));
    return Response.json({ items: [{ id: video, status: { privacyStatus: 'public' } }] });
  });
  const {
    rows: [resolved],
  } = await pool.query(
    'select available,status_pending,status_checked_at from resource_library_videos',
  );
  assert.equal(resolved.available, true);
  assert.equal(resolved.status_pending, null);
  assert.ok(resolved.status_checked_at);
  await finish(await enqueue('refresh', params), async () => {
    throw Error('already verified');
  });
  assert.deepEqual(calls, ['status', 'status']);
});

test('statistics handle explicit upload failures and discard stale responses after source edits', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  const ids = Array.from({ length: 7 }, (_, n) => 'RK00000000' + n);
  await pool.query("insert into resource_library_channels(theater,id) values('zh',$1)", [channel]);
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,published_at,genre,source,metadata,duration_seconds,state) select 'zh',id,$1,now()-interval '60 days','live_action','latest','{}',3600,'published' from unnest($2::text[]) id",
    [channel, ids],
  );
  const version = async () =>
    Number(
      (
        await pool.query(
          "select catalog_version from resource_library_cache_state where theater='zh'",
        )
      ).rows[0].catalog_version,
    );
  const prior = await version();
  const job = await finish(
    await enqueue('refresh', { purpose: 'statistics-refresh', quotaDate: quotaDay() }),
    async (url) => {
      assert.equal(url.searchParams.get('part'), 'statistics,status');
      assert.equal(url.searchParams.get('id').split(',').length, ids.length);
      await pool.query('update resource_library_videos set revision=revision+1 where id=$1', [
        ids[5],
      ]);
      await pool.query('update resource_library_videos set fetched_at=now() where id=$1', [ids[6]]);
      return Response.json({
        items: [
          ...['failed', 'rejected', 'deleted'].map((uploadStatus, n) => ({
            id: ids[n],
            status: { privacyStatus: 'public', uploadStatus },
            statistics: { viewCount: '19' },
          })),
          { id: ids[3], status: { privacyStatus: 'unlisted' } },
          { id: ids[4], status: { privacyStatus: 'public' } },
          { id: ids[5], status: { privacyStatus: 'private' } },
          { id: ids[6], status: { privacyStatus: 'public' }, statistics: { viewCount: '32' } },
        ],
      });
    },
  );
  assert.equal(job.cursor.statisticsRequests, 1);
  assert.equal(await version(), prior + 1);
  const { rows } = await pool.query(
    'select available,status_checked_at is not null as checked,view_count from resource_library_videos order by id',
  );
  assert.deepEqual(
    rows.map((r) => r.available),
    [false, false, false, false, true, true, true],
  );
  assert.deepEqual(
    rows.map((r) => r.checked),
    [true, true, true, true, true, false, false],
  );
  assert.ok(rows.every((r) => r.view_count === null));
  assert.equal((await pool.query('select 1 from resource_library_observations')).rowCount, 0);
});

test('statistics reserve the last shared call for never-checked expiring videos ahead of repeat hits', async (t) => {
  const { pool, enqueue, finish } = await setup(t);
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  const day = quotaDay();
  await pool.query('update resource_library_connection set data_budget=8000');
  await pool.query(
    `update resource_library_settings set discovery_state=jsonb_build_object('requestBudget', jsonb_build_object('day',$1::text,'statistics',case theater when 'zh' then 90 else 29 end,'rescan',0))`,
    [day],
  );
  await pool.query("insert into resource_library_channels(theater,id) values('zh',$1)", [channel]);
  await pool.query(
    `insert into resource_library_videos(theater,id,channel_id,published_at,created_at,genre,source,metadata,duration_seconds,state,status_checked_at,view_count)
    select 'zh',lpad(i::text,11,'0'),$1,now()-interval '45 days',
      now()-case when i<=50 then interval '167 hours' else interval '24 hours' end,
      'live_action','latest','{}',3600,'published',
      case when i>200 then now()-interval '24 hours' end, i
    from generate_series(1,500) i`,
    [channel],
  );
  const job = await finish(
    await enqueue('refresh', { purpose: 'statistics-refresh', quotaDate: day }),
    async (url) => {
      const ids = url.searchParams.get('id').split(',');
      assert.equal(ids.length, 50);
      assert.ok(ids.every((id) => Number(id) <= 50));
      return Response.json({
        items: ids.map((id) => ({
          id,
          status: { privacyStatus: 'public' },
          statistics: { viewCount: '59' },
        })),
      });
    },
  );
  assert.equal(job.cursor.statisticsRequests, 1);
  assert.equal(job.counts.matched, 50);
  assert.equal(
    (
      await pool.query(
        "select sum((discovery_state->'requestBudget'->>'statistics')::int)::int used from resource_library_settings",
      )
    ).rows[0].used,
    120,
  );
});

test('source holds keep original publication history, exclude weak mentions, block official channels and allow only reviewed exceptions', async (t) => {
  const { db, pool, enqueue, finish } = await setup(t);
  const { settingsFor } = await import('../../src/modules/resources/theaters.ts');
  const { applyCommand } = await import('../../src/modules/resources/commands.ts');
  const { visible } = await import('../../src/modules/resources/status.ts');
  const { channels, videos } = await import('../../src/db/schema/resources.ts');
  const { eq } = await import('drizzle-orm');
  const available = async () =>
    (
      await db
        .select({ id: videos.id })
        .from(videos)
        .innerJoin(channels, eq(channels.id, videos.channelId))
        .where(visible)
    )
      .map((x) => x.id)
      .sort();
  const normal = 'RK000000002',
    weak = 'RK000000003';
  const items = [video, other, normal, weak];
  const id = await enqueue('import', { inputs: items.map((id) => ({ kind: 'video', id })) });
  await finish(id, async (url) =>
    Response.json({
      items: url.pathname.endsWith('/channels')
        ? [channelItem]
        : url.searchParams
            .get('id')
            .split(',')
            .map((id) => {
              const v = videoItem(id);
              v.snippet.description = {
                [video]: '© DramaBox',
                [other]: 'comparison #ＤＲＡＭＡＢＯＸ',
                [normal]: 'A good short drama',
                [weak]: 'Review Reel-Short',
              }[id];
              return v;
            }),
    }),
  );
  const history = async () =>
    (
      await pool.query(
        'select id,state,catalog_published_at from resource_library_videos order by id',
      )
    ).rows;
  const original = await history();
  assert.equal(original.length, 4);
  assert.deepEqual(await available(), [normal]);
  const { readResourceAdmin } = await import('../../src/modules/resources/admin-read.ts');
  const held = async (sourceHold) =>
    (
      await readResourceAdmin(db, 'production', true, 'videos', {
        theater: 'zh',
        sourceHold,
        includePublication: '1',
      })
    ).envelope.data;
  const reviews = await held('review');
  assert.deepEqual(reviews.items.map((v) => v.id).sort(), [other, weak]);
  assert.equal(reviews.total, 2);
  assert.ok(
    reviews.items.every(
      (v) => v.publication.reasons.includes('source_restricted') && !v.publication.visible,
    ),
  );
  assert.deepEqual(
    (await held('blocked')).items.map((v) => v.id),
    [video],
  );
  const save = async (patch) => {
    const before = await settingsFor(db, 'zh');
    const input = {
      action: 'settings.save',
      theater: 'zh',
      requestId: randomUUID(),
      reason: '核对来源',
      expectedRevision: Number(before.revision),
      settings: { ...before.config, sourcePolicy: { ...before.config.sourcePolicy, ...patch } },
    };
    await applyCommand(db, input, 'production', vault);
    await applyCommand(db, input, 'production', vault);
  };
  await save({ reviewedVideos: [video, other] });
  assert.deepEqual(await available(), [other, normal]);
  await save({ blockedChannels: [channel] });
  assert.deepEqual(await available(), []);
  assert.equal((await held('blocked')).total, 4);
  assert.equal((await held('review')).total, 0);
  const sync = await enqueue('sync', { channelId: channel, lane: 'latest' });
  await worker.runResourceJob(
    db,
    vault,
    async () => assert.fail('blocked channel requested'),
    undefined,
    'sync',
  );
  assert.equal(
    (await pool.query('select error_code from resource_library_jobs where id=$1', [sync])).rows[0]
      .error_code,
    'RESOURCE_CHANNEL_PAUSED',
  );
  await save({ blockedChannels: [], brands: ['DramaBox'] });
  assert.deepEqual(await available(), [other, normal, weak]);
  assert.deepEqual(await history(), original);
});

test('restoring an unavailable video rechecks fresh source evidence before allowing the original listing', async (t) => {
  const { pool, enqueue, finish, tick, read: jobRow } = await setup(t);
  const input = { inputs: [{ kind: 'video', id: video }] };
  const feed = (description) => async (url) => {
    const item = videoItem(video);
    item.snippet.description = description;
    return Response.json({ items: url.pathname.endsWith('/channels') ? [channelItem] : [item] });
  };
  await finish(await enqueue('import', input), feed(''));
  await pool.query('update resource_library_videos set available=false');
  const read = async () =>
    (
      await pool.query(
        'select available,revision,catalog_published_at from resource_library_videos',
      )
    ).rows[0];
  const before = await read();
  const reimport = await enqueue('import', input);
  await tick(feed('© DramaBox'), 'import');
  const blocked = await jobRow(reimport);
  assert.equal(blocked.error_code, 'RESOURCE_UNAVAILABLE');
  assert.deepEqual(await read(), before);
  await finish(await enqueue('import', input), feed(''));
  assert.equal((await read()).available, true);
});

test('queued channel previews and brand searches cannot spend quota after the source is blocked', async (t) => {
  const { pool, enqueue, tick, read } = await setup(t);
  await pool.query(
    "update resource_library_settings set config=jsonb_set(config,'{sourcePolicy,blockedChannels}',$1::jsonb) where theater='zh'",
    [JSON.stringify([channel])],
  );
  let calls = 0;
  const fail = async () => {
    calls++;
    return Response.json({ items: [] });
  };
  const preview = await enqueue('import', {
    purpose: 'channel-preview',
    inputs: [{ kind: 'channel', id: channel }],
  });
  await tick(fail, 'import');
  const job = await read(preview);
  assert.equal(job.error_code, 'RESOURCE_CHANNEL_PAUSED');
  const keyword = await enqueue('search', { query: 'Drama Box full episodes' });
  await tick(fail, 'search');
  const search = await read(keyword);
  assert.equal(search.error_code, 'RESOURCE_POLICY_CHANGED');
  assert.equal(calls, 0);
});
