import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { readResourceAdmin } from '../../src/modules/resources/admin-read.ts';
import { identity } from '../../src/modules/resources/management-state.ts';
import { resourceQueue } from '../../src/modules/resources/management-queue.ts';
import { trimJobHistory } from '../../src/modules/resources/job-retention.ts';
import { settingsFor } from '../../src/modules/resources/theaters.ts';
import { resourceHash } from '../../src/modules/resources/policy.ts';

const channelId = 'UC' + 'a'.repeat(22);
const video = { kind: 'video', id: 'abcdefghijk' };
const alias = { kind: 'handle', id: '@Écho' };
const channel = { kind: 'channel', id: channelId };

async function setup(t) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const insert = async ({
    kind = 'import',
    state = 'succeeded',
    params = {},
    cursor = {},
    theater = 'zh',
    days = 31,
    counts = {},
    results = [],
  } = {}) =>
    (
      await pool.query(
        `insert into resource_library_jobs(theater,kind,state,params,cursor,counts,results,created_at,updated_at)
     values($1,$2,$3,$4,$5,$6,$7,now()-$8*interval '1 day',now()-$8*interval '1 day') returning id`,
        [theater, kind, state, params, cursor, counts, JSON.stringify(results), days],
      )
    ).rows[0].id;
  const read = async (query = {}) =>
    (await readResourceAdmin(db, 'staging', true, 'jobs', { theater: 'zh', ...query })).envelope
      .data;
  const enqueue = (inputs, forceRefresh = false) =>
    db.transaction(async (tx) =>
      resourceQueue(tx, await settingsFor(tx, 'zh'), randomUUID()).enqueue('import', {
        inputs,
        forceRefresh,
      }),
    );
  return { db, pool, insert, read, enqueue };
}

test('history groups scans, verified aliases and mixed input permutations by the existing source identity', async (t) => {
  const { insert, read } = await setup(t);
  const active = await insert({
    params: { inputs: [alias] },
    cursor: { verifications: { 0: { id: channelId } } },
    state: 'waiting_quota',
  });
  const newest = await insert({
    kind: 'sync',
    params: { channelId },
    days: 1,
    counts: { matched: 7 },
  });
  await insert({ kind: 'sync', params: { channelId }, theater: 'en', days: 0 });
  const batch = await insert({
    params: { inputs: [alias, video, video] },
    cursor: { sources: [channel], verifications: [{ id: 'UC' + 'b'.repeat(22) }] },
    days: 2,
  });
  const previous = await insert({ params: { inputs: [video, channel] }, days: 5 });
  const preview = await insert({
    params: { purpose: 'channel-preview', inputs: [channel] },
    days: 3,
  });
  const global = await insert({
    kind: 'test',
    params: { videoId: video.id },
    theater: 'global',
    days: 4,
  });
  const q = { groupBy: 'source', pageSize: '2' };
  const page = await read(q);
  assert.equal(page.total, 4);
  assert.deepEqual(
    page.items.map((x) => x.id),
    [active, batch],
  );
  const [first, second] = page.items.map((x) => x.group);
  assert.equal(first.historyCount, 2);
  assert.equal(first.key, identity('sync', { channelId }).key);
  assert.equal(first.recentResult.jobId, newest);
  assert.equal(first.recentResult.matched, 7);
  assert.equal(second.sourceType, 'batch');
  assert.equal(second.historyCount, 2);
  assert.deepEqual(
    (await read({ historyFor: second.key })).items.map((x) => x.id),
    [batch, previous],
  );
  assert.deepEqual(
    (await read({ ...q, page: '2' })).items.map((x) => x.id),
    [preview, global],
  );
  assert.equal((await read({ ...q, page: '3' })).total, 4);
  assert.deepEqual(
    (await read({ sourceType: 'channel' })).items.map((x) => x.id),
    [newest, active],
  );
  assert.equal((await read({ sourceType: 'video' })).total, 0);
});

test('import seeks past a full page of newer supersets and respects restore watermark and force refresh', async (t) => {
  const { enqueue, pool, insert } = await setup(t);
  await pool.query(
    "insert into resource_library_decisions(theater,resource_hash,state) values('zh',$1,'rejected')",
    [resourceHash(video.id)],
  );
  const original = await insert({ params: { inputs: [video] }, days: 100 });
  await insert({ params: { inputs: [video], restoreThrough: '19' }, days: 2 });
  await pool.query(
    `insert into resource_library_jobs(theater,kind,state,params)
 select 'zh','import','succeeded',$1::jsonb from generate_series(1,70)`,
    [{ inputs: [video, { kind: 'video', id: 'second12345' }] }],
  );
  assert.equal(await enqueue([video, video]), original);
  assert.notEqual(await enqueue([video], true), original);
});

test('retention keeps resolved aliases, audit evidence and TTL, and skips recoverable or cached jobs', async (t) => {
  const { db, pool, insert, enqueue } = await setup(t);
  const retained = {
    sources: { 0: channel },
    verifications: { 0: { id: channelId } },
    publicationDecisions: { a: { state: 'published' } },
    reviewOutcomes: { a: { state: 'published' } },
    discoveryEvents: { a: 100 },
    futureEvidence: true,
  };
  const scratch = { ids: [video.id], tokens: ['old'], uploads: 'old', channelIds: [channelId] };
  const data = { params: { inputs: [alias] }, cursor: { ...retained, ...scratch }, results: [{}] };
  const id = await insert(data);
  data.params = { inputs: [video] };
  const before = (
    await pool.query('select updated_at from resource_library_jobs where id=$1', [id])
  ).rows[0];
  for (const state of ['queued', 'waiting_quota', 'failed', 'cancelled'])
    await insert({ ...data, state });
  await insert({ ...data, theater: 'en' });
  await insert({ ...data, days: 1 });
  for (const gate of [
    'requestTicket',
    'statusPending',
    'pageToken',
    'waitingAuthors',
    'failureDeferred',
    'blockedBy',
    'page',
    'exploration',
  ])
    await insert({ ...data, cursor: { ...scratch, [gate]: true } });
  const cached = await insert(data);
  await pool.query(
    "insert into resource_library_search_cache(theater,cache_key,job_id,expires_at) values('zh','cache',$1,now()+interval '10 minutes')",
    [cached],
  );
  const trim = () => db.transaction((tx) => trimJobHistory(tx, 'zh'));
  assert.equal((await trim()).rowCount, 1);
  assert.equal((await trim()).rowCount, 0);
  const {
    rows: [result],
  } = await pool.query('select cursor,results,updated_at from resource_library_jobs where id=$1', [
    id,
  ]);
  assert.deepEqual(result, { cursor: retained, results: [], ...before });
  assert.equal(
    (
      await pool.query(
        "select id from resource_library_jobs where id<>$1 and (not (cursor ? 'ids') or results='[]')",
        [id],
      )
    ).rowCount,
    0,
  );
  const peer = await enqueue([channel], true);
  assert.notEqual(peer, id);
  assert.equal(await enqueue([{ ...alias, id: '@éCHO' }], true), peer);
});

test('retention advances past protected checkpoints, locks and the per-tick update cap', async (t) => {
  const { db, pool, insert } = await setup(t);
  const trim = () => db.transaction((tx) => trimJobHistory(tx, 'en'));
  await pool.query(`insert into resource_library_jobs(theater,kind,state,cursor,updated_at)
 select 'en','sync','succeeded','{"ids":["keep"],"requestTicket":{"request":"pending"}}',now()-interval '60 days' from generate_series(1,500)`);
  const locked = await insert({ theater: 'en', cursor: { ids: ['locked'] }, days: 40 });
  await pool.query(`insert into resource_library_jobs(theater,kind,state,cursor,updated_at)
 select 'en','sync','succeeded','{"ids":["trim"]}',now()-interval '31 days' from generate_series(1,102)`);
  assert.equal((await trim()).rowCount, 0);
  const peer = await pool.connect();
  try {
    await peer.query('begin');
    await peer.query('select id from resource_library_jobs where id=$1 for update', [locked]);
    assert.equal((await trim()).rowCount, 100);
    assert.equal((await trim()).rowCount, 2);
  } finally {
    await peer.query('rollback');
    peer.release();
  }
  assert.equal((await trim()).rowCount, 0);
  assert.equal((await trim()).rowCount, 1);
  assert.equal(
    (await pool.query("select count(*)::int n from resource_library_jobs where cursor ? 'ids'"))
      .rows[0].n,
    500,
  );
});

test('a channel scan contributes its whole history once, including ties, while merged imports determine the order', async (t) => {
  const { pool, insert, read } = await setup(t);
  const params = { channelId };
  const old = await insert({ kind: 'sync', params, state: 'queued', days: 5 });
  const recent = await insert({ kind: 'sync', params, state: 'waiting_quota', days: 2 });
  const last = await insert({ kind: 'sync', params, days: 1 });
  const tie = await insert({ kind: 'sync', params, state: 'failed', days: 1 });
  const imported = await insert({ params: { inputs: [channel] }, days: 3 });
  await pool.query('update resource_library_jobs set created_at=now() where id=any($1::uuid[])', [
    [last, tie],
  ]);
  await insert({ kind: 'sync', params: { channelId: 'UC' + 'b'.repeat(22) }, days: 1 });
  await insert({ kind: 'sync', params: {}, days: 9 });
  const page = await read({ groupBy: 'source', pageSize: '1' });
  const winner = page.items[0];
  assert.equal(page.total, 3);
  assert.equal(winner.id, recent);
  assert.equal(winner.group.historyCount, 5);
  assert.equal(winner.group.recentResult.jobId, [last, tie].sort()[0]);
  const history = await read({ historyFor: winner.group.key });
  assert.deepEqual(
    history.items.map((x) => x.id),
    [...[last, tie].sort(), recent, imported, old],
  );
});
