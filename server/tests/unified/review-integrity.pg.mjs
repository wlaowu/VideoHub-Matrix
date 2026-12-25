import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { applyCommand } from '../../src/modules/resources/commands.ts';
import { reviewBacklog } from '../../src/modules/resources/automatic-review.ts';
import { ingest, makeContext } from '../../src/modules/resources/acquisition-context.ts';
import { settingsFor } from '../../src/modules/resources/theaters.ts';
import { dailyCounts } from '../../src/modules/resources/daily-counts.ts';
import { videoMetadata } from '../../src/modules/resources/provider.ts';
import { resourceHash } from '../../src/modules/resources/policy.ts';

const channel = 'UC' + 'x'.repeat(22);
const video = 'v0000000001';
const item = (title, description = '', privacyStatus = 'public', id = video) =>
  videoMetadata({
    id,
    snippet: {
      channelId: channel,
      channelTitle: '频道',
      title,
      description,
      publishedAt: new Date().toISOString(),
      thumbnails: { high: { url: 'https://i.ytimg.com/fixture.jpg' } },
    },
    contentDetails: { duration: 'PT1H' },
    status: { privacyStatus },
    statistics: { viewCount: '4321' },
  });
async function setup(t) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  await pool.query(
    "update resource_library_settings set config=config||'{\"enabled\":true}' where theater='zh'",
  );
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata) values('zh',$1,$2)",
    [channel, { title: '频道' }],
  );
  let calls = 0;
  const collect = async (source, v, restoreThrough = 0) => {
    const settings = await settingsFor(db, 'zh');
    const job = {
      id: randomUUID(),
      kind: source === 'import' ? 'import' : 'sync',
      params: { restoreThrough },
      cursor: {},
      counts: {},
    };
    const w = makeContext(db, job, settings, {
      videos: async () => {
        calls++;
        return [v];
      },
    });
    const step = () => ingest(w, [v.id], source, { collectAuthors: source === 'discovery' });
    if (!(await step())) assert.equal(await step(), true);
    await db.transaction(async (tx) => {
      for (const apply of w.apply) await apply(tx, settings);
    });
    await pool.query(
      "insert into resource_library_jobs(theater,id,kind,state,cursor) values('zh',$1,$2,'succeeded',$3)",
      [job.id, job.kind, job.cursor],
    );
    return w;
  };
  const command = (action, fields) =>
    applyCommand(
      db,
      { action, requestId: randomUUID(), reason: '验证资源审核', theater: 'zh', ...fields },
      'staging',
    );
  const moderate = (decision, expectedRevision = 1) =>
    command('review', { decision, items: [{ videoId: video, expectedRevision }] });
  return { db, pool, collect, command, moderate, calls: () => calls };
}

for (const origin of ['discovery', 'backfill']) {
  test(
    origin +
      ' records a long exclusion once and a link retries soft exclusions without resetting first sight',
    async (t) => {
      const { db, pool, collect, calls } = await setup(t);
      const first = await collect(origin, item('旅行日记'));
      assert.equal(first.cursor.publicationDecisions[video].state, 'rejected');
      await collect(origin, item('旅行日记'));
      await collect('latest', item('旅行日记'));
      assert.equal(calls(), 1);
      const report = await dailyCounts(db, await settingsFor(db, 'zh'), Date.now(), '2');
      assert.equal(report.discovered, 1);
      assert.equal(report.excluded, 1);
      const next = await collect('import', item('短剧 全集'));
      assert.equal(calls(), 2);
      assert.equal(next.cursor.discoveryEvents[video], first.cursor.discoveryEvents[video]);
      assert.equal(next.cursor.publicationDecisions[video].state, 'published');
      assert.equal((await pool.query('select * from resource_library_decisions')).rowCount, 0);
    },
  );
}

test('operator correction cannot publish missing public evidence or change a hard gate', async (t) => {
  const { pool, collect, moderate } = await setup(t);
  await collect('latest', item('短剧 全集', '', null));
  await assert.rejects(moderate('publish'), /RESOURCE_SOURCE_UNCONFIRMED/);
  assert.equal(
    (await pool.query('select state from resource_library_videos')).rows[0].state,
    'rejected',
  );
  for (const evidence of [
    { public: true, live: true, shorts: false },
    { public: true, live: false, shorts: true },
    {},
  ]) {
    await pool.query(
      "update resource_library_discoveries set review_summary=jsonb_build_object('evidence',$1::jsonb)",
      [JSON.stringify(evidence)],
    );
    await assert.rejects(moderate('publish'), /RESOURCE_SOURCE_UNCONFIRMED/);
  }
});

test('rule upgrades re-evaluate only proven automatic rejects, keeping manual and legacy vetoes', async (t) => {
  const { db, pool, collect, moderate } = await setup(t);
  const ids = [video, 'v0000000002', 'v0000000003'];
  for (const id of ids) await collect('latest', item('回家的路', '短剧 全集', 'public', id));
  assert.equal(
    (await pool.query("select * from resource_library_videos where state='rejected'")).rowCount,
    3,
  );
  assert.equal((await pool.query('select * from resource_library_decisions')).rowCount, 0);
  await moderate('reject');
  await pool.query(
    "insert into resource_library_decisions(theater,resource_hash,state) values('zh',$1,'rejected')",
    [resourceHash(ids[1])],
  );
  await pool.query(`update resource_library_settings set rules_revision=rules_revision+1,
   rules=jsonb_set(rules,'{2,include}','[["回家的路"]]') where theater='zh'`);
  assert.equal(await reviewBacklog(db, 'zh'), 1);
  assert.equal(await reviewBacklog(db, 'zh'), 0);
  assert.deepEqual(
    (await pool.query('select state from resource_library_videos order by id')).rows.map(
      (r) => r.state,
    ),
    ['rejected', 'rejected', 'published'],
  );
  assert.deepEqual(
    (
      await pool.query(
        'select decision_origin from resource_library_decisions order by decision_origin',
      )
    ).rows.map((r) => r.decision_origin),
    ['legacy_unknown', 'manual'],
  );
});

test('deletion and explicit reimport preserve the original ingestion timestamp; automatic collection never restores a deletion', async (t) => {
  const { pool, collect, command, calls } = await setup(t);
  const good = item('短剧 全集');
  await collect('latest', good);
  await pool.query("update resource_library_videos set created_at=now()-interval '9 days'");
  await command('video.delete', { videoId: video, expectedRevision: 1 });
  await collect('latest', good);
  assert.equal(calls(), 1);
  const {
    rows: [{ seq }],
  } = await pool.query('select seq from resource_library_removals');
  await collect('import', good, seq);
  assert.equal(calls(), 2);
  assert.equal(
    (
      await pool.query(
        "select count(*)::int n from resource_library_videos where created_at<=now()-interval '9 days'",
      )
    ).rows[0].n,
    1,
  );
});

test('only a compliant explicit reimport recovers a withdrawn source, preserving timestamps and manual takedowns', async (t) => {
  const { pool, collect, moderate, calls } = await setup(t);
  const good = item('短剧 全集');
  await collect('latest', good);
  const state = async () =>
    (
      await pool.query(
        'select available,created_at,catalog_published_at from resource_library_videos',
      )
    ).rows[0];
  const original = await state();
  await pool.query('update resource_library_videos set available=false,revision=revision+1');
  await collect('latest', good);
  assert.equal(calls(), 1);
  await assert.rejects(collect('import', item('短剧 全集', '', 'private')), /RESOURCE_UNAVAILABLE/);
  assert.equal((await state()).available, false);
  await collect('import', good);
  assert.deepEqual(await state(), original);
  await moderate('unpublish', 3);
  await collect('import', good);
  assert.equal(calls(), 3);
  assert.equal(
    (await pool.query('select state from resource_library_videos')).rows[0].state,
    'unpublished',
  );
});

test('changing verified English membership expires soft exclusions once and schedules only affected channels', async (t) => {
  const { db, pool } = await setup(t);
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata) values('en',$1,'{}')",
    [channel],
  );
  const initial = await settingsFor(db, 'en');
  for (const verifiedEnglishChannels of [[channel], [channel], []]) {
    const row = await settingsFor(db, 'en');
    await applyCommand(
      db,
      {
        action: 'settings.save',
        reason: '验证频道核验设置',
        theater: 'en',
        requestId: randomUUID(),
        expectedRevision: Number(row.revision),
        settings: { ...row.config, enabled: false, verifiedEnglishChannels },
      },
      'staging',
    );
  }
  assert.equal((await settingsFor(db, 'en')).rulesRevision, initial.rulesRevision + 2n);
  assert.deepEqual(
    (
      await pool.query(
        'select theater,rule_rescan_revision from resource_library_channels order by theater::text',
      )
    ).rows,
    [
      { theater: 'en', rule_rescan_revision: String(initial.rulesRevision + 2n) },
      { theater: 'zh', rule_rescan_revision: null },
    ],
  );
});

test('a view-only exclusion still permits a latest playlist match', async (t) => {
  const { pool, collect, calls } = await setup(t);
  await pool.query(
    `update resource_library_settings set rules=(select jsonb_agg(jsonb_set(r,'{minViews}','"9000"')) from jsonb_array_elements(rules) r) where theater='zh'`,
  );
  const v = item('短剧 全集');
  await collect('discovery', v);
  await collect('discovery', v);
  assert.equal(calls(), 1);
  const result = await collect('latest', v);
  assert.equal(calls(), 2);
  assert.equal(result.cursor.publicationDecisions[video].state, 'published');
});
