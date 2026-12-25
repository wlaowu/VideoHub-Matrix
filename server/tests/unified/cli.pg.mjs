import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mkdtemp, cp, rm, readFile, readdir, stat, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { disposableDatabase } from './database.mjs';

test('bundled offline CLI initializes, backs up and restores an isolated PostgreSQL 17 database', async (t) => {
  const source = await disposableDatabase(t),
    target = await disposableDatabase(t);
  const dir = await mkdtemp(path.join(tmpdir(), 'youtube-bundle-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const file of ['server.mjs', 'cli.mjs', 'db'])
    await cp(path.join('dist', file), path.join(dir, file), { recursive: true });
  const run = (command, args, env = {}, input = '') =>
    new Promise((resolve, reject) => {
      const p = spawn(command, args, {
        cwd: dir,
        env: { ...process.env, ...env },
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      let error = '';
      p.stderr.on('data', (b) => {
        error += b;
      });
      p.once('error', reject);
      p.once('close', (code) =>
        code === 0
          ? resolve()
          : reject(
              new Error(
                command +
                  ' failed: ' +
                  error.replaceAll(source, '[database]').replaceAll(target, '[database]'),
              ),
            ),
      );
      p.stdin.on('error', () => {});
      p.stdin.end(input);
    });
  const cli = (args, input) =>
    run(process.execPath, ['cli.mjs', ...args], { DATABASE_URL: source }, input);
  await Promise.all([cli(['migrate']), cli(['migrate'])]);
  await cli(['bootstrap-admin'], 'fixture-password\n');
  const original = new pg.Client({ connectionString: source });
  await original.connect();
  try {
    await original.query(
      "insert into resource_library_channels(theater,id,metadata) values('en','archive-channel',$1)",
      [{ title: 'Archive sample', description: 'A new adventure.' }],
    );
    await original.query(
      "insert into resource_library_videos(theater,id,channel_id,state,genre,source,published_at,duration_seconds,metadata) values('en','archive-video','archive-channel','published','animation','import',now(),3600,'{\"durationSeconds\":3600}')",
    );
    await original.query(
      "insert into resource_library_removals(theater,kind,resource_hash,prior_revision,prior_state,policy_reason) values('en','video','archive-exclusion',1,'candidate','too_short')",
    );
  } finally {
    await original.end();
  }
  await mkdir(path.join(dir, 'dist'));
  await cp(path.join(dir, 'cli.mjs'), path.join(dir, 'dist/cli.mjs'));
  const marker = path.join(dir, 'last-success');
  await run('sh', [path.resolve('deploy/backup.sh')], {
    DATABASE_URL: source,
    YOUTUBE_BACKUP_DIR: dir,
    YOUTUBE_BACKUP_STATUS_FILE: marker,
  });
  const saved = (await readdir(dir)).find((file) => /^videohub-.*\.dump$/.test(file));
  assert.ok(saved);
  assert.equal((await stat(path.join(dir, saved))).mode & 0o777, 0o600);
  assert.ok(Date.now() - Date.parse((await readFile(marker, 'utf8')).trim()) < 60000);
  await cli(['backup', 'snapshot.dump']);
  await assert.rejects(cli(['backup', 'snapshot.dump']));
  assert.equal(
    (await readFile(path.join(dir, 'snapshot.dump'))).subarray(0, 5).toString(),
    'PGDMP',
  );
  const dest = new URL(target);
  await run(
    'pg_restore',
    [
      '--exit-on-error',
      '--no-owner',
      '--no-acl',
      '--dbname',
      dest.pathname.slice(1),
      'snapshot.dump',
    ],
    {
      PGUSER: decodeURIComponent(dest.username),
      PGHOST: dest.searchParams.get('host') || dest.hostname,
      PGPORT: dest.port,
      PGPASSWORD: decodeURIComponent(dest.password),
    },
  );
  const client = new pg.Client({ connectionString: target });
  await client.connect();
  try {
    assert.equal((await client.query('select count(*)::int as n from super_admin')).rows[0].n, 1);
    assert.deepEqual(
      (await client.query("select to_regclass('public.channel_references') as reference_table"))
        .rows,
      [{ reference_table: null }],
    );
    assert.deepEqual(
      (
        await client.query(
          'select c.theater, v.genre, c.metadata from resource_library_channels c join resource_library_videos v on (v.theater, v.channel_id) = (c.theater, c.id)',
        )
      ).rows,
      [
        {
          theater: 'en',
          genre: 'animation',
          metadata: { title: 'Archive sample', description: 'A new adventure.' },
        },
      ],
    );
    assert.deepEqual(
      (await client.query('select theater,policy_reason,recheck_at from resource_library_removals'))
        .rows,
      [{ theater: 'en', policy_reason: 'too_short', recheck_at: null }],
    );
  } finally {
    await client.end();
  }
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: dir,
    env: {
      ...process.env,
      PORT: String(port),
      YOUTUBE_ORIGIN: origin,
      YOUTUBE_CSRF_SECRET: 'cd'.repeat(32),
      DATABASE_URL: target,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(server, 'exit');
  try {
    const ready = await Promise.race([
      once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) }).then(([line]) =>
        String(line),
      ),
      exited.then(() => 'exited'),
    ]);
    assert.match(ready, /VIDEOBUDDY_YOUTUBE_READY/);
    assert.equal((await fetch(origin + '/health')).status, 200);
    assert.equal((await fetch(origin + '/ready')).status, 200);
    const login = await fetch(origin + '/admin-api/auth/login', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'fixture-password' }),
    });
    assert.equal(login.status, 200);
    assert.ok((await login.json()).csrf);
  } finally {
    if (server.exitCode === null) server.kill('SIGTERM');
    await exited;
  }
});
