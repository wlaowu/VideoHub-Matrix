import assert from 'node:assert/strict';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { sealKey } from '../../src/infra/crypto.ts';
import { runResourceJob, scheduleResourceJobs } from '../../src/modules/resources/collector.ts';
import { englishDiscoveryQueries } from '../../packages/business-contracts/src/resource-library-v1.ts';

const vault = Buffer.alloc(32, 7);
const day = 86400000;
const channel = (n) => 'UC' + String(n).padStart(22, '0');
async function setup(t, autoDiscovery = false) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  await pool.query(
    'update resource_library_connection set search_budget=80,encrypted_credential=$1',
    [sealKey(vault, 'resource-library:youtube', 'fixture-key-0123456789012345')],
  );
  await pool.query("update resource_library_settings set config=config||$1 where theater='en'", [
    { enabled: true, autoDiscovery, queries: englishDiscoveryQueries },
  ]);
  const schedule = () => scheduleResourceJobs(db);
  const tick = (fetcher, kind = 'sync') => runResourceJob(db, vault, fetcher, undefined, kind);
  const read = async () =>
    (
      await pool.query(
        "select * from resource_library_jobs where theater='en' order by created_at,id",
      )
    ).rows;
  const mark = (n) =>
    pool.query(
      `insert into resource_library_channels(theater,id,metadata,rule_rescan_revision,quiet_scans,last_scan_at,next_scan_at,backfill_pending)
    select 'en','UC'||lpad(i::text,22,'0'),jsonb_build_object('_uploads','UU'||lpad(i::text,22,'0')),1,3,now()-interval '2 days',now()+interval '1 day',false from generate_series(1,$1::integer) i`,
      [n],
    );
  return { pool, schedule, tick, read, mark };
}

test('rule rescan dispatch is daily bounded across scheduler races, preserves failed and waiting checkpoints and excludes hidden channels', async (t) => {
  const { pool, schedule, mark, read } = await setup(t);
  await mark(30);
  await pool.query(
    "update resource_library_channels set state=case when id=$1 then 'paused'::resource_channel_state else 'hidden'::resource_channel_state end where id in ($1,$2)",
    [channel(1), channel(2)],
  );
  for (const [id, state] of [
    [3, 'waiting_quota'],
    [4, 'failed'],
  ]) {
    await pool.query(
      `insert into resource_library_jobs(theater,kind,state,params,cursor,next_attempt_at) values ('en','sync',$1,$2,$3,now()+interval '1 day')`,
      [
        state,
        { channelId: channel(id), lane: 'latest', ruleRescan: true, ruleRescanRevision: '1' },
        { pageToken: 'checkpoint' },
      ],
    );
  }
  for (let i = 0; i < 4; i++) await Promise.all([schedule(), schedule()]);
  const jobs = await read();
  assert.equal(jobs.length, 20);
  assert.equal(new Set(jobs.map((j) => j.params.channelId)).size, 20);
  for (const job of jobs) {
    assert.ok(job.params.ruleRescan);
    assert.equal(job.params.ruleRescanRevision, '1');
    assert.ok(![channel(1), channel(2)].includes(job.params.channelId));
    if (job.state !== 'queued') assert.equal(job.cursor.pageToken, 'checkpoint');
  }
  assert.equal(jobs.filter((job) => job.state === 'queued').length, 18);
});

test('mixed old and malformed playlist dates keep pagination, two old pages stop it, rescan resumes without advancing the normal watermark', async (t) => {
  const { pool, schedule, tick, mark, read } = await setup(t);
  await mark(1);
  const original = (await pool.query('select * from resource_library_channels')).rows[0];
  await schedule();
  const old = new Date(Date.now() - 10 * day).toISOString(),
    recent = new Date(Date.now() - 6 * day).toISOString();
  const item = (id, date) => ({ contentDetails: { videoId: id, videoPublishedAt: date } });
  const expired = item('RK000000000', old);
  const pages = [
    [expired, item('RK000000001', recent)],
    [item('RK000000002', 'bad-date')],
    [expired],
    [item('RK000000003', recent)],
    [expired],
    [expired],
  ];
  const tokens = [],
    details = [];
  const fetcher = async (url) => {
    if (url.pathname.endsWith('/playlistItems')) {
      tokens.push(url.searchParams.get('pageToken'));
      return Response.json({
        items: pages[tokens.length - 1],
        nextPageToken: 'page-' + tokens.length,
      });
    }
    assert.ok(url.pathname.endsWith('/videos'));
    details.push(url.searchParams.get('id'));
    return Response.json({ items: [] });
  };
  for (let i = 0; i < 24; i++) {
    await tick(fetcher);
    const [job] = await read();
    if (job.state === 'succeeded') break;
    if (job.cursor.pages === 3 && job.cursor.pageToken === 'page-3' && !job.cursor.page) {
      assert.equal(job.cursor.until - job.cursor.since, 7 * day);
      assert.ok(new Date(job.next_attempt_at).valueOf() > Date.now());
      assert.equal(
        (await pool.query('select rule_rescan_revision from resource_library_channels')).rows[0]
          .rule_rescan_revision,
        '1',
      );
      await pool.query('update resource_library_jobs set next_attempt_at=now() where id=$1', [
        job.id,
      ]);
    }
  }
  assert.deepEqual(tokens, [null, 'page-1', 'page-2', 'page-3', 'page-4', 'page-5']);
  assert.deepEqual(details, ['RK000000001', 'RK000000002', 'RK000000003']);
  assert.equal((await read())[0].state, 'succeeded');
  const after = (await pool.query('select * from resource_library_channels')).rows[0];
  assert.deepEqual(after, { ...original, rule_rescan_revision: null });
  await schedule();
  assert.equal((await read()).length, 1);
});

test('superseded rule rescan cannot consume a newer revision or request another page', async (t) => {
  const { pool, schedule, tick, mark, read } = await setup(t);
  await mark(1);
  await schedule();
  await tick(async () => Response.json({ items: [] }));
  await pool.query('update resource_library_channels set rule_rescan_revision=2');
  let calls = 0;
  await tick(async () => {
    calls++;
    return Response.json({ items: [] });
  });
  assert.equal(calls, 0);
  assert.equal((await read())[0].state, 'cancelled');
  await schedule();
  const jobs = await read();
  assert.equal(jobs.length, 2);
  assert.equal(jobs[1].params.ruleRescanRevision, '2');
});

test('scheduled English discovery commits only completed lanes and stops stale query plans before search', async (t) => {
  const { pool, schedule, tick, read } = await setup(t, true);
  const scheduleState = async () =>
    (
      await pool.query(
        "select discovery_state->'schedule' as s from resource_library_settings where theater='en'",
      )
    ).rows[0].s;
  await schedule();
  assert.equal((await scheduleState()).nextLane, undefined);
  let calls = 0;
  const remote = async () => {
    calls++;
    return Response.json({ items: [] });
  };
  await tick(remote, 'discovery');
  assert.equal((await scheduleState()).nextLane, undefined);
  for (let i = 0; i < 5 && !(await scheduleState()).nextLane; i++) await tick(remote, 'discovery');
  assert.equal(calls, 1);
  assert.equal((await scheduleState()).nextLane, 1);
  await pool.query(
    "update resource_library_settings set config=jsonb_set(config,'{queries}', $1::jsonb) where theater='en'",
    [JSON.stringify(['new query'])],
  );
  await tick(remote, 'discovery');
  assert.equal(calls, 1);
  assert.equal((await read())[0].error_code, 'RESOURCE_POLICY_CHANGED');
  assert.equal((await scheduleState()).nextLane, 1);
});

test('quota-day rollover retains waiting rescans and enforces the daily data sublimit before enqueue', async (t) => {
  const { quotaDay } = await import('../../src/modules/resources/policy.ts');
  const { pool, schedule, mark, read } = await setup(t);
  await mark(24);
  await pool.query("update resource_library_settings set discovery_state=$1 where theater='en'", [
    { requestBudget: { day: quotaDay(), statistics: 0, rescan: 100 } },
  ]);
  await schedule();
  assert.equal((await read()).length, 0);
  await pool.query("update resource_library_settings set discovery_state='{}' where theater='en'");
  await pool.query(
    `insert into resource_library_jobs(theater,kind,state,params,cursor,updated_at,next_attempt_at)
     values ('en','sync','waiting_quota',$1,'{"pageToken":"old-page"}',now()-interval '2 days',now()+interval '1 day'),
     ('en','sync','succeeded',$2,'{}',now()-interval '2 days',now())`,
    [
      { ruleRescan: true, ruleRescanRevision: '1', channelId: channel(1), lane: 'latest' },
      { ruleRescan: true, ruleRescanRevision: '0', channelId: channel(2), lane: 'latest' },
    ],
  );
  for (let i = 0; i < 6; i++) await schedule();
  const jobs = await read();
  assert.equal(jobs.filter((job) => job.state === 'queued').length, 19);
  assert.equal(jobs.find((job) => job.state === 'waiting_quota').cursor.pageToken, 'old-page');
});

test('scheduler invalidates jobs version only when trimming safe history and preserves resumable checkpoints', async (t) => {
  const { pool, schedule, read } = await setup(t);
  const version = async () =>
    BigInt(
      (await pool.query("select jobs_version from resource_library_cache_state where theater='en'"))
        .rows[0].jobs_version,
    );
  const initial = await version();
  await pool.query(`insert into resource_library_jobs(theater,kind,state,cursor,results,updated_at,next_attempt_at)
    select 'en','sync',s::resource_job_state,'{"ids":["saved"],"sources":{"0":{"kind":"channel"}}}','[{}]',now()-interval '31 days',now()+interval '1 day'
    from unnest(array['succeeded','failed','waiting_quota']) s`);
  await schedule();
  const jobs = await read();
  for (const j of jobs) {
    assert.equal(j.cursor.sources[0].kind, 'channel');
    assert.deepEqual(j.cursor.ids, j.state === 'succeeded' ? undefined : ['saved']);
    assert.deepEqual(j.results, j.state === 'succeeded' ? [] : [{}]);
  }
  assert.equal(await version(), initial + 1n);
  await schedule();
  assert.equal(await version(), initial + 1n);
});
