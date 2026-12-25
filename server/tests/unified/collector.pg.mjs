import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { applyCommand } from '../../src/modules/resources/commands.ts';

test('credential probe runs outside PG transaction and fences a key replaced while YouTube is responding', async (t) => {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const vault = Buffer.alloc(32, 5),
    profile = 'staging';
  const run = (action, data) =>
    applyCommand(
      db,
      { theater: 'global', requestId: randomUUID(), reason: 'fixture setup', action, ...data },
      profile,
      vault,
    );
  const first = 'fixture-key-0123456789012345',
    second = 'second-key-0123456789012345';
  await run('credential.save', { apiKey: first });
  const { resourceProbe } = await import('../../src/modules/resources/collector.ts');
  const sample = { videoId: 'RK000000000' };
  const task = await run('test', sample);
  const upstream = async (url) => {
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(url.pathname, '/youtube/v3/videos');
    assert.equal(url.searchParams.get('id'), sample.videoId);
    await run('credential.save', { apiKey: second });
    return Response.json({ kind: 'youtube#videoListResponse', items: [] });
  };
  await resourceProbe(db, vault, upstream);
  assert.equal(
    (
      await pool.query('select state from resource_library_jobs where id=$1', [
        task.data.resourceId,
      ])
    ).rows[0].state,
    'cancelled',
  );
  assert.equal(
    (await pool.query('select verified_at from resource_library_connection')).rows[0].verified_at,
    null,
  );
  const newer = await run('test', sample);
  await resourceProbe(db, vault, async (url) => {
    assert.equal(url.searchParams.get('key'), second);
    return Response.json({
      kind: 'youtube#videoListResponse',
      pageInfo: { totalResults: 0, resultsPerPage: 50 },
    });
  });
  assert.equal(
    (
      await pool.query('select state from resource_library_jobs where id=$1', [
        newer.data.resourceId,
      ])
    ).rows[0].state,
    'succeeded',
  );
  assert.ok(
    (await pool.query('select verified_at from resource_library_connection')).rows[0].verified_at,
  );
  assert.equal(
    (await pool.query("select used from resource_library_quota where bucket='data'")).rows[0].used,
    2,
  );
});
