import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { readResourceAdmin } from '../../src/modules/resources/admin-read.ts';
import { readCatalog } from '../../src/modules/resources/catalog.ts';
import { applyCommand } from '../../src/modules/resources/commands.ts';
import { resourceSchemas as schemas } from '../../packages/business-contracts/src/resource-library-v1.ts';

const profile = 'staging',
  vault = Buffer.alloc(32, 1);
const fixture = JSON.parse(
  await readFile('contracts/fixtures/resource-library-cache-v1.json', 'utf8'),
).page.data.items[0];
const video = schemas.Video.strip().parse({ ...fixture, durationSeconds: 3600 }),
  channelId = video.channelId;
const channel = {
  id: channelId,
  title: '合成频道',
  description: '',
  thumbnail: null,
  url: 'https://www.youtube.com/channel/' + channelId,
  subscriberCount: null,
  videoCount: null,
  fetchedAt: video.fetchedAt,
};

async function sourceEvidence(pool, theater) {
  await pool.query(
    `insert into resource_library_discoveries(theater,video_id,first_seen_at,review_summary)
     values ($1,$2,now(),'{"evidence":{"public":true,"shorts":false,"live":false}}')`,
    [theater, video.id],
  );
}

async function setup(t) {
  const { db, pool } = await testDatabase(t);
  assert.match((await pool.query('show server_version')).rows[0].server_version, /^17\./);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  await pool.query(
    'insert into resource_library_channels(theater,id,metadata) values($$zh$$,$1,$2)',
    [channelId, channel],
  );
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,metadata,view_count,duration_seconds) values($$zh$$,$1,$2,'live_action','import',now(),$3,9007199254740993,3600)",
    [video.id, channelId, video],
  );
  await sourceEvidence(pool, 'zh');
  const command = (action, fields = {}) =>
    applyCommand(
      db,
      {
        action,
        theater: ['test', 'connection.save', 'credential.save', 'credential.delete'].includes(
          action,
        )
          ? 'global'
          : 'zh',
        requestId: randomUUID(),
        reason: '测试操作',
        ...fields,
      },
      profile,
      vault,
    );
  const enable = async () => {
    await command('credential.save', { apiKey: 'A'.repeat(30) });
    const {
      rows: [row],
    } = await pool.query(
      'select config,revision from resource_library_settings where theater=$$zh$$',
    );
    await command('settings.save', {
      expectedRevision: Number(row.revision),
      settings: { ...row.config, enabled: true, queries: ['query'] },
    });
  };
  return { db, pool, command, enable };
}

test('command gates, normalized queue inputs, retry checkpoints, replay and revision fences', async (t) => {
  const { command, enable, pool } = await setup(t);
  await assert.rejects(command('search', { query: 'find' }), /RESOURCE_DISABLED/);
  await enable();
  const requests = [
    [
      'search',
      { query: 'find', target: 'channel' },
      'search',
      { query: 'find', target: 'channel' },
    ],
    [
      'import',
      { links: ['https://www.youtube.com/shorts/' + video.id, '@sample'], forceRefresh: true },
      'import',
      {
        inputs: [
          { kind: 'video', id: video.id, format: 'shorts' },
          { kind: 'handle', id: '@sample' },
        ],
        forceRefresh: true,
      },
    ],
    [
      'channel.preview',
      { channelId },
      'import',
      { purpose: 'channel-preview', inputs: [{ kind: 'channel', id: channelId }] },
    ],
    [
      'channel.collect',
      { channelId },
      'import',
      { purpose: 'channel-collect', inputs: [{ kind: 'channel', id: channelId }] },
    ],
    ['sync', { channelId }, 'sync', { channelId }],
    ['test', { videoId: video.id }, 'test', { videoId: video.id }],
    ['discovery.run', { continuous: true }, 'discovery', { queries: ['query'], continuous: true }],
  ];
  for (const [action, fields, kind, params] of requests) {
    const requestId = randomUUID();
    const first = schemas.Result.parse(await command(action, { ...fields, requestId }));
    const replay = await command(action, { ...fields, requestId });
    assert.deepEqual(first, replay);
    const {
      rows: [job],
    } = await pool.query('select kind,params,counts from resource_library_jobs where id=$1', [
      first.data.resourceId,
    ]);
    assert.equal(job.kind, kind);
    for (const [key, v] of Object.entries({ ...params, policyVersion: 3 }))
      assert.deepEqual(job.params[key], v);
    assert.equal(job.counts.version, 2);
  }
  await assert.rejects(
    command('import', { links: ['https://example.com/watch?v=' + video.id] }),
    /RESOURCE_LINK_INVALID/,
  );
  await assert.rejects(
    command('channel.explore', { channelId, queries: ['a'] }),
    /RESOURCE_AUTOMATION_DISABLED/,
  );
  schemas.Result.parse(await command('automation.save', { enabled: true, expectedRevision: 0 }));
  await assert.rejects(
    command('automation.save', { enabled: false, expectedRevision: 0 }),
    /REVISION_CONFLICT/,
  );
  const exp = await command('channel.explore', { channelId, queries: ['a'] });
  await command('job.cancel', { jobId: exp.data.resourceId });
  await pool.query('update resource_library_jobs set cursor=\'{"page":2}\' where id=$1', [
    exp.data.resourceId,
  ]);
  await command('job.retry', { jobId: exp.data.resourceId });
  const {
    rows: [job],
  } = await pool.query('select params,cursor,state from resource_library_jobs where id=$1', [
    exp.data.resourceId,
  ]);
  assert.equal(job.params.seedChannelId, channelId);
  assert.equal(job.state, 'queued');
  assert.deepEqual(job.cursor, { page: 2 });
  await command('channel.update', { channelId, state: 'paused', expectedRevision: 1 });
  await assert.rejects(command('sync', { channelId }), /RESOURCE_CHANNEL_PAUSED/);
  await assert.rejects(
    command('failure.probe', { failureId: 'a'.repeat(64) }),
    /RESOURCE_FAILURE_NOT_FOUND/,
  );
  await assert.rejects(
    command('channel.delete', { channelId, expectedRevision: 2 }),
    /RESOURCE_CHANNEL_NOT_EMPTY/,
  );
  await command('video.edit', {
    videoId: video.id,
    expectedRevision: 1,
    genre: 'ai_animation',
    curatedTitle: '新名',
  });
  await command('review', {
    items: [{ videoId: video.id, expectedRevision: 2 }],
    decision: 'publish',
  });
  await assert.rejects(
    command('video.delete', { videoId: video.id, expectedRevision: 1 }),
    /REVISION_CONFLICT/,
  );
  await command('video.delete', { videoId: video.id, expectedRevision: 3 });
  await command('channel.delete', { channelId, expectedRevision: 2 });
  assert.equal((await pool.query('select id from resource_library_channels')).rowCount, 0);
});

test('admin snapshots negotiate projections, publication, job progress and ranking statistics', async (t) => {
  const { db, pool, command, enable } = await setup(t);
  const read = async (op, query, schema) => {
    const { headers, envelope } = await readResourceAdmin(
      db,
      profile,
      true,
      op,
      query instanceof URLSearchParams
        ? new URLSearchParams([...query, ['theater', 'zh']])
        : { ...query, theater: 'zh' },
    );
    assert.match(
      headers['X-Resource-Library-Versions'],
      /^catalog=\d+;settings=\d+;rules=\d+;jobs=\d+$/,
    );
    return schema.parse(envelope).data;
  };
  assert.equal(
    (await read('status', {}, schemas.LegacyStatus)).settings.discoverySearchReserve,
    undefined,
  );
  await enable();
  assert.equal(
    (await read('status', { includeContext: '1', includeAutomation: '2' }, schemas.Status))
      .automation.publication.manualImports,
    true,
  );
  assert.equal((await read('automation', {}, schemas.Automation)).activeChannels, 1);
  const c = await read(
    'channels',
    { includeAutomation: '2', includeFailureState: '1' },
    schemas.Channels,
  );
  assert.equal(c.items[0].collectedCount, 1);
  assert.deepEqual(c.items[0].failureStates, []);
  assert.equal(c.items[0].explorationBasis, 'library_genre');
  assert.deepEqual(
    (await read('candidates', { includePublication: '1' }, schemas.Videos)).items[0].publication
      .reasons,
    ['not_published'],
  );
  const { data } = await command('import', { links: [video.id] });
  const job = (
    await read(
      'jobs',
      { includeContext: '1', includeProgress: '1', includeSources: '1', groupBy: 'source' },
      schemas.Jobs,
    )
  ).items[0];
  assert.equal(job.id, data.resourceId);
  assert.equal(job.group.sourceType, 'video');
  assert.equal(job.sourceSummary.items[0].id, video.id);
  assert.equal(job.progress.totalInputs, 1);
  assert.equal((await read('videos', { videoId: video.id }, schemas.Videos)).items[0].id, video.id);
  assert.equal((await read('rankings', {}, schemas.Rankings)).total, 0);
  await command('review', {
    decision: 'publish',
    items: [{ videoId: video.id, expectedRevision: 1 }],
  });
  const rankings = await read('rankings', { board: 'views', includeDaily: '1' }, schemas.Rankings);
  assert.equal(rankings.items[0].rank, 1);
  assert.equal(rankings.daily.ingested, 1);
  assert.equal(rankings.statistics.requestsUsed, 0);
  await pool.query("update resource_library_channels set state='hidden'");
  assert.equal((await read('rankings', {}, schemas.Rankings)).total, 0);
});

test('catalog checks retain off-page visibility, report revoked ids and bind current membership', async (t) => {
  const { db, pool, command, enable } = await setup(t);
  await enable();
  await command('review', {
    decision: 'publish',
    items: [{ videoId: video.id, expectedRevision: 1 }],
  });
  const token = randomBytes(32).toString('base64url'),
    device = 'ab'.repeat(32);
  const {
    rows: [card],
  } = await pool.query(
    "insert into cards(digest,days,device,activated) values('fixture',1,$1,now()) returning id",
    [device],
  );
  const {
    rows: [member],
  } = await pool.query(
    "insert into members(email,card_id,review_state) values('test@example.test',$1,'approved') returning id",
    [card.id],
  );
  await pool.query(
    "insert into account_sessions(digest,member_id,device_public_key,expires) values($1,$2,$3,now()+interval '1 hour')",
    [createHash('sha256').update(token).digest('hex'), member.id, device],
  );
  const read = (kind, opts = {}) =>
    readCatalog(db, profile, 'Bearer ' + token, { theater: 'zh', kind, ...opts });
  for (const [kind, checkKind, opts, pageSchema, checkSchema] of [
    ['cachePage', 'cacheCheck', { page: '2' }, schemas.PublicCachePage, schemas.PublicCacheCheck],
    [
      'discoveryPage',
      'discoveryCheck',
      { board: 'latest', page: '2' },
      schemas.PublicDiscoveryPage,
      schemas.PublicDiscoveryCheck,
    ],
  ]) {
    const page = pageSchema.parse(await read(kind, opts));
    const args = {
      ...opts,
      namespace: page.namespace,
      pageVersion: page.pageVersion,
      observedIds: video.id,
    };
    const check = checkSchema.parse(await read(checkKind, args));
    assert.equal(check.changed, false);
    assert.equal(check.visibleItems[0].id, video.id);
    await pool.query("update resource_library_channels set state='hidden'");
    assert.deepEqual((await read(checkKind, args)).unavailableIds, [video.id]);
    await pool.query("update resource_library_channels set state='active'");
  }
  await pool.query(
    "update resource_library_settings set config=jsonb_set(config,'{enabled}','true') where theater='en'",
  );
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata) select 'en',id,metadata||'{\"title\":\"Indie Films\"}' from resource_library_channels where theater='zh'",
  );
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,metadata,duration_seconds) select 'en',id,channel_id,'ai_animation',source,published_at,metadata,duration_seconds from resource_library_videos where theater='zh'",
  );
  await sourceEvidence(pool, 'en');
  const en = (action, fields) => command(action, { ...fields, theater: 'en' });
  await en('review', { decision: 'reject', items: [{ videoId: video.id, expectedRevision: 1 }] });
  assert.equal((await read('summary', { theater: 'en' })).data.counts.total, '0');
  assert.equal((await read('summary')).data.counts.liveAction, '1');
  const zhPage = await read('cachePage');
  const enCheck = await read('cacheCheck', {
    theater: 'en',
    observedIds: video.id,
    namespace: zhPage.namespace,
    pageVersion: zhPage.pageVersion,
  });
  assert.equal(enCheck.changed, true);
  assert.deepEqual(enCheck.unavailableIds, [video.id]);
  await en('review', { decision: 'publish', items: [{ videoId: video.id, expectedRevision: 2 }] });
  await pool.query(
    "insert into resource_library_observations(theater,video_id,observed_at,view_count) values ('zh',$1,now()-interval '1 hour',2),('zh',$1,now(),4),('en',$1,now()-interval '1 hour',10),('en',$1,now(),31)",
    [video.id],
  );
  assert.equal(
    (await read('discoveryPage', { board: 'growth7d' })).discovery.metrics[0].growth,
    '2',
  );
  assert.equal(
    (await read('discoveryPage', { board: 'growth7d', theater: 'en' })).discovery.metrics[0].growth,
    '21',
  );
  await en('video.delete', { videoId: video.id, expectedRevision: 3 });
  const zhImport = await command('import', { links: [video.id] });
  const enImport = await en('import', { links: [video.id] });
  assert.notEqual(zhImport.data.resourceId, enImport.data.resourceId);
  const { rows: jobs } = await pool.query(
    'select theater,params from resource_library_jobs where id=any($1::uuid[])',
    [[zhImport.data.resourceId, enImport.data.resourceId]],
  );
  assert.ok(jobs.find((j) => j.theater === 'en').params.restoreThrough);
  assert.equal(jobs.find((j) => j.theater === 'zh').params.restoreThrough, undefined);
  const { runResourceJob } = await import('../../src/modules/resources/collector.ts');
  for (let step = 0; step < 10; step++) {
    const {
      rows: [job],
    } = await pool.query('select state from resource_library_jobs where id=$1', [
      enImport.data.resourceId,
    ]);
    if (job.state === 'succeeded') break;
    await runResourceJob(
      db,
      vault,
      async () =>
        Response.json({
          items: [
            {
              id: video.id,
              snippet: {
                title: 'Vertical Drama Full Movie',
                channelId,
                channelTitle: 'Indie Films',
                description: '',
                publishedAt: new Date().toISOString(),
                thumbnails: { high: { url: 'https://i.ytimg.com/poster.jpg' } },
              },
              contentDetails: { duration: 'PT1H' },
              statistics: { viewCount: '11' },
              status: { privacyStatus: 'public' },
            },
          ],
        }),
      undefined,
      'import',
    );
  }
  const restored = (
    await pool.query(
      'select theater,state from resource_library_videos where id=$1 order by theater::text',
      [video.id],
    )
  ).rows;
  assert.deepEqual(restored, [
    { theater: 'en', state: 'published' },
    { theater: 'zh', state: 'published' },
  ]);
  assert.equal((await read('summary', { theater: 'en' })).data.counts.liveAction, '1');
  assert.equal((await read('summary')).data.counts.liveAction, '1');
  assert.deepEqual(
    (
      await read('cacheCheck', {
        observedIds: video.id,
        namespace: zhPage.namespace,
        pageVersion: zhPage.pageVersion,
      })
    ).unavailableIds,
    [],
  );
  assert.deepEqual((await read('discoveryCapabilities')).data.boards, [
    'latest',
    'views',
    'growth7d',
  ]);
  await pool.query('update cards set enabled=false');
  await assert.rejects(read('cachePage'), { status: 403 });
});

test('manual deletion fences active imports until an explicit import of a later generation', async (t) => {
  const { pool, command, enable } = await setup(t);
  await enable();
  const first = await command('import', { links: [video.id] });
  await command('video.delete', { videoId: video.id, expectedRevision: 1 });
  const second = await command('import', { links: [video.id] });
  assert.notEqual(first.data.resourceId, second.data.resourceId);
  const {
    rows: [receipt],
  } = await pool.query("select * from resource_library_removals where kind='video'");
  const {
    rows: [job],
  } = await pool.query('select params from resource_library_jobs where id=$1', [
    second.data.resourceId,
  ]);
  assert.equal(String(job.params.restoreThrough), receipt.seq);
  assert.equal(receipt.prior_state, 'candidate');
  assert.equal(receipt.prior_revision, '1');
});

test('automation and probe use worker policy, enforce budgets and preserve the active probe id', async (t) => {
  const { db, pool, command, enable } = await setup(t);
  await enable();
  await command('automation.save', { expectedRevision: 0, enabled: true });
  const {
    rows: [s],
  } = await pool.query(
    'select s.discovery_state,s.config,c.encrypted_credential from resource_library_settings s cross join resource_library_connection c where theater=$$zh$$',
  );
  assert.equal(s.discovery_state.automation?.enabled, true);
  const owner = await command('sync', { channelId });
  const id = 'd'.repeat(64),
    now = Date.now();
  const fault = {
    id,
    scope: 'playlist',
    target: 'UU' + channelId.slice(2),
    method: 'playlistItems',
    params: { playlistId: 'UU' + channelId.slice(2) },
    category: 'source',
    reason: 'playlistNotFound',
    count: 2,
    phase: 'open',
    channelId,
    credential: createHash('sha256')
      .update(s.encrypted_credential.toString('base64'))
      .digest('hex'),
    budgetContext: { kind: 'sync', channelId },
    lastFailureAt: now,
    nextProbeAt: now + 3600000,
    ownerJobId: owner.data.resourceId,
    probeJobId: null,
    retryAfterAt: 0,
  };
  await pool.query(
    "update resource_library_settings set discovery_state=jsonb_set(discovery_state,'{failureCircuits}',$1)",
    [JSON.stringify({ [id]: fault })],
  );
  await pool.query(
    "insert into resource_library_quota(scope,day,bucket,used) values($$zh$$,(now() at time zone 'America/Los_Angeles')::date,'data',$1)",
    [s.config.dataBudget - 1],
  );
  await assert.rejects(command('failure.probe', { failureId: id }), /RESOURCE_PROBE_COOLDOWN/);
  const faults = async () =>
    (
      await readResourceAdmin(db, profile, true, 'channels', {
        theater: 'zh',
        includeFailureState: '1',
      })
    ).envelope.data.items[0].failureStates;
  assert.equal((await faults())[0].canProbe, false);
  await pool.query('update resource_library_quota set used=0');
  assert.equal((await faults())[0].canProbe, true);
  const probe = await command('failure.probe', { failureId: id });
  assert.equal(
    (await command('failure.probe', { failureId: id })).data.resourceId,
    probe.data.resourceId,
  );
  const {
    rows: [j],
  } = await pool.query('select kind,params from resource_library_jobs where id=$1', [
    probe.data.resourceId,
  ]);
  assert.equal(j.kind, 'refresh');
  assert.equal(j.params.failureId, id);
  assert.equal((await faults())[0].canProbe, false);
  await assert.rejects(command('sync', { channelId }), /RESOURCE_CIRCUIT_OPEN/);
});

test('shared endpoint probes move off a disabled theater and settle once against the executing theater budget', async (t) => {
  const { db, pool, command, enable } = await setup(t);
  const { runResourceJob, scheduleResourceJobs } =
    await import('../../src/modules/resources/collector.ts');
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  await enable();
  await pool.query(
    'update resource_library_settings set config=config || \'{"enabled":true,"autoDiscovery":false}\'',
  );
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata,next_scan_at) values('en',$1,$2,now()+interval '1 day')",
    [channelId, channel],
  );
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,metadata,view_count,duration_seconds) values('en',$1,$2,'live_action','import',now(),$3,100,3600)",
    [video.id, channelId, video],
  );
  await sourceEvidence(pool, 'en');
  const {
    rows: [{ id: owner }],
  } = await pool.query(
    "insert into resource_library_jobs(theater,kind,params,cursor) values('zh','refresh',$1,$2) returning id",
    [
      { purpose: 'statistics-refresh', quotaDate: quotaDay() },
      { ids: [video.id], nextIndex: 0 },
    ],
  );
  await runResourceJob(
    db,
    vault,
    () => Response.json({ error: {} }, { status: 503 }),
    undefined,
    'refresh',
  );
  const {
    rows: [{ circuits }],
  } = await pool.query(
    "select discovery_state->'failureCircuits' as circuits from resource_library_connection",
  );
  const [fault] = Object.values(circuits);
  assert.equal(fault.ownerJobId, owner);
  const status = async (theater) =>
    (
      await readResourceAdmin(db, profile, true, 'status', {
        theater,
        includeContext: '1',
        includeFailureState: '1',
      })
    ).envelope.data.failureStates[0];
  assert.equal((await status('en')).method, 'videos');
  assert.equal((await status('en')).canProbe, true);
  const zh = await command('failure.probe', { theater: 'zh', failureId: fault.id });
  assert.equal(
    (await command('failure.probe', { theater: 'en', failureId: fault.id })).data.resourceId,
    zh.data.resourceId,
  );
  await pool.query(
    "update resource_library_settings set config=jsonb_set(config,'{enabled}','false') where theater='zh'",
  );
  await pool.query(
    "insert into resource_library_jobs(theater,kind,state,params,cursor,error_code,next_attempt_at) values ('zh','discovery','queued','{}',$1,'RESOURCE_CIRCUIT_OPEN',now()+interval '1 day'),('en','discovery','queued','{}',$2,'RESOURCE_CIRCUIT_OPEN',now()+interval '1 day')",
    [{ blockedBy: fault.id }, { blockedBy: fault.id, explorationUsage: { search: 2, data: 3 } }],
  );
  const [en, same] = await Promise.all([
    command('failure.probe', { theater: 'en', failureId: fault.id }),
    command('failure.probe', { theater: 'en', failureId: fault.id }),
    scheduleResourceJobs(db),
  ]);
  assert.equal(same.data.resourceId, en.data.resourceId);
  assert.notEqual(en.data.resourceId, zh.data.resourceId);
  const versions = () =>
    pool
      .query(
        'select theater,jobs_version::int,settings_version::int from resource_library_cache_state order by theater',
      )
      .then((x) => x.rows);
  const before = await versions();
  let called = 0;
  let begin, release;
  const started = new Promise((resolve) => {
    begin = resolve;
  });
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const pending = runResourceJob(
    db,
    vault,
    async (url) => {
      called++;
      begin();
      await held;
      assert.equal(url.pathname.split('/').at(-1), 'videos');
      return Response.json({ items: [] });
    },
    undefined,
    'refresh',
  );
  try {
    await Promise.race([started, pending.then(() => assert.fail('probe did not send'))]);
    assert.equal((await status('en')).phase, 'half_open');
    assert.equal(
      (await command('failure.probe', { theater: 'en', failureId: fault.id })).data.resourceId,
      en.data.resourceId,
    );
  } finally {
    release();
    await pending;
  }
  assert.equal(called, 1);
  assert.equal(await status('zh'), undefined);
  assert.equal(await status('en'), undefined);
  const { rows: quota } = await pool.query(
    "select scope,used::int,interactive::int from resource_library_quota where bucket='data' order by scope",
  );
  assert.deepEqual(
    new Map(quota.map((r) => [r.scope, [r.used, r.interactive]])),
    new Map([
      ['zh', [1, 0]],
      ['en', [1, 0]],
    ]),
  );
  const {
    rows: [original],
  } = await pool.query('select cursor from resource_library_jobs where id=$1', [owner]);
  assert.equal(original.cursor.statisticsRequests, 1);
  const { rows: resumed } = await pool.query(
    "select theater,cursor,error_code,next_attempt_at<=now() as due from resource_library_jobs where kind='discovery' order by theater",
  );
  assert.equal(resumed.length, 2);
  assert.ok(resumed.every((r) => r.due && r.error_code === null));
  assert.deepEqual(resumed.find((r) => r.theater === 'en').cursor.explorationUsage, {
    search: 2,
    data: 3,
  });
  for (const [index, row] of (await versions()).entries()) {
    assert.ok(row.jobs_version > before[index].jobs_version);
    assert.ok(row.settings_version > before[index].settings_version);
  }
});

test('older settings forms preserve the discovery reserve and increased budgets release deferred jobs', async (t) => {
  const { pool, command, enable } = await setup(t);
  await enable();
  const {
    rows: [s],
  } = await pool.query(
    'select revision,config from resource_library_settings where theater=$$zh$$',
  );
  const { discoverySearchReserve: reserve, ...old } = s.config;
  assert.ok(reserve > 0);
  const {
    rows: [job],
  } = await pool.query(
    "insert into resource_library_jobs(theater,kind,state,error_code,next_attempt_at) values($$zh$$,'sync','waiting_quota','RESOURCE_MODULE_BUDGET',now()+interval '3 hours') returning id",
  );
  await pool.query('update resource_library_jobs set cursor=$1 where id=$2', [
    { waitingBudget: { bucket: 'data', short: false } },
    job.id,
  ]);
  await command('settings.save', {
    expectedRevision: Number(s.revision),
    settings: { ...old, dataBudget: old.dataBudget + 1 },
  });
  const {
    rows: [conn],
  } = await pool.query('select revision from resource_library_connection');
  await command('connection.save', {
    expectedRevision: Number(conn.revision),
    dataBudget: old.dataBudget + 1,
    searchBudget: old.searchBudget,
    projectDataLimit: old.projectDataLimit,
    projectSearchLimit: old.projectSearchLimit,
  });
  const {
    rows: [after],
  } = await pool.query('select config from resource_library_settings where theater=$$zh$$');
  assert.equal(after.config.discoverySearchReserve, reserve);
  const {
    rows: [queued],
  } = await pool.query(
    'select state,error_code,next_attempt_at <= now() as due from resource_library_jobs where id=$1',
    [job.id],
  );
  assert.deepEqual(queued, { state: 'queued', error_code: null, due: true });
  const [{ rules_revision: previousRules, rules: existingRules }] = (
    await pool.query(
      "select rules_revision,rules from resource_library_settings where theater='zh'",
    )
  ).rows;
  const expectedRevision = Number(previousRules);
  const [rule] = existingRules;
  await assert.rejects(
    command('rules.save', {
      expectedRevision,
      rules: [{ ...rule, minDuration: null, maxDuration: 2400 }],
    }),
    /RESOURCE_RULE_DURATION_RANGE/,
  );
  const rules = await command('rules.save', {
    expectedRevision,
    rules: [{ ...rule, minDuration: 3600, maxDuration: null }],
  });
  assert.equal(rules.data.revision, expectedRevision + 1);
  await assert.rejects(command('rules.save', { expectedRevision, rules: [] }), /REVISION_CONFLICT/);
});

test('replacing rejected credentials keeps the circuit open until a real validation', async (t) => {
  const { pool, command, enable } = await setup(t);
  await enable();
  const {
    rows: [s],
  } = await pool.query('select encrypted_credential from resource_library_connection');
  const id = 'e'.repeat(64),
    credential = createHash('sha256')
      .update(s.encrypted_credential.toString('base64'))
      .digest('hex');
  const f = {
    id,
    scope: 'credential',
    phase: 'open',
    category: 'credential',
    reason: 'keyInvalid',
    credential,
    method: 'videos',
    target: 'youtube',
    count: 3,
    lastFailureAt: Date.now(),
    nextProbeAt: null,
    budgetContext: {},
    params: {},
    ownerJobId: randomUUID(),
    probeJobId: null,
    retryAfterAt: 0,
  };
  await pool.query(
    "update resource_library_connection set discovery_state=jsonb_set(discovery_state,'{failureCircuits}',$1)",
    [JSON.stringify({ [id]: f })],
  );
  await command('credential.save', { apiKey: 'B'.repeat(24) });
  await assert.rejects(command('search', { query: 'find' }), /RESOURCE_CIRCUIT_OPEN/);
  const probe = await command('test', { videoId: video.id });
  assert.equal(typeof probe.data.resourceId, 'string');
});

test('imports reuse successful known videos ahead of older exclusions and resolved channel aliases', async (t) => {
  const { pool, command, enable } = await setup(t);
  await enable();
  const known = await command('import', { links: [video.id] });
  await pool.query(
    "update resource_library_jobs set state='succeeded', created_at=now()-interval '180 days', updated_at=now()-interval '180 days', counts=counts||'{\"excluded\":0}' where id=$1",
    [known.data.resourceId],
  );
  assert.equal(
    (await command('import', { links: [video.id] })).data.resourceId,
    known.data.resourceId,
  );
  const fresh = await command('import', { links: [video.id], forceRefresh: true });
  assert.notEqual(fresh.data.resourceId, known.data.resourceId);
  await pool.query(
    "update resource_library_jobs set state='succeeded', counts=counts||'{\"excluded\":1}' where id=$1",
    [fresh.data.resourceId],
  );
  assert.equal(
    (await command('import', { links: [video.id] })).data.resourceId,
    known.data.resourceId,
  );
  const handle = await command('import', { links: ['@alias'] });
  await pool.query('update resource_library_jobs set cursor=$1 where id=$2', [
    JSON.stringify({ sources: { 0: { kind: 'channel', id: channelId } } }),
    handle.data.resourceId,
  ]);
  assert.equal(
    (await command('import', { links: ['@ALIAS'] })).data.resourceId,
    handle.data.resourceId,
  );
  assert.equal(
    (await command('import', { links: [channelId] })).data.resourceId,
    handle.data.resourceId,
  );
});

test('known imports reuse reordered video sets with old moderation decisions across result contexts', async (t) => {
  const { pool, command, enable } = await setup(t);
  await enable();
  const decided = 'decided1234';
  const hash = createHash('sha256')
    .update('resource-library:youtube:' + decided)
    .digest('hex');
  await pool.query(
    `insert into resource_library_decisions(theater,resource_hash,state) values('zh',$1,'rejected')`,
    [hash],
  );
  const original = await command('import', { links: [decided, video.id] });
  await pool.query(
    `update resource_library_jobs set state='succeeded',params=params-'resultContext',
    created_at=now()-interval '1 year',updated_at=now()-interval '1 year' where id=$1`,
    [original.data.resourceId],
  );
  const reordered = await command('import', { links: [video.id, decided] });
  assert.equal(reordered.data.resourceId, original.data.resourceId);
  const subset = await command('import', { links: [decided] });
  assert.notEqual(subset.data.resourceId, original.data.resourceId);
});

test('old handle verifications resolve both directions without reusing expired results', async (t) => {
  const { pool, command, enable } = await setup(t);
  await enable();
  const enqueue = async (link) =>
    (await command('import', { links: [link], forceRefresh: true })).data.resourceId;
  const original = (await command('import', { links: [video.id, '@alias'] })).data.resourceId;
  await pool.query(
    `update resource_library_jobs set state='succeeded',
    created_at=now()-interval '200 days',updated_at=now()-interval '200 days',cursor=$1 where id=$2`,
    [{ verifications: { 1: { id: channelId } } }, original],
  );
  const active = await enqueue(channelId);
  assert.notEqual(active, original);
  await pool.query(
    `update resource_library_jobs set state='waiting_quota',
    created_at=now()-interval '150 days',updated_at=now()-interval '150 days' where id=$1`,
    [active],
  );
  assert.equal(await enqueue('@ALIAS'), active);
  await command('job.cancel', { jobId: active });
  const unresolved = await enqueue('@Alias');
  assert.notEqual(unresolved, active);
  assert.equal(await enqueue(channelId), unresolved);
});

test('channel searches and excluded imports expire from last update, independently of job age', async (t) => {
  const { pool, command, enable } = await setup(t);
  await enable();
  for (const [query, results, ttl] of [
    ['empty', [], 60],
    ['found', [{ id: channelId }], 900],
  ]) {
    const search = async () =>
      (await command('search', { query, target: 'channel' })).data.resourceId;
    const id = await search();
    await pool.query(
      `update resource_library_jobs set state='succeeded',cursor=$1,
      created_at=now()-interval '180 days',updated_at=now()-$2*interval '1 second' where id=$3`,
      [{ channelResults: results }, ttl - 15, id],
    );
    assert.equal(await search(), id);
    await pool.query(
      `update resource_library_jobs set updated_at=now()-$1*interval '1 second' where id=$2`,
      [ttl + 1, id],
    );
    assert.notEqual(await search(), id);
  }
  const enqueue = async () => (await command('import', { links: ['unknown1234'] })).data.resourceId;
  const id = await enqueue();
  await pool.query(
    `update resource_library_jobs set state='succeeded',counts='{"excluded":1}',
    created_at=now()-interval '180 days',updated_at=now()-interval '14 minutes' where id=$1`,
    [id],
  );
  assert.equal(await enqueue(), id);
  await pool.query(
    `update resource_library_jobs set updated_at=now()-interval '16 minutes' where id=$1`,
    [id],
  );
  assert.notEqual(await enqueue(), id);
});

test('daily automation counts use latest evidence and negotiate versioned decisions', async (t) => {
  const { db, pool, command, enable } = await setup(t);
  await enable();
  const {
    data: { resourceId },
  } = await command('sync', { channelId });
  const checkedAt = new Date().toISOString(),
    now = Date.parse(checkedAt);
  const decision = {
    state: 'candidate',
    reasons: ['format_review'],
    rulesRevision: 0,
    policyRevision: 1,
    source: 'latest',
    checkedAt,
    taskId: resourceId,
  };
  await pool.query('update resource_library_jobs set cursor=$1 where id=$2', [
    JSON.stringify({
      discoveryEvents: { [video.id]: now },
      publicationDecisions: { [video.id]: decision },
      reviewOutcomes: {
        [video.id]: { state: 'rejected', firstSeenAt: now, evidence: { keep: 'private' } },
      },
    }),
    resourceId,
  ]);
  const read = async (op, query) =>
    (
      await readResourceAdmin(
        db,
        profile,
        true,
        op,
        query instanceof URLSearchParams
          ? new URLSearchParams([...query, ['theater', 'zh']])
          : { ...query, theater: 'zh' },
      )
    ).envelope.data;
  await (
    await import('../../src/modules/resources/review-history.ts')
  ).indexReviewHistory(db, 'zh');
  assert.equal((await read('rankings', { includeDaily: '1' })).daily.excluded, 1);
  assert.equal((await read('rankings', { includeDaily: '1' })).daily.discovered, 1);
  const v = await read('videos', { includeAutomation: '2' });
  assert.equal(v.items[0].automation.state, 'rejected');
  assert.equal(v.items[0].automation.evidence, undefined);
  assert.equal(
    (await read('videos', { includeAutomation: '1' })).items[0].automation.state,
    'candidate',
  );
  assert.equal(
    (await read('channels', { includeProgress: '1', includeAutomation: '2' })).items[0].collection
      .jobId,
    resourceId,
  );
  await assert.rejects(
    read('status', new URLSearchParams('includeContext=1&includeContext=1')),
    /RESOURCE_INPUT_INVALID/,
  );
});

test('transient search outages defer continuous discovery on the same job and checkpoint', async (t) => {
  const { pool, command, enable } = await setup(t);
  await enable();
  const {
    rows: [s],
  } = await pool.query('select encrypted_credential from resource_library_connection');
  const id = 'c'.repeat(64),
    nextProbeAt = Date.now() + 600000;
  const f = {
    id,
    scope: 'endpoint',
    phase: 'backoff',
    category: 'transient',
    reason: 'rateLimited',
    credential: createHash('sha256')
      .update(s.encrypted_credential.toString('base64'))
      .digest('hex'),
    method: 'search',
    target: 'search',
    count: 1,
    lastFailureAt: Date.now(),
    nextProbeAt,
    ownerJobId: randomUUID(),
    probeJobId: null,
    retryAfterAt: 0,
  };
  await pool.query(
    "update resource_library_settings set discovery_state=jsonb_set(discovery_state,'{failureCircuits}',$1)",
    [JSON.stringify({ [id]: f })],
  );
  await assert.rejects(command('discovery.run'), /RESOURCE_CIRCUIT_OPEN/);
  const { data } = await command('discovery.run', { continuous: true });
  const {
    rows: [job],
  } = await pool.query(
    'select state,error_code,cursor,next_attempt_at from resource_library_jobs where id=$1',
    [data.resourceId],
  );
  assert.equal(job.state, 'queued');
  assert.equal(job.error_code, 'RESOURCE_CIRCUIT_OPEN');
  assert.equal(job.cursor.blockedBy, id);
  assert.ok(job.next_attempt_at.getTime() >= nextProbeAt);
  assert.equal(
    (await command('discovery.run', { continuous: true })).data.resourceId,
    data.resourceId,
  );
});

test('resuming a channel with an open playlist circuit accepts the state change without starting a new scan', async (t) => {
  const { pool, command, enable } = await setup(t);
  await enable();
  await command('automation.save', { expectedRevision: 0, enabled: true });
  await command('channel.update', { channelId, state: 'paused', expectedRevision: 1 });
  const {
    rows: [s],
  } = await pool.query('select encrypted_credential from resource_library_connection');
  const id = 'f'.repeat(64),
    f = {
      id,
      scope: 'playlist',
      channelId,
      phase: 'open',
      category: 'source',
      method: 'playlistItems',
      reason: 'playlistNotFound',
      target: 'UU' + channelId.slice(2),
      credential: createHash('sha256')
        .update(s.encrypted_credential.toString('base64'))
        .digest('hex'),
      nextProbeAt: Date.now() + 3600000,
    };
  await pool.query(
    "update resource_library_settings set discovery_state=jsonb_set(discovery_state,'{failureCircuits}',$1)",
    [JSON.stringify({ [id]: f })],
  );
  await command('channel.update', { channelId, state: 'active', expectedRevision: 2 });
  assert.equal(
    (await pool.query('select state from resource_library_channels')).rows[0].state,
    'active',
  );
  assert.equal(
    (await pool.query("select id from resource_library_jobs where kind='sync'")).rowCount,
    0,
  );
});

test('credential connection tests cannot bypass the one minute validation interval with a fresh operation', async (t) => {
  const { db, command, enable } = await setup(t);
  await enable();
  const first = await command('test', { videoId: video.id });
  const { runResourceJob } = await import('../../src/modules/resources/collector.ts');
  await runResourceJob(
    db,
    vault,
    async () =>
      Response.json({
        items: [
          { id: video.id, snippet: { channelId, title: 'test', publishedAt: video.publishedAt } },
        ],
      }),
    undefined,
    'test',
  );
  await assert.rejects(command('test', { videoId: 'aaaaaaaaaaa' }), /RESOURCE_PROBE_COOLDOWN/);
  await command('credential.save', { apiKey: 'C'.repeat(24) });
  const next = await command('test', { videoId: 'aaaaaaaaaaa' });
  assert.notEqual(next.data.resourceId, first.data.resourceId);
});

test('video deletion retains the prior moderation decision and ordered lossless view observations', async (t) => {
  const { pool, command } = await setup(t);
  await command('review', {
    items: [{ videoId: video.id, expectedRevision: 1 }],
    decision: 'reject',
  });
  await pool.query(
    "insert into resource_library_observations(theater,video_id,observed_at,view_count) values($$zh$$,$1, now()-interval '2 hours',9007199254740993),($$zh$$,$1,now(),9007199254740996)",
    [video.id],
  );
  await command('video.delete', { videoId: video.id, expectedRevision: 2 });
  const {
    rows: [receipt],
  } = await pool.query('select * from resource_library_removals');
  assert.equal(receipt.decision?.state, 'rejected');
  assert.ok(Date.parse(receipt.decision.updatedAt));
  assert.deepEqual(
    receipt.observations.map((r) => r.viewCount),
    ['9007199254740993', '9007199254740996'],
  );
  assert.ok(
    Date.parse(receipt.observations[0].observedAt) < Date.parse(receipt.observations[1].observedAt),
  );
  assert.equal((await pool.query('select * from resource_library_decisions')).rowCount, 0);
});

test('job source groups preserve the most recent ordering while current active representatives finish', async (t) => {
  const { db, pool } = await setup(t);
  const first = randomUUID(),
    newest = randomUUID(),
    second = randomUUID();
  await pool.query(
    "insert into resource_library_jobs(theater,id,kind,state,params,created_at) values($$zh$$,$1,'import','queued',$2,now()-interval '3 hours'),($$zh$$,$3,'import','succeeded',$2,now()),($$zh$$,$4,'import','succeeded',$5,now()-interval '1 hour')",
    [
      first,
      { inputs: [{ kind: 'video', id: video.id }] },
      newest,
      second,
      { inputs: [{ kind: 'video', id: 'bbbbbbbbbbb' }] },
    ],
  );
  const read = async (query) =>
    (
      await readResourceAdmin(db, profile, true, 'jobs', {
        theater: 'zh',
        sourceType: 'video',
        ...query,
      })
    ).envelope.data;
  const current = (await read({ groupBy: 'source', pageSize: '1' })).items[0];
  assert.equal(current.id, first);
  assert.equal(current.group.historyCount, 2);
  assert.equal(current.group.recentResult.jobId, newest);
  const history = await read({ historyFor: current.group.key });
  assert.deepEqual(
    history.items.map((i) => i.id),
    [newest, first],
  );
  await pool.query("update resource_library_jobs set state='cancelled' where id=$1", [first]);
  assert.equal((await read({ groupBy: 'source', page: '2', pageSize: '1' })).items[0].id, second);
  assert.equal((await read({ groupBy: 'source', pageSize: '1' })).items[0].id, newest);
});

test('authenticated admin HTTP reads forward all snapshot headers and enforce method, origin, CSRF and query gates', async (t) => {
  const { db } = await setup(t);
  const { createServer } = await import('node:http'),
    { once } = await import('node:events');
  const { createApp } = await import('../../src/app.ts'),
    { bootstrapAdmin } = await import('../../src/modules/auth/admin.ts');
  const password = 'resource admin fixture';
  await bootstrapAdmin(db, password);
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const origin = 'http://127.0.0.1:' + listener.address().port;
  const app = createApp({
    db,
    origin,
    profile,
    csrfSecret: Buffer.alloc(32, 7),
    resourceVault: vault,
  });
  listener.on('request', (req, res) => app.emit('request', req, res));
  t.after(async () => {
    listener.closeAllConnections();
    await new Promise((r) => listener.close(r));
  });
  const base = origin + '/admin-api/resource-library/';
  const post = (url, body, headers = {}) =>
    fetch(url, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  assert.equal((await fetch(base + 'rankings')).status, 401);
  const session = await post(origin + '/admin-api/auth/login', { password });
  assert.equal(session.status, 200);
  const cookie = session.headers.getSetCookie()[0].split(';')[0],
    csrf = (await session.json()).csrf;
  const get = (path) =>
    fetch(base + path + (path.includes('?') ? '&' : '?') + 'theater=zh', { headers: { cookie } });
  for (const suffix of ['status', 'status?theater=fr']) {
    assert.equal((await fetch(base + suffix, { headers: { cookie } })).status, 400);
  }
  for (const [op, schema] of [
    ['status', schemas.LegacyStatus],
    ['status?includeContext=1', schemas.Status],
    ['automation', schemas.Automation],
    ['rankings?includeDaily=1', schemas.Rankings],
    ['rankings?scope=history&days=30', schemas.Rankings],
    ['channels', schemas.Channels],
    ['videos', schemas.Videos],
    ['candidates', schemas.Videos],
    ['jobs', schemas.LegacyJobs],
  ]) {
    const res = await get(op);
    assert.equal(res.status, 200, op);
    assert.match(res.headers.get('x-resource-library-namespace'), /^28:[a-f0-9]{64}$/);
    assert.ok(Date.parse(res.headers.get('x-resource-library-server-time')));
    assert.ok(Date.parse(res.headers.get('x-resource-library-valid-until')));
    assert.match(
      res.headers.get('x-resource-library-versions'),
      /^catalog=\d+;settings=\d+;rules=\d+;jobs=\d+$/,
    );
    assert.equal(schema.parse(await res.json()).profile, profile);
  }
  assert.equal((await get('jobs?page=1&page=1')).status, 400);
  assert.equal((await get('videos?includeFailureState=1')).status, 400);
  assert.equal((await get('commands')).status, 405);
  assert.equal((await get('rankings?scope=history&scope=visible')).status, 400);
  assert.equal((await get('rankings?scope=all')).status, 400);
  assert.equal((await get('rankings?state=candidate')).status, 400);
  const status = await get('status?includeContext=1');
  const { rulesRevision } = schemas.Status.parse(await status.json()).data;
  const previousVersion = Number(
    /rules=(\d+)/.exec(status.headers.get('x-resource-library-versions'))[1],
  );
  const cmd = {
    theater: 'zh',
    action: 'rules.save',
    rules: [],
    expectedRevision: rulesRevision,
    reason: 'http contract',
    requestId: randomUUID(),
  };
  assert.equal((await post(base + 'commands', cmd, { cookie })).status, 403);
  assert.equal(
    (
      await post(base + 'commands', cmd, {
        cookie,
        'x-csrf-token': csrf,
        origin: 'https://other.invalid',
      })
    ).status,
    403,
  );
  assert.equal(
    schemas.Result.parse(
      await (await post(base + 'commands', cmd, { cookie, 'x-csrf-token': csrf })).json(),
    ).data.revision,
    rulesRevision + 1,
  );
  assert.match(
    (await get('jobs')).headers.get('x-resource-library-versions'),
    new RegExp('rules=' + (previousVersion + 1) + ';'),
  );
});

test('non-null projectQuotaCheckedAt succeeds across all seven admin reads in both theaters and atomic configuration.save clamps reserves', async (t) => {
  const { db, pool, command, enable } = await setup(t);
  await enable();
  await pool.query(
    "update resource_library_connection set project_search_limit=100, project_data_limit=10000, project_quota_checked_at=now()-interval '2 hours'",
  );
  for (const theater of ['zh', 'en']) {
    for (const op of [
      'status',
      'automation',
      'rankings',
      'channels',
      'videos',
      'candidates',
      'jobs',
    ]) {
      const res = await readResourceAdmin(
        db,
        profile,
        true,
        op,
        op === 'status' ? { theater, includeContext: '1' } : { theater },
      );
      assert.equal(res.envelope.protocolVersion, 2);
      if (op === 'status') assert.match(res.envelope.data.settings.projectQuotaCheckedAt, /Z$/);
    }
  }

  // Set en reserve=20 while searchBudget=50, then atomically save zh settings + lower searchBudget=12
  const {
    rows: [enRow],
  } = await pool.query(
    "update resource_library_settings set config=jsonb_set(config,'{discoverySearchReserve}','20') where theater='en' returning revision",
  );
  const {
    rows: [zhRow],
  } = await pool.query(
    'select revision,config from resource_library_settings where theater=$$zh$$',
  );
  const {
    rows: [connRow],
  } = await pool.query('select revision from resource_library_connection');

  const requestId = randomUUID();
  const nextSettings = {
    ...zhRow.config,
    maxChannels: 600,
    searchBudget: 12,
    dataBudget: 6000,
    discoverySearchReserve: 10,
    projectSearchLimit: 100,
    projectDataLimit: 10000,
  };
  const first = await command('configuration.save', {
    requestId,
    expectedRevision: Number(zhRow.revision),
    expectedConnectionRevision: Number(connRow.revision),
    settings: nextSettings,
  });
  const replay = await command('configuration.save', {
    requestId,
    expectedRevision: Number(zhRow.revision),
    expectedConnectionRevision: Number(connRow.revision),
    settings: nextSettings,
  });
  assert.deepEqual(first, replay);
  assert.equal(first.data.revision, Number(zhRow.revision) + 1);

  const {
    rows: [enClamped],
  } = await pool.query(
    'select revision,config from resource_library_settings where theater=$$en$$',
  );
  assert.equal(enClamped.config.discoverySearchReserve, 12);
  assert.equal(Number(enClamped.revision), Number(enRow.revision) + 1);

  // Global-only change via configuration.save does not bump local theater revision
  const {
    rows: [zhBeforeGlobalOnly],
  } = await pool.query(
    'select revision,config from resource_library_settings where theater=$$zh$$',
  );
  const {
    rows: [connAfterFirst],
  } = await pool.query('select revision from resource_library_connection');
  const globalOnly = await command('configuration.save', {
    expectedRevision: Number(zhBeforeGlobalOnly.revision),
    expectedConnectionRevision: Number(connAfterFirst.revision),
    settings: { ...zhBeforeGlobalOnly.config, dataBudget: 6500 },
  });
  assert.equal(globalOnly.data.revision, Number(zhBeforeGlobalOnly.revision));
});

test('active channel sync deduplication, forceRefresh collect, global test retry/cancel, and literal ILIKE escaping', async (t) => {
  const { db, pool, command, enable } = await setup(t);
  await enable();

  // Active waiting_quota sync merges manual sync, channel.collect (including forceRefresh), and job.retry
  const {
    rows: [activeSync],
  } = await pool.query(
    `insert into resource_library_jobs(theater,kind,state,params)
     values ('zh','sync','waiting_quota',$1) returning id`,
    [{ channelId, lane: 'latest' }],
  );
  const {
    rows: [failedSync],
  } = await pool.query(
    `insert into resource_library_jobs(theater,kind,state,error_code,params)
     values ('zh','sync','failed','RESOURCE_UPSTREAM_UNAVAILABLE',$1) returning id`,
    [{ channelId, lane: 'latest' }],
  );
  assert.equal((await command('sync', { channelId })).data.resourceId, activeSync.id);
  assert.equal(
    (await command('channel.collect', { channelId, forceRefresh: true })).data.resourceId,
    activeSync.id,
  );
  assert.equal(
    (await command('job.retry', { jobId: failedSync.id })).data.resourceId,
    activeSync.id,
  );

  // Once the active sync finishes as succeeded, plain channel.collect reuses it while forceRefresh starts a fresh sync
  await pool.query("update resource_library_jobs set state='succeeded' where id=$1", [
    activeSync.id,
  ]);
  assert.equal((await command('channel.collect', { channelId })).data.resourceId, activeSync.id);
  const forced = await command('channel.collect', { channelId, forceRefresh: true });
  assert.notEqual(forced.data.resourceId, activeSync.id);

  // Global test job supports cancel & retry even when viewed from a theater or when theaters are disabled
  const testRes = await command('test', { videoId: video.id });
  await command('job.cancel', { theater: 'en', jobId: testRes.data.resourceId });
  await pool.query(
    "update resource_library_settings set config=jsonb_set(config,'{enabled}','false')",
  );
  const retriedTest = await command('job.retry', {
    theater: 'global',
    jobId: testRes.data.resourceId,
  });
  assert.equal(retriedTest.data.resourceId, testRes.data.resourceId);
  assert.equal(
    (
      await pool.query('select state from resource_library_jobs where id=$1', [
        testRes.data.resourceId,
      ])
    ).rows[0].state,
    'queued',
  );

  // Literal %, _, \ search escaping in admin channels, videos, and rankings
  const specialVid = 'Sp3c1al_V1d';
  await pool.query(
    `insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,state,curated_title,search_text,metadata,duration_seconds)
     values ('zh',$1,$2,'live_action','import',now(),'published','100% 命中_剧\\集','100% 命中_剧\\集',$3,3600)`,
    [specialVid, channelId, { ...video, id: specialVid, title: '100% 命中_剧\\集' }],
  );
  const matchPct = await readResourceAdmin(db, profile, true, 'videos', {
    theater: 'zh',
    q: '100%',
  });
  assert.deepEqual(
    matchPct.envelope.data.items.map((v) => v.id),
    [specialVid],
  );
  const matchSlash = await readResourceAdmin(db, profile, true, 'rankings', {
    theater: 'zh',
    scope: 'history',
    q: '剧\\集',
  });
  assert.deepEqual(
    matchSlash.envelope.data.items.map((v) => v.id),
    [specialVid],
  );
});

test('ranking overview splits today from historical relisting, merges final reviews and matches the client window', async (t) => {
  const { db, pool, enable } = await setup(t);
  await enable();
  const read = async (op, query) =>
    (await readResourceAdmin(db, profile, true, op, { theater: 'zh', ...query })).envelope.data;
  const today = async () =>
    (await read('rankings', { includeDaily: '2', q: 'no matching title' })).daily;
  const {
    rows: [{ start }],
  } = await pool.query("select date_trunc('day',now(),'Asia/Shanghai') as start");
  const ms = start.getTime();
  const checkedAt = start.toISOString();
  const proof = (state) => ({ state, checkedAt });
  const saved = ['newpassed01', 'newdenied01', 'previous001', 'expired0001', 'offline0001'];
  for (const [i, id] of saved.entries()) {
    await pool.query(
      `insert into resource_library_videos
      (theater,id,channel_id,genre,source,published_at,metadata,duration_seconds,state,created_at,catalog_published_at,available)
      values('zh',$1,$2,'live_action','import',now(),$3,3600,$4,$5,$6,$7)`,
      [
        id,
        channelId,
        { ...video, id, _recheck: proof(i === 1 ? 'rejected' : 'published') },
        i === 1 ? 'rejected' : 'published',
        new Date(ms - [0, 0, 1, 8 * 86400000, 1][i]),
        i === 1 || i > 2 ? null : start,
        i !== 4,
      ],
    );
  }
  const job = async (theater, cursor) =>
    pool.query(
      "insert into resource_library_jobs(theater,kind,state,cursor) values($1,'import','succeeded',$2)",
      [theater, cursor],
    );
  await job('zh', {
    discoveryEvents: { newpassed01: ms, newdenied01: ms, deferred001: ms, previous001: ms - 1 },
    publicationDecisions: {
      newpassed01: proof('candidate'),
      newdenied01: proof('candidate'),
      nostorage01: proof('candidate'),
      previous001: { state: 'rejected', checkedAt: new Date(ms - 1).toISOString() },
    },
    reviewOutcomes: { nostorage01: { firstSeenAt: ms, state: 'rejected' } },
  });
  await job('zh', { discoveryEvents: { newdenied01: ms, nostorage01: ms } });
  await job('en', {
    discoveryEvents: { foreign0001: ms },
    publicationDecisions: { foreign0001: proof('rejected') },
  });
  const daily = await today();
  assert.equal(daily.discovered, 4);
  assert.equal(daily.excluded, 2);
  assert.deepEqual(daily.overview, {
    effective: 1,
    available: 3,
    unresolved: 0,
    closedWithoutDecision: 1,
    historicalPublished: 1,
  });
  const legacy = (await read('rankings', { includeDaily: '1' })).daily;
  assert.equal(legacy.overview, undefined);
  assert.equal(legacy.published, 2);
  assert.equal(
    (await read('jobs', { groupBy: 'source', includePublication: '1' })).historicalPublished,
    1,
  );
  await pool.query(
    "update resource_library_videos set state='published',catalog_published_at=now() where id='newdenied01'",
  );
  assert.equal((await today()).excluded, 1);
  assert.equal((await today()).overview.effective, 2);
  await pool.query("update resource_library_channels set state='hidden'");
  assert.equal((await today()).overview.available, 0);
});

test('rankings isolate original publish time from client expiry, channel visibility and listing history', async (t) => {
  const { db, pool, enable } = await setup(t);
  await enable();
  const read = async (op, query = {}) =>
    (await readResourceAdmin(db, profile, true, op, { theater: 'zh', ...query })).envelope.data;
  const rank = (query = {}) => read('rankings', { includeDaily: '2', ...query });
  const count = async () => (await read('channels')).items[0].publishedCount;
  await pool.query(`insert into resource_library_channels(theater,id,metadata)
    select 'en',id,metadata from resource_library_channels where theater='zh'`);
  for (const [id, state, age, originalAge, available, theater] of [
    ['recent00001', 'published', 167, 240, true, 'zh'],
    ['expired0001', 'published', 168, 240, true, 'zh'],
    ['offline0001', 'published', 1, 24, false, 'zh'],
    ['removed0001', 'unpublished', 2, 24, true, 'zh'],
    ['noentry0001', 'unpublished', 2, 24, true, 'zh'],
    ['rejected001', 'rejected', 1, 24, true, 'zh'],
    ['outside0001', 'published', 1, 721, true, 'zh'],
    ['expired0001', 'published', 1, 24, true, 'en'],
  ]) {
    await pool.query(
      `insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,state,metadata,
        created_at,catalog_published_at,available,duration_seconds,view_count,fetched_at)
      values($1,$2,$3,'live_action','import',now()-$4*interval '1 hour',$5,$6,
        now()-$7*interval '1 hour',case when $8 then now() end,$9,3600,150,now()-interval '1 day')`,
      [
        theater,
        id,
        channelId,
        originalAge,
        state,
        { ...video, id },
        age,
        id === 'removed0001',
        available,
      ],
    );
  }
  await pool.query(`insert into resource_library_observations(theater,video_id,observed_at,view_count)
    select theater,id,fetched_at,view_count from resource_library_videos where id='recent00001'
    union all select theater,id,now(),view_count from resource_library_videos where id='expired0001' and theater='en'`);
  const latest = await rank();
  assert.equal(latest.total, 0);
  assert.equal(latest.daily.overview.available, 3);
  assert.equal(await count(), 3);
  const expanded = await rank({ days: '30' });
  assert.deepEqual(expanded.items.map((v) => v.id).sort(), ['expired0001', 'recent00001']);
  assert.equal(expanded.items[0].statisticsSource, 'collected');
  assert.deepEqual(expanded.items[0].publication.reasons, []);
  const query = { scope: 'history', board: 'views' };
  const history = await rank(query);
  assert.equal(history.total, 4);
  assert.equal(history.daily.overview.available, 3);
  assert.equal((await rank({ ...query, days: '7' })).total, 2);
  assert.equal((await rank({ ...query, state: 'published' })).total, 3);
  const second = await rank({ ...query, pageSize: '2', page: '2' });
  assert.deepEqual(
    second.items.map((v) => v.rank),
    [3, 4],
  );
  assert.deepEqual(
    second.items.map((v) => v.id),
    history.items.slice(2).map((v) => v.id),
  );
  const byId = Object.fromEntries(history.items.map((v) => [v.id, v]));
  assert.equal(byId.expired0001.statisticsSource, 'collected');
  assert.deepEqual(byId.expired0001.publication.reasons, []);
  assert.equal(byId.expired0001.publication.visible, true);
  assert.deepEqual(byId.offline0001.publication.reasons, ['source_unavailable']);
  assert.deepEqual(byId.removed0001.publication.reasons, ['not_published']);
  await assert.rejects(rank({ scope: 'unknown' }), { name: 'ZodError' });
  await assert.rejects(rank({ state: 'candidate' }), { name: 'ZodError' });
  await pool.query(`insert into resource_library_observations(theater,video_id,observed_at,view_count)
    values('zh','recent00001',now(),150)`);
  await pool.query("update resource_library_channels set state='hidden' where theater='zh'");
  assert.equal(await count(), 0);
  assert.equal((await rank({ days: '30' })).total, 0);
  const hidden = await rank(query);
  assert.equal(hidden.items.find((v) => v.id === 'recent00001').statisticsSource, 'checked');
  assert.ok(
    hidden.items.every(
      (v) => !v.publication.visible && v.publication.reasons.includes('channel_hidden'),
    ),
  );
  await pool.query("update resource_library_channels set state='paused' where theater='zh'");
  assert.equal(await count(), 3);
  await pool.query(
    `update resource_library_settings set config=jsonb_set(config,'{enabled}','false') where theater='zh'`,
  );
  assert.equal(await count(), 0);
  assert.equal((await read('status')).counts.visiblePublished, 0);
  assert.equal((await rank({ days: '30' })).total, 0);
  assert.ok(
    (await rank(query)).items.every((v) => v.publication.reasons.includes('library_disabled')),
  );
});

test('rankings report the shared inspection ceiling, per-theater borrowing and PT day reset', async (t) => {
  const { db, pool, enable } = await setup(t);
  await enable();
  const stats = async (theater) =>
    (await readResourceAdmin(db, profile, true, 'rankings', { theater })).envelope.data.statistics;
  await pool.query(
    'update resource_library_connection set data_budget=8000, project_data_limit=10000',
  );
  const { date } = await stats('zh');
  assert.equal((await stats('zh')).requestLimit, 105);
  assert.equal((await stats('en')).requestLimit, 30);
  await pool.query(
    `insert into resource_library_jobs(theater,kind,state,params,cursor)
    values ('zh','refresh','succeeded',$1,'{"statisticsRequests":98}'),
           ('en','refresh','succeeded',$1,'{"statisticsRequests":12}'),
           ('zh','refresh','succeeded','{"purpose":"statistics-refresh","quotaDate":"2000-01-01"}','{"statisticsRequests":80}')`,
    [{ purpose: 'statistics-refresh', quotaDate: date }],
  );
  await pool.query(
    `update resource_library_settings set discovery_state=jsonb_set(discovery_state,'{requestBudget}',$1) where theater='zh'`,
    [{ day: date, statistics: 100, rescan: 8 }],
  );
  const en = await stats('en');
  assert.equal(en.requestLimit, 20);
  assert.equal(en.projectRequestLimit, 120);
  assert.equal(en.projectRequestsUsed, 112);
  assert.equal(en.requestsUsed, 12);
  assert.equal((await stats('zh')).requestsUsed, 100);
  await pool.query('update resource_library_connection set project_data_limit=300');
  assert.equal((await stats('en')).requestLimit, 15);
});
