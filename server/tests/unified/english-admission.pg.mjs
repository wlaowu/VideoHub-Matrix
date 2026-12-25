import assert from 'node:assert/strict';
import test from 'node:test';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { settingsFor } from '../../src/modules/resources/theaters.ts';
import { verify } from '../../src/modules/resources/acquisition-verification.ts';
import { advanceContinuousDiscovery } from '../../src/modules/resources/acquisition-continuous.ts';
import { videoMetadata, publicVideo } from '../../src/modules/resources/provider.ts';

const channel = 'UC' + 'a'.repeat(22);
const id = 'A0000000001';
const video = videoMetadata({
  id,
  snippet: {
    channelId: channel,
    channelTitle: 'English Stories',
    title: 'She Married Her Enemy',
    description: 'Original short drama',
    defaultAudioLanguage: 'en',
    publishedAt: '2026-02-04T10:00:00Z',
    thumbnails: { high: { url: 'https://i.ytimg.com/story.jpg' } },
  },
  contentDetails: { duration: 'PT1H' },
  status: { privacyStatus: 'public' },
});
async function setup(t) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const settings = await settingsFor(db, 'en');
  return {
    db,
    pool,
    settings,
    j: { kind: 'discovery' },
    params: {},
    cursor: {},
    apply: [],
    counts: { scanned: 0, duplicates: 0, unavailable: 0, excluded: 0 },
  };
}
async function sample(w) {
  // Simulate resuming a pre-upgrade candidate with a keyword-only admission.
  const candidate = {
    id: channel,
    uploads: 'UU' + channel.slice(2),
    qualified: true,
    durationEvidence: 3600,
    rulesRevision: String(w.settings.rulesRevision),
  };
  await verify(w, candidate);
  assert.equal(candidate.qualified, undefined);
  await verify(w, candidate);
  return candidate;
}
const playlist = async () => ({
  items: [{ contentDetails: { videoId: id } }],
  nextPageToken: null,
});

test('channel verification and continuous discovery admit only a fully publishable sample', async (t) => {
  const w = await setup(t);
  for (const override of [
    { audioLanguage: 'ko' },
    { title: 'Podcast | Short Drama' },
    { thumbnail: null },
    { eligibility: { public: false } },
    {},
  ]) {
    const expected = Object.keys(override).length === 0;
    w.youtube = {
      playlist,
      videos: async () => [{ ...video, ...override }],
      searchPage: async () => ({ ids: [id], nextPageToken: null }),
    };
    const c = await sample(w);
    assert.equal(c.qualified === true, expected);
    assert.equal(c.rejected === true, !expected);
    w.cursor = {};
    w.params = { continuous: true, queries: ['short drama'] };
    await advanceContinuousDiscovery(w);
    await advanceContinuousDiscovery(w);
    assert.deepEqual(
      w.cursor.continuous.pool.map((p) => p.id),
      expected ? [channel] : [],
    );
  }
});

test('stored evidence must prove public non-live non-Shorts status and still pass current English review', async (t) => {
  const w = await setup(t);
  const { pool } = w;
  w.youtube = { playlist, videos: async () => assert.fail('stored video fetched again') };
  await pool.query("insert into resource_library_channels(theater,id) values('en',$1)", [channel]);
  await pool.query(
    `insert into resource_library_videos(theater,id,channel_id,metadata,genre,state,source,duration_seconds,published_at)
 values ('en',$1,$2,$3,'live_action','published','latest',3600,now())`,
    [id, channel, { ...publicVideo(video), _audioLanguage: 'en' }],
  );
  assert.equal((await sample(w)).rejected, true);
  await pool.query(
    `insert into resource_library_discoveries(theater,video_id,first_seen_at,review_summary)
 values ('en',$1,now(),$2)`,
    [id, { evidence: { public: true, shorts: false } }],
  );
  assert.equal((await sample(w)).rejected, true);
  await pool.query("update resource_library_discoveries set review_summary=$1 where theater='en'", [
    { evidence: video.eligibility },
  ]);
  assert.equal((await sample(w)).qualified, true);
  await pool.query(
    `update resource_library_videos set metadata=jsonb_set(metadata,'{_audioLanguage}','"zh"') where theater='en'`,
  );
  assert.equal((await sample(w)).rejected, true);
});

test('0014 upgrades individual untouched presets without resurrecting removals or overwriting opt-outs', async (t) => {
  const { db, pool } = await testDatabase(t);
  const config = { migrationsFolder: 'src/db/migrations' };
  await db.dialect.migrate(readMigrationFiles(config).slice(0, 14), db.session, config);
  await pool.query(`update resource_library_settings set
      config=jsonb_set(config,'{queries}','["custom query"]'),
      rules=jsonb_build_array(
        jsonb_set(rules->2,'{include}','[["custom term"]]'),
        jsonb_set(rules->1,'{enabled}','false'))
      where theater='en'`);
  await pool.query(
    `update resource_library_settings set rules=jsonb_set(rules,'{0,name}','"自定义名称"') where theater='zh'`,
  );
  const before = await settingsFor(db, 'en');
  const zhBefore = await settingsFor(db, 'zh');
  await migrate(db, config);
  const en = await settingsFor(db, 'en');
  assert.deepEqual(en.config.queries, ['custom query']);
  assert.equal(en.rules.length, 2);
  assert.deepEqual(en.rules[0], before.rules[0]);
  assert.equal(en.rules[1].id, 'en-animation');
  assert.equal(en.rules[1].enabled, false);
  assert.ok(en.rules[1].include.some((group) => group.includes('3d animated drama')));
  assert.deepEqual((await settingsFor(db, 'zh')).rules[0], zhBefore.rules[0]);
});

test('0015 leaves prior decisions, hidden state and custom terms intact while excluding existing blocked sources', async (t) => {
  const { db, pool } = await testDatabase(t);
  const config = { migrationsFolder: 'src/db/migrations' };
  await db.dialect.migrate(readMigrationFiles(config).slice(0, 15), db.session, config);
  await pool.query(
    `update resource_library_settings set config=jsonb_set(config,'{queries}','["custom","DramaBox full episodes","mistaken identity mini drama full movie"]') where theater='en'`,
  );
  await pool.query(
    "insert into resource_library_channels(theater,id,state,metadata) values ('en',$1,'hidden',$2)",
    [channel, { title: 'DramaBox Official' }],
  );
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,metadata,duration_seconds,state,catalog_published_at) values('en',$1,$2,'live_action','import',now(),$3,3600,'unpublished',now())",
    [id, channel, { title: 'A drama' }],
  );
  const read = async () =>
    (
      await pool.query(
        'select v.created_at,v.catalog_published_at,v.state,c.state as channel_state from resource_library_videos v join resource_library_channels c on v.theater=c.theater and v.channel_id=c.id',
      )
    ).rows[0];
  const previous = await read();
  await migrate(db, config);
  assert.deepEqual((await settingsFor(db, 'en')).config.queries, [
    'custom',
    'mistaken identity mini drama full movie',
  ]);
  assert.deepEqual(await read(), previous);
  assert.equal(
    (await pool.query('select source_blocked from resource_library_channels')).rows[0]
      .source_blocked,
    true,
  );
  assert.equal(
    (await pool.query('select source_hold from resource_library_videos')).rows[0].source_hold,
    'blocked',
  );
  await pool.query(
    "update resource_library_settings set config=jsonb_set(config,'{sourcePolicy,brands}','[]') where theater='en'",
  );
  assert.deepEqual(await read(), previous);
  assert.equal(
    (await pool.query('select source_hold from resource_library_videos')).rows[0].source_hold,
    null,
  );
});
