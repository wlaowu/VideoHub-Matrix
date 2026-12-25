import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createApp } from '../../src/app.ts';
import { testDatabase } from './database.mjs';
import { resourceSchemas } from '../../packages/business-contracts/src/resource-library-v1.ts';

test('member catalog negotiates rolling leases and filters hidden resources and requires approved account and device', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const fixture = JSON.parse(
    await readFile('contracts/fixtures/resource-library-cache-v1.json', 'utf8'),
  ).page.data.items[0];
  const { catalogPublishedAt, expiresAt, firstIngestedAt, curatedTitle, genre, ...metadata } = {
    ...fixture,
    durationSeconds: 3600,
  };
  await pool.query(
    "update resource_library_settings set config=jsonb_set(config,'{enabled}','true')",
  );
  await pool.query('insert into resource_library_channels(theater,id) values($$zh$$,$1)', [
    metadata.channelId,
  ]);
  await pool.query(
    "insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,state,metadata,view_count,duration_seconds) values($$zh$$,$1,$2,$3,'import',now(),'published',$4,$5,3600)",
    [metadata.id, metadata.channelId, genre, metadata, metadata.viewCount],
  );
  const token = randomBytes(32).toString('base64url'),
    device = 'ab'.repeat(32);
  const {
    rows: [card],
  } = await pool.query(
    "insert into cards(digest,days,device,activated) values('fixture',30,$1,now()) returning id",
    [device],
  );
  const {
    rows: [member],
  } = await pool.query(
    "insert into members(email,card_id,review_state) values('read@example.test',$1,'approved') returning id",
    [card.id],
  );
  await pool.query(
    "insert into account_sessions(digest,member_id,expires) values($1,$2,now()+interval '30 minutes')",
    [createHash('sha256').update(token).digest('hex'), member.id],
  );
  const origin = 'http://127.0.0.1:8230';
  const app = createApp({ db, origin, csrfSecret: Buffer.alloc(32, 4) });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const { request } = await import('node:http');
  const read = (grant, body = { kind: 'videos', page: '1', pageSize: '20' }, rolling = false) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: app.address().port,
          path: '/api/youtube/v1/resources',
          method: 'POST',
          headers: {
            host: new URL(origin).host,
            authorization: 'Bearer ' + grant,
            ...(rolling ? { 'X-VideoHub-Catalog-Lease': 'rolling-v1' } : {}),
            'content-type': 'application/json',
          },
        },
        async (res) => {
          const chunks = [];
          for await (const c of res) chunks.push(c);
          resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks)) });
        },
      );
      req.once('error', reject);
      req.end(JSON.stringify({ theater: 'zh', ...body }));
    });
  assert.equal((await read('invalid')).status, 401);
  assert.equal((await read(token)).status, 403);
  await pool.query('update account_sessions set device_public_key=$1 where member_id=$2', [
    device,
    member.id,
  ]);
  for (const theater of [undefined, 'de', 'global']) {
    assert.equal((await read(token, { kind: 'summary', theater })).status, 400);
  }
  const result = await read(token);
  assert.equal(result.status, 200);
  const page = resourceSchemas.PublicCatalogVideos.parse(result.body);
  assert.equal(page.data.total, 1);
  assert.equal(page.data.items[0].title, metadata.title);
  const summary = await read(token, { kind: 'summary' });
  assert.equal(resourceSchemas.PublicSummary.parse(summary.body).data.counts.total, '1');
  await pool.query('update resource_library_videos set catalog_published_at=now()');
  await pool.query(
    "insert into resource_library_observations(theater,video_id,observed_at,view_count) values($$zh$$,$1,now()-interval '3 hours',9007199254740993),($$zh$$,$1,now()-interval '1 hour',9007199254741000)",
    [metadata.id],
  );
  for (const board of ['latest', 'views', 'growth7d']) {
    const ranked = await read(token, { kind: 'discovery', board });
    assert.equal(ranked.status, 200);
    const result = resourceSchemas.PublicDiscoveryPage.parse(ranked.body);
    assert.equal(result.data.total, 1);
    assert.equal(result.discovery.metrics[0].growth, '7');
    assert.equal(result.discovery.metrics[0].rank, 1);
    assert.equal(result.data.items[0].id, metadata.id);
    assert.ok(Date.parse(result.authorizationValidUntil) <= Date.now() + 1800000);
    const staleCheck = await read(token, {
      kind: 'discoveryCheck',
      board,
      namespace: 'v1:' + '0'.repeat(64),
      pageVersion: result.pageVersion,
      observedIds: metadata.id,
    });
    assert.equal(staleCheck.status, 200);
    assert.equal(resourceSchemas.PublicDiscoveryCheck.parse(staleCheck.body).changed, true);
  }
  // Same video ID in en theater has isolated cachePage namespace & literal ILIKE search
  await pool.query('insert into resource_library_channels(theater,id) values($$en$$,$1)', [
    metadata.channelId,
  ]);
  await pool.query(
    `insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,state,search_text,metadata,view_count,duration_seconds)
     values ($$en$$,$1,$2,$3,'import',now(),'published','starting 100%_episode',$4,$5,3600)`,
    [
      metadata.id,
      metadata.channelId,
      genre,
      { ...metadata, title: 'Starting Over 100%_Episode | Star', channelTitle: 'Star' },
      metadata.viewCount,
    ],
  );
  const zhCache = resourceSchemas.PublicCachePage.parse(
    (await read(token, { kind: 'cachePage' })).body,
  );
  const enCache = resourceSchemas.PublicCachePage.parse(
    (await read(token, { theater: 'en', kind: 'cachePage' })).body,
  );
  assert.notEqual(zhCache.namespace, enCache.namespace);
  assert.equal(enCache.data.items[0].title, 'Starting Over 100%_Episode');
  assert.equal(
    (await read(token, { theater: 'en', kind: 'videos', q: '100%_' })).body.data.total,
    1,
  );
  assert.equal(
    (await read(token, { theater: 'en', kind: 'videos', q: '100%x' })).body.data.total,
    0,
  );
  await pool.query("update resource_library_channels set state='hidden'");
  assert.equal((await read(token)).body.data.total, 0);
  await pool.query("update resource_library_channels set state='active'");
  await pool.query("update resource_library_videos set created_at=now()-interval '8 days'");
  assert.equal((await read(token)).body.data.total, 0);
  const current = (body) => read(token, body, true);
  const old = resourceSchemas.PublicCachePage.parse((await current({ kind: 'cachePage' })).body);
  assert.equal(old.data.total, 1);
  assert.ok(
    Date.parse(old.serverTime) - Date.parse(old.data.items[0].firstIngestedAt) >= 8 * 86400000,
  );
  assert.equal(Date.parse(old.data.items[0].expiresAt) - Date.parse(old.serverTime), 300000);
  assert.equal((await current({ kind: 'summary' })).body.data.counts.total, '1');
  assert.equal((await current({ kind: 'discovery', board: 'latest' })).body.data.total, 1);
  assert.equal((await current({ kind: 'video', videoId: metadata.id })).status, 200);
  const probe = {
    kind: 'cacheCheck',
    namespace: old.namespace,
    pageVersion: old.pageVersion,
    observedIds: metadata.id,
  };
  assert.equal((await current(probe)).body.changed, false);
  for (const statement of [
    "update resource_library_channels set state='hidden'",
    "update resource_library_videos set state='unpublished'",
    'update resource_library_videos set available=false',
  ]) {
    await pool.query(statement);
    assert.equal((await current()).body.data.total, 0);
    assert.deepEqual((await current(probe)).body.unavailableIds, [metadata.id]);
    assert.equal((await current({ kind: 'video', videoId: metadata.id })).status, 404);
    await pool.query(
      "update resource_library_channels set state='active';update resource_library_videos set state='published',available=true",
    );
  }
  await pool.query("update members set review_state='rejected'");
  assert.equal((await current()).status, 403);
  assert.equal((await read(token)).status, 403);
  await pool.query("update members set review_state='approved'");
  await pool.query('update cards set enabled=false');
  assert.equal((await read(token)).status, 403);
});
