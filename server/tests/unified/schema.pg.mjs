import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';

const migrationsFolder = 'src/db/migrations';

async function migrateThrough(t, db, idx) {
  const previous = await mkdtemp(path.join(tmpdir(), 'vb-migrations-'));
  t.after(() => rm(previous, { recursive: true, force: true }));
  await cp(migrationsFolder, previous, { recursive: true });
  const journalPath = path.join(previous, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8'));
  journal.entries = journal.entries.filter((entry) => entry.idx <= idx);
  await writeFile(journalPath, JSON.stringify(journal));
  await migrate(db, { migrationsFolder: previous });
}

test('fresh schema allows cardless PowerTokens keys and enforces account and license constraints', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder });
  assert.deepEqual(
    (await pool.query("select to_regclass('public.channel_references') as reference_table")).rows,
    [{ reference_table: null }],
  );
  const [member] = (
    await pool.query(
      "insert into members(email,review_state) values('one@example.test','approved') returning id,card_id",
    )
  ).rows;
  assert.equal(member.card_id, null);
  await assert.rejects(pool.query("insert into members(email) values('ONE@example.test')"), {
    code: '23505',
  });
  const key = randomUUID();
  const ciphertext = Buffer.from('fixture');
  await assert.rejects(
    pool.query('update members set encrypted_key=$1 where id=$2', [ciphertext, member.id]),
    { code: '23514', constraint: 'members_key' },
  );
  await pool.query('update members set key_id=$1,generation=1,encrypted_key=$2 where id=$3', [
    key,
    ciphertext,
    member.id,
  ]);
  await assert.rejects(pool.query('update members set archived=true where id=$1', [member.id]), {
    code: '23514',
    constraint: 'members_key',
  });
  await pool.query('update members set archived=true,encrypted_key=null where id=$1', [member.id]);
  await assert.rejects(
    pool.query("insert into members(email,key_id) values('one@example.test',$1)", [key]),
    { code: '23505' },
  );
  await assert.rejects(
    pool.query('insert into cards(digest,days,confirmed_revision) values($1,30,2)', [randomUUID()]),
    { code: '23514', constraint: 'cards_revision' },
  );
  const pending = (
    await pool.query("insert into members(email) values('pending@example.test') returning *")
  ).rows[0];
  assert.equal(pending.review_state, 'pending');
  assert.equal(pending.card_id, null);
  await assert.rejects(
    pool.query(
      "insert into account_sessions(digest,member_id,device_public_key,expires) values($1,$2,'broken',now()+interval '7 days')",
      ['f'.repeat(64), pending.id],
    ),
    { code: '23514' },
  );
  await assert.rejects(
    pool.query("insert into account_codes(email,purpose,proof,attempts) values($1,'reset',$2,5)", [
      pending.email,
      'b'.repeat(64),
    ]),
    { code: '23514' },
  );
  const contacts = (await pool.query('select * from review_contacts where id=1')).rows[0];
  assert.ok(contacts.message);
  assert.deepEqual(contacts.items, []);
  assert.equal(
    (await pool.query('select encrypted from mail_settings where id=1')).rows[0].encrypted,
    null,
  );
  for (const obsolete of [
    'challenges',
    'device_sessions',
    'mail_codes',
    'mail_send_cooldowns',
    'member_passwords',
    'member_password_attempts',
    'billing_configs',
    'billing_price_versions',
    'billing_quotes',
    'billing_requests',
    'credit_entries',
    'member_wallets',
  ]) {
    assert.equal(
      (await pool.query('select to_regclass($1) as relation', ['public.' + obsolete])).rows[0]
        .relation,
      null,
    );
  }
});

test('account migration retains existing access decisions, password proofs and live wallets', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrateThrough(t, db, 4);
  const [card] = (
    await pool.query(
      'insert into cards(digest,days,activated,device) values($1,30,now(),$2) returning id,activated,device',
      [randomUUID(), 'a'.repeat(64)],
    )
  ).rows;
  const [{ id }] = (
    await pool.query(
      "insert into members(email,card_id,gateway_token_digest) values ('upgrade@example.test',$1,$2) returning id",
      [card.id, 'a'.repeat(64)],
    )
  ).rows;
  const hash = Buffer.alloc(32, 2),
    salt = Buffer.alloc(16, 3);
  await pool.query('insert into member_passwords(member_id,hash,salt) values($1,$2,$3)', [
    id,
    hash,
    salt,
  ]);
  await pool.query(
    'insert into member_wallets(member_id,available,gifted_total) values($1,60,60)',
    [id],
  );
  await migrateThrough(t, db, 5);
  const [upgraded] = (
    await pool.query(
      `select m.review_state,m.card_id,m.gateway_token_digest,c.activated,c.device,p.hash,p.salt,w.available
       from members m join cards c on c.id=m.card_id join account_passwords p on p.member_id=m.id
       join member_wallets w on w.member_id=m.id where m.id=$1`,
      [id],
    )
  ).rows;
  assert.deepEqual(upgraded, {
    review_state: 'approved',
    card_id: card.id,
    gateway_token_digest: null,
    activated: card.activated,
    device: card.device,
    hash,
    salt,
    available: '60',
  });
});

test('billing migration preserves existing members and starts their local wallets at zero', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrateThrough(t, db, 3);
  const card = (
    await pool.query(
      'insert into cards(digest,days,activated,revision,confirmed_revision) values($1,30,now(),2,2) returning id',
      [randomUUID()],
    )
  ).rows[0].id;
  const member = (
    await pool.query(
      "insert into members(card_id,email,key_id,generation,encrypted_key) values($1,'old@example.test',$2,1,'fixture') returning id",
      [card, randomUUID()],
    )
  ).rows[0].id;
  await pool.query(
    "insert into orders(member_id,key_id,points,rate,amount,state) values($1,$2,50,10,5,'paid')",
    [member, randomUUID()],
  );
  await migrateThrough(t, db, 4);
  assert.deepEqual(
    (
      await pool.query(
        'select m.email,m.gateway_token_digest,c.gift_points,c.revision,w.available,w.version from members m join cards c on c.id=m.card_id join member_wallets w on w.member_id=m.id where m.id=$1',
        [member],
      )
    ).rows,
    [
      {
        email: 'old@example.test',
        gateway_token_digest: null,
        gift_points: '0',
        revision: '2',
        available: '0',
        version: '0',
      },
    ],
  );
  assert.equal((await pool.query('select count(*)::int as n from credit_entries')).rows[0].n, 0);
});

test('0006 preserves approved, rejected and pending accounts and their 0005 data', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrateThrough(t, db, 5);
  const device = 'a'.repeat(64);
  const [card] = (
    await pool.query(
      'insert into cards(digest,days,activated,device,revision,gift_points) values($1,30,now(),$2,9,500) returning id',
      [randomUUID(), device],
    )
  ).rows;
  const [member] = (
    await pool.query(
      `insert into members(email,card_id,review_state,gateway_token_digest,label,revision)
       values('approved@example.test',$1,'approved',$2,'test account',3) returning id`,
      [card.id, 'b'.repeat(64)],
    )
  ).rows;
  await pool.query(
    `insert into members(email,review_state) values('pending@example.test','pending'),('rejected@example.test','rejected')`,
  );
  await pool.query('insert into account_passwords(member_id,hash,salt) values($1,$2,$3)', [
    member.id,
    Buffer.alloc(32, 2),
    Buffer.alloc(16, 3),
  ]);
  await pool.query(
    "insert into account_sessions(digest,member_id,device_label,device_public_key,expires) values($1,$2,'test device',$3,now()+interval '7 days')",
    ['c'.repeat(64), member.id, device],
  );
  await pool.query(
    "insert into member_operations(member_id,action,operator) values($1,'approved','test operator')",
    [member.id],
  );
  await pool.query('update mail_settings set encrypted=$1 where id=1', [
    Buffer.from('fixture smtp ciphertext'),
  ]);
  await pool.query(
    "update review_contacts set revision=3,message='Test contacts',items=$1 where id=1",
    [JSON.stringify([{ label: 'Support', image: 'fixture QR' }])],
  );
  await pool.query(
    'insert into member_wallets(member_id,available,gifted_total) values($1,500,500)',
    [member.id],
  );

  const retained = [
    'select id,digest,days,enabled,activated,device,revoked_at,revision,created_at from cards',
    'select id,email,card_id,review_state,archived,label,revision,created_at from members order by email',
    'select * from account_passwords',
    'select * from account_sessions',
    'select * from member_operations',
    'select * from mail_settings',
    'select * from review_contacts',
  ];
  const preservedRows = async () =>
    Promise.all(retained.map(async (query) => (await pool.query(query)).rows));
  const before = await preservedRows();
  await migrate(db, { migrationsFolder });
  await migrate(db, { migrationsFolder });
  assert.deepEqual(await preservedRows(), before);
  const [binding] = (
    await pool.query(
      `select m.key_id,m.encrypted_key,m.generation,m.provision_attempted,m.provision_conflict,
              m.retired_binding,c.confirmed_revision,c.sync_error
       from members m join cards c on c.id=m.card_id where m.id=$1`,
      [member.id],
    )
  ).rows;
  assert.deepEqual(binding, {
    key_id: null,
    encrypted_key: null,
    generation: '0',
    provision_attempted: true,
    provision_conflict: false,
    retired_binding: false,
    confirmed_revision: '0',
    sync_error: null,
  });
});

test('restored settlement enforces order amounts, pending order uniqueness and binding evidence', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder });
  const [{ id: member }] = (
    await pool.query("insert into members(email) values('settlement@example.test') returning id")
  ).rows;
  const key = randomUUID();
  const recharge = (points) =>
    pool.query(
      "insert into orders(member_id,key_id,points,rate,amount,state) values($1,$2,$3,10,0.1,'unknown') returning id",
      [member, key, points],
    );
  await assert.rejects(recharge('1.000001'), { code: '23514', constraint: 'order_amounts' });
  const [{ id: order }] = (await recharge('1')).rows;
  await assert.rejects(recharge('1'), { code: '23505', constraint: 'orders_unknown_member' });
  await pool.query("update orders set state='paid' where id=$1", [order]);
  await recharge('1');
  await assert.rejects(
    pool.query(
      "insert into order_refunds(order_id,points,amount,reason,state) values($1,1,0,'fixture','freezing')",
      [order],
    ),
    { code: '23514', constraint: 'refund_positive' },
  );
  await assert.rejects(
    pool.query(
      "insert into member_closure_requests(member_id,requested_by,settlement_key_id) values($1,'fixture',$2)",
      [member, key],
    ),
    { code: '23514', constraint: 'closure_settlement_binding' },
  );
  await pool.query(
    `insert into member_closure_requests(member_id,requested_by,binding_state,resolved_key_id,settlement_key_id)
     values($1,'fixture','present',$2,$2)`,
    [member, key],
  );
});

test('resource catalog preserves 64-bit counts, version namespace and a single job lease', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const {
    rows: [cache],
  } = await pool.query(
    'select namespace,catalog_version from resource_library_cache_state where theater=$$zh$$',
  );
  assert.match(cache.namespace, /^[0-9a-f-]{36}$/);
  assert.equal(cache.catalog_version, '2');
  await pool.query("insert into resource_library_channels(theater,id) values($$zh$$,'chan-test')");
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,view_count,duration_seconds,metadata) values($$zh$$,'vid-test','chan-test','ai_animation','import',now(),18446744073709551615,3600,'{\"durationSeconds\":3600}')",
  );
  assert.equal(
    (await pool.query('select view_count from resource_library_videos')).rows[0].view_count,
    '18446744073709551615',
  );
  await assert.rejects(
    pool.query(
      "insert into resource_library_jobs(theater,kind,state) values($$zh$$,'sync','running')",
    ),
    { code: '23514' },
  );
});

test('two collectors cannot own one job or finalize after lease recovery', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const { claimJob, finishJob } = await import('../../src/modules/resources/jobs.ts');
  await pool.query("insert into resource_library_jobs(theater,kind) values($$zh$$,'discovery')");
  const acquisitions = await Promise.all([claimJob(db), claimJob(db)]);
  const owned = acquisitions.filter(Boolean);
  assert.equal(owned.length, 1);
  const first = owned[0];
  await pool.query(
    "update resource_library_jobs set lease_until=now()-interval '1 second' where id=$1",
    [first.id],
  );
  assert.equal(await finishJob(db, first, {}), false);
  const next = await claimJob(db);
  assert.equal(next.id, first.id);
  assert.notEqual(next.leaseOwner, first.leaseOwner);
  assert.equal(await finishJob(db, first, {}), false);
  assert.equal(await finishJob(db, next, { added: 2 }), true);
  assert.equal(await claimJob(db), null);
  const state = (await pool.query('select state, counts from resource_library_jobs')).rows[0];
  assert.deepEqual(state, { state: 'succeeded', counts: { added: 2 } });
});

test('0007 retains paid usage, retires unknown requests and preserves manual curation', async (t) => {
  const { pool, db } = await testDatabase(t);
  await migrateThrough(t, db, 6);
  await pool.query("insert into resource_library_channels(id) values('channel')");
  await pool.query(
    "insert into resource_library_videos(id,channel_id,published_at,genre,source,state,curated_title,duration_seconds) values('story','channel',now(),'novel','import','published','old',null),('film','channel',now(),'live_action','import','unpublished','manual',3600)",
  );
  await pool.query("insert into resource_library_observations values('story',now(),35)");
  await pool.query(
    "insert into resource_library_jobs(kind,state,lease_owner,lease_until,cursor) values('discovery','running',gen_random_uuid(),now()+interval '1 minute',$1)",
    [{ requestTicket: { method: 'search', params: { q: 'old' } } }],
  );
  await pool.query("insert into resource_library_quota values(current_date,'search',16)");
  const { resourceSchemas } =
    await import('../../packages/business-contracts/src/resource-library-v1.ts');
  const item = JSON.parse(
    await readFile('contracts/fixtures/resource-library-cache-v1.json', 'utf8'),
  ).page.data.items[0];
  const video = resourceSchemas.Video.strip().parse(item);
  const channel = {
    id: video.channelId,
    title: video.channelTitle,
    description: '',
    thumbnail: null,
    url: 'https://www.youtube.com/channel/' + video.channelId,
    subscriberCount: null,
    videoCount: null,
    fetchedAt: video.fetchedAt,
  };
  const historicalMatch = {
    ruleId: 'novel',
    ruleName: '小说推文',
    genre: 'novel',
    terms: ['小说'],
  };
  const retainedMatch = {
    ruleId: 'short-drama',
    ruleName: '短剧',
    genre: 'live_action',
    terms: ['短剧'],
  };
  const snapshot = {
    preview: {
      source: 'youtube',
      channel,
      items: [{ video, lanes: ['latest'], matches: [historicalMatch, retainedMatch] }],
    },
  };
  const {
    rows: [history],
  } = await pool.query(
    "insert into resource_library_jobs(kind,state,cursor) values('import','succeeded',$1) returning id",
    [snapshot],
  );

  await migrateThrough(t, db, 12);
  const [beforeUpgrade] = (
    await pool.query("select rules from resource_library_settings where theater='en'")
  ).rows;
  assert.deepEqual(
    beforeUpgrade.rules.filter((r) => r.enabled).map((r) => r.genre),
    ['live_action'],
  );
  await migrate(db, { migrationsFolder });
  const read = async (sql) => (await pool.query(sql)).rows;
  assert.deepEqual(
    await read('select id,theater,state,curated_title from resource_library_videos'),
    [{ id: 'film', theater: 'zh', state: 'unpublished', curated_title: 'manual' }],
  );
  assert.deepEqual(await read('select * from resource_library_observations'), []);
  const [old] = await read("select * from resource_library_jobs where state='cancelled'");
  const { readResourceAdmin } = await import('../../src/modules/resources/admin-read.ts');
  const detail = await readResourceAdmin(db, 'staging', true, 'jobs', {
    theater: 'zh',
    jobId: history.id,
    includeContext: '1',
  });
  assert.deepEqual(detail.envelope.data.items[0].preview.items[0].matches, [retainedMatch]);
  assert.deepEqual(
    (await pool.query('select cursor from resource_library_jobs where id=$1', [history.id])).rows[0]
      .cursor,
    snapshot,
  );
  assert.equal(old.state, 'cancelled');
  assert.equal(old.lease_owner, null);
  assert.equal(old.cursor.retiredRequestTicket.method, 'search');
  assert.equal(old.cursor.requestTicket, undefined);
  assert.deepEqual(await read('select scope,used from resource_library_quota'), [
    { scope: 'zh', used: 16 },
  ]);
  const [en] = await read("select config,rules from resource_library_settings where theater='en'");
  assert.equal(en.config.enabled, false);
  assert.equal(en.config.reviewMode, 'manual');
  assert.deepEqual(
    en.rules.filter((r) => r.enabled).map((r) => r.genre),
    ['ai_animation', 'animation', 'live_action'],
  );
  await assert.rejects(pool.query("insert into resource_library_channels(id) values('missing')"), {
    code: '23502',
  });
});

test('0009 retires short videos in every state and preserves evidence, quota and the long catalog', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrateThrough(t, db, 8);
  const [card] = (
    await pool.query("insert into cards(digest,days) values('duration-floor-card',30) returning id")
  ).rows;
  await pool.query(
    "insert into members(email,review_state,card_id) values('duration-floor@example.test','approved',$1)",
    [card.id],
  );
  await pool.query(
    "insert into resource_library_channels(theater,id) values('zh','source'),('en','source')",
  );
  await pool.query(`insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,state,duration_seconds,metadata,revision)
    values ('zh','below','source','live_action','import',now(),'published',2399,'{}',5),
      ('en','below','source','live_action','import',now(),'published',2401,'{"durationSeconds":2401}',1),
      ('en','boundary','source','live_action','import',now(),'candidate',2400,'{}',1),
      ('zh','unknown','source','live_action','import',now(),'unpublished',null,'{}',1),
      ('zh','rejected','source','live_action','import',now(),'rejected',300,'{}',1),
      ('en','live','source','live_action','import',now(),'published',3600,'{"eligibility":{"live":true}}',1),
      ('en','shorts','source','live_action','import',now(),'rejected',3600,'{"_shorts":true}',1)`);
  const hash = "encode(sha256(convert_to('resource-library:youtube:below','UTF8')),'hex')";
  await pool.query(
    "insert into resource_library_observations(theater,video_id,observed_at,view_count) values('zh','below',now(),18446744073709551615)",
  );
  await pool.query(
    "insert into resource_library_decisions(theater,resource_hash,state) values('zh'," +
      hash +
      ",'published')",
  );
  await pool.query(
    "insert into resource_library_removals(theater,kind,resource_hash,prior_revision,prior_state) values('zh','video'," +
      hash +
      ",3,'candidate')",
  );
  await pool.query(
    "insert into resource_library_quota (scope,day,bucket,used) values('zh',current_date,'data',7)",
  );
  await pool.query(
    "insert into resource_library_search_cache(theater,cache_key,expires_at) values('zh','old',now())",
  );
  await pool.query(
    "insert into resource_library_jobs(theater,kind,cursor) values('zh','discovery',$1)",
    [{ pageToken: 'old' }],
  );
  await pool.query('update resource_library_settings set discovery_state = $1', [
    { queries: { one: { since: 1, pageToken: 'old' } } },
  ]);
  const read = async (statement) => (await pool.query(statement)).rows;
  const snapshot = () =>
    Promise.all(
      ['members', 'cards', 'resource_library_channels', 'resource_library_quota'].map((table) =>
        read('select * from ' + table),
      ),
    );
  const before = await snapshot();
  const versions = () =>
    read('select catalog_version from resource_library_cache_state order by theater');
  const previous = await versions();
  await migrateThrough(t, db, 9);
  await migrateThrough(t, db, 9);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(
    await versions(),
    previous.map(({ catalog_version }) => ({
      catalog_version: String(BigInt(catalog_version) + 1n),
    })),
  );
  assert.deepEqual(await read('select theater,id,duration_seconds from resource_library_videos'), [
    { theater: 'en', id: 'below', duration_seconds: 2401 },
  ]);
  assert.equal((await read('select * from resource_library_observations')).length, 0);
  assert.equal((await read('select * from resource_library_decisions')).length, 0);
  assert.equal((await read('select * from resource_library_search_cache')).length, 0);
  assert.deepEqual(await read('select state,cursor,error_code from resource_library_jobs'), [
    { state: 'cancelled', cursor: {}, error_code: 'RESOURCE_POLICY_CHANGED' },
  ]);
  assert.deepEqual(
    await read(
      "select discovery_state->'queries'->'one' as resume from resource_library_settings order by theater",
    ),
    [{ resume: { since: 1 } }, { resume: { since: 1 } }],
  );
  const receipts = await read(
    'select prior_state,prior_revision,policy_reason,decision,observations,recheck_at from resource_library_removals',
  );
  assert.equal(receipts.length, 6);
  const archived = receipts.find((row) => row.decision);
  assert.equal(archived.prior_state, 'published');
  assert.equal(archived.prior_revision, '5');
  assert.equal(archived.decision.state, 'published');
  assert.equal(archived.observations[0].viewCount, '18446744073709551615');
  assert.equal(receipts.filter((row) => row.recheck_at === null).length, 3);
  for (const seconds of [null, 2400]) {
    await assert.rejects(
      pool.query('update resource_library_videos set duration_seconds=$1', [seconds]),
      { code: '23514', constraint: 'resource_video_duration_floor' },
    );
  }
  assert.equal((await read('select * from drizzle.__drizzle_migrations')).length, 10);
});

test('0010 adds durable certificate requests to an existing 0009 installation', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrateThrough(t, db, 9);
  assert.equal(
    (await pool.query("select to_regclass('public.certificate_operations') as name")).rows[0].name,
    null,
  );
  const before = (
    await pool.query(
      'select theater, catalog_version from resource_library_cache_state order by theater',
    )
  ).rows;
  await migrateThrough(t, db, 10);
  await migrateThrough(t, db, 10);
  assert.equal(
    (await pool.query('select count(*)::int as count from certificate_operations')).rows[0].count,
    0,
  );
  assert.deepEqual(
    (
      await pool.query(
        'select theater, catalog_version from resource_library_cache_state order by theater',
      )
    ).rows,
    before,
  );
});

test('0012 upgrades job history without losing cursors and rejects outdated or drifted migrations', async (t) => {
  const { requireReady } = await import('../../src/db/readiness.ts');
  const { db, pool } = await testDatabase(t);
  for (const n of [8, 10]) {
    await migrateThrough(t, db, n);
    await assert.rejects(requireReady(db));
  }
  await migrateThrough(t, db, 11);
  await assert.rejects(requireReady(db), /DATABASE_MIGRATION_MISMATCH/);
  const before = await pool.query(`insert into resource_library_jobs(theater,kind,state,cursor)
    values ('zh','import','waiting_quota','{"verifications":{"0":{"id":"UCfixture"}}}') returning *`);
  await migrate(db, { migrationsFolder });
  await migrate(db, { migrationsFolder });
  await requireReady(db);
  assert.deepEqual((await pool.query('select * from resource_library_jobs')).rows, before.rows);
  const indexes = await pool.query(`select indexname,indexdef from pg_indexes
    where schemaname='public' and tablename='resource_library_jobs'
    and indexname in ('resource_job_history','resource_job_updated') order by indexname`);
  assert.equal(indexes.rowCount, 2);
  assert.match(indexes.rows[0].indexdef, /\(theater, kind, state, created_at DESC, id\)$/);
  assert.match(indexes.rows[1].indexdef, /\(theater, updated_at\)$/);
  await pool.query("update drizzle.__drizzle_migrations set hash='drift' where id=1");
  await assert.rejects(requireReady(db), /DATABASE_MIGRATION_MISMATCH/);
});

test('readiness checks 0010 and 0011 columns even with intact migration hashes', async (t) => {
  const { requireReady } = await import('../../src/db/readiness.ts');
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder });
  await requireReady(db);
  for (const [table, columns] of Object.entries({
    certificate_operations: ['requested_at', 'body', 'id'],
    super_admin: [
      'totp_secret',
      'totp_last_step',
      'totp_pending',
      'totp_pending_until',
      'recovery_hashes',
      'security_failures',
      'security_retry_at',
    ],
    members: ['desktop_version', 'desktop_seen_at'],
    orders: ['paid_at'],
    desktop_release_policy: ['current_id', 'revision', 'id'],
    desktop_releases: [
      'id',
      'version',
      'sha256',
      'size',
      'signature',
      'schema_min',
      'schema_max',
      'notes',
      'minimum_version',
      'created_at',
      'published_at',
      'withdrawn_at',
    ],
    admin_events: ['id', 'action', 'result', 'created_at'],
  })) {
    for (const column of columns) {
      await pool.query(`alter table ${table} rename column ${column} to missing_column`);
      await assert.rejects(
        requireReady(db),
        (error) => error.cause?.code === '42703',
        `${table}.${column}`,
      );
      await pool.query(`alter table ${table} rename column missing_column to ${column}`);
    }
  }
  await requireReady(db);
  await pool.query('drop index resource_job_updated');
  await assert.rejects(requireReady(db), /DATABASE_NOT_INITIALIZED/);
});

test('0013 preserves the first discovery across days and separates terminal deferrals from active review', async (t) => {
  const { pool, db } = await testDatabase(t);
  await migrateThrough(t, db, 12);
  const now = Date.now(),
    old = now - 86400000;
  for (const [state, events] of [
    ['succeeded', { wasolder001: old }],
    ['succeeded', { wasolder001: now, closed00001: now }],
    ['queued', { working0001: now }],
  ]) {
    await pool.query(
      "insert into resource_library_jobs(theater,kind,state,cursor) values('en','discovery',$1,$2)",
      [state, { discoveryEvents: events }],
    );
  }
  await migrate(db, { migrationsFolder });
  const { dailyCounts } = await import('../../src/modules/resources/daily-counts.ts');
  const report = await dailyCounts(
    db,
    { theater: 'en', config: { enabled: true }, discoveryState: {} },
    now,
    '2',
  );
  assert.equal(report.discovered, 2);
  assert.equal(report.overview.closedWithoutDecision, 1);
  assert.equal(report.overview.unresolved, 1);
});

test('0013 keeps operator searches, custom rules and explicit opt-outs intact', async (t) => {
  const { pool, db } = await testDatabase(t);
  await migrateThrough(t, db, 12);
  await pool.query(
    `update resource_library_settings set config=jsonb_set(config,'{queries}','["my search"]'),rules=jsonb_set(rules,'{2,include}','[["my rule"]]'),rules_revision=2,revision=7 where theater='en'`,
  );
  await migrate(db, { migrationsFolder });
  const {
    rows: [{ config, rules }],
  } = await pool.query("select config,rules from resource_library_settings where theater='en'");
  assert.deepEqual(config.queries, ['my search']);
  assert.deepEqual(rules[2].include, [['my rule']]);
  assert.deepEqual(
    rules.map((r) => r.enabled),
    [false, false, true],
  );
});

test('0014 upgrades 0013 with an intact legacy veto, frozen dates, budget and resumable review index', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrateThrough(t, db, 13);
  await pool.query(`insert into resource_library_decisions(theater,resource_hash,state) values('zh','legacy','rejected');
 insert into resource_library_quota(day,bucket,scope,used) values(current_date,'data','en',358);
 insert into resource_library_discoveries(theater,video_id,first_seen_at,excluded_revision) values('en','sample','2026-01-01T00:00:00Z',4);
 insert into resource_library_channels(theater,id,metadata,quiet_scans,backfill_pending) values('en','quiet','{}',4,false);
 insert into resource_library_jobs(theater,kind,state,cursor)
 select 'en','sync','succeeded',jsonb_build_object('publicationDecisions',jsonb_build_object('sample',
 jsonb_build_object('state','rejected','checkedAt','2026-01-02T00:00:00Z'))) from generate_series(1,66);`);
  await migrate(db, { migrationsFolder });
  const { indexReviewHistory } = await import('../../src/modules/resources/review-history.ts');
  assert.equal(await indexReviewHistory(db, 'en'), true);
  await pool.query(
    `update resource_library_discoveries set review_summary='{"checkedAt":"2026-01-03T00:00:00Z","state":"published"}' where video_id='sample'`,
  );
  assert.equal(await indexReviewHistory(db, 'en'), false);
  assert.equal(await indexReviewHistory(db, 'en'), false);
  assert.deepEqual(
    (
      await pool.query(
        `select first_seen_at,excluded_revision,review_summary->>'state' as state from resource_library_discoveries where video_id='sample'`,
      )
    ).rows,
    [
      {
        first_seen_at: new Date('2026-01-01T00:00:00Z'),
        excluded_revision: '4',
        state: 'published',
      },
    ],
  );
  assert.equal(
    (
      await pool.query(
        "select decision_origin from resource_library_decisions where resource_hash='legacy'",
      )
    ).rows[0].decision_origin,
    'legacy_unknown',
  );
  assert.equal(
    (await pool.query("select used from resource_library_quota where scope='en'")).rows[0].used,
    358,
  );
  assert.ok(
    (
      await pool.query(
        "select rule_rescan_revision from resource_library_channels where id='quiet'",
      )
    ).rows[0].rule_rescan_revision,
  );
  const { requireReady } = await import('../../src/db/readiness.ts');
  await requireReady(db);
  await pool.query(
    'alter table resource_library_discoveries drop constraint resource_library_discoveries_theater_video_id_pk',
  );
  await assert.rejects(requireReady(db), /DATABASE_NOT_INITIALIZED/);
});
