import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createDatabase } from '../../src/db/client.ts';

export async function disposableDatabase(t, beforeDrop) {
  assert.ok(
    process.env.YOUTUBE_TEST_DATABASE_URL,
    'supply a PostgreSQL 17 test account with CREATEDB',
  );
  const url = new URL(process.env.YOUTUBE_TEST_DATABASE_URL);
  const maintenance = new pg.Client({ connectionString: url.href });
  await maintenance.connect();
  const name = 'yt_test_' + randomUUID().replaceAll('-', '');
  try {
    await maintenance.query('CREATE DATABASE ' + name);
  } catch (err) {
    await maintenance.end();
    throw err;
  }
  t.after(async () => {
    try {
      await beforeDrop?.();
      await maintenance.query('DROP DATABASE ' + name);
    } finally {
      await maintenance.end();
    }
  });
  url.pathname = '/' + name;
  return url.href;
}

export async function testDatabase(t) {
  let instance;
  const url = await disposableDatabase(t, () => instance?.pool.end());
  instance = createDatabase(url);
  return instance;
}
