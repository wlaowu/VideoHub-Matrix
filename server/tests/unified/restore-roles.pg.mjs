import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { requireReady } from '../../src/db/readiness.ts';
import { backup } from '../../src/db/backup.ts';

test('owner restores an ACL-free archive and the separate runtime checks readiness and upserts discoveries', async (t) => {
  const maintenance = new pg.Client({ connectionString: process.env.YOUTUBE_TEST_DATABASE_URL });
  await maintenance.connect();
  const suffix = randomUUID().replaceAll('-', '');
  const owner = 'vb_owner_' + suffix,
    runtime = 'vb_runtime_' + suffix;
  // Cluster roles must outlive both disposable databases, including on assertion failures.
  t.after(async () => {
    await maintenance.end();
  });
  const clients = [];
  const databases = ['yt_test_src_' + suffix, 'yt_test_restore_' + suffix];
  const [source, target] = databases.map((name) => {
    const url = new URL(process.env.YOUTUBE_TEST_DATABASE_URL);
    url.pathname = '/' + name;
    return url.href;
  });
  const dir = await mkdtemp(path.join(tmpdir(), 'vb-roles-'));
  try {
    for (const name of databases) await maintenance.query('create database ' + name);
    const init = (await readFile('deploy/init.sql', 'utf8'))
      .replaceAll('vb_owner', owner)
      .replaceAll('vb_runtime', runtime);
    for (const url of [source, target]) {
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      clients.push(client);
      const ddl = url === source ? init : init.replace(/^CREATE ROLE .*$/gm, '');
      await client.query(
        ddl.replaceAll('DATABASE youtube', 'DATABASE ' + new URL(url).pathname.slice(1)),
      );
      await client.query('set role ' + owner);
    }
    const [a, b] = clients;
    await migrate(drizzle(a), { migrationsFolder: 'src/db/migrations' });
    await a.query(
      "insert into resource_library_discoveries(theater,video_id,first_seen_at) values('en','origin',now())",
    );
    const file = path.join(dir, 'backup.dump');
    await backup(source, file);
    const dest = new URL(target);
    await promisify(execFile)(
      'pg_restore',
      [
        '--exit-on-error',
        '--no-owner',
        '--no-acl',
        '--role',
        owner,
        '--dbname',
        dest.pathname.slice(1),
        file,
      ],
      {
        env: {
          ...process.env,
          PGUSER: decodeURIComponent(dest.username),
          PGHOST: dest.searchParams.get('host') || dest.hostname,
          PGPORT: dest.port,
          PGPASSWORD: decodeURIComponent(dest.password),
        },
      },
    );
    for (const client of [a, b]) {
      await client.query('set role ' + runtime);
      await requireReady(drizzle(client));
      await assert.rejects(
        client.query('select * from drizzle.__drizzle_migrations'),
        (e) => e.code === '42501',
      );
      await client.query('begin');
      const result = await client.query(
        "insert into resource_library_discoveries(theater,video_id,first_seen_at) values('en','origin',now()),('en','new',now()) on conflict(theater,video_id) do update set excluded_revision=1 returning excluded_revision",
      );
      assert.deepEqual(
        result.rows.map((r) => r.excluded_revision),
        ['1', null],
      );
      await client.query('rollback');
    }
  } finally {
    await Promise.all(clients.map((client) => client.end()));
    for (const name of databases) await maintenance.query('drop database if exists ' + name);
    await rm(dir, { recursive: true, force: true });
    await maintenance.query('drop role if exists ' + runtime + ', ' + owner);
  }
});
