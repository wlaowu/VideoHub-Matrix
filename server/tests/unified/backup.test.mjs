import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'backup-script-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'archives');
  const status = path.join(root, 'last-success');
  await mkdir(dir);
  await writeFile(status, 'previous');
  async function mock(name, body) {
    await writeFile(path.join(root, name), '#!/bin/sh\nset -eu\n' + body + '\n', { mode: 0o700 });
  }
  await mock(
    'node',
    `echo dump >> calls
printf 'validated fixture' > "$3"
[ "$FAIL" != dump ]`,
  );
  await mock(
    'pg_restore',
    `echo "$1" >> calls
[ "$FAIL" != "$1" ]`,
  );
  await mock(
    'find',
    `if [ "$FAIL" = retention ] && [ "$3" = 1 ]; then exit 1; fi
exec /usr/bin/find "$@"`,
  );
  await mock(
    'date',
    `if [ "$2" = '+%Y%m%dT%H%M%SZ' ]; then echo 20250101T101500Z; else exec /usr/bin/date "$@"; fi`,
  );
  function run(days = '', failure = '', file = status) {
    const result = spawnSync('/bin/sh', [path.resolve('deploy/backup.sh')], {
      cwd: root,
      encoding: 'utf8',
      timeout: 5000,
      env: {
        PATH: root + ':/usr/bin:/bin',
        DATABASE_URL: 'postgresql://mock.invalid/fixture',
        YOUTUBE_BACKUP_DIR: dir,
        YOUTUBE_BACKUP_STATUS_FILE: file,
        YOUTUBE_BACKUP_KEEP_DAYS: days,
        FAIL: failure,
      },
    });
    assert.ifError(result.error);
    return result.status;
  }
  return {
    dir,
    root,
    run,
    status,
    marker: () => readFile(status, 'utf8'),
    files: () => readdir(dir),
  };
}

test('invalid retention and marker paths fail before dump or status changes', async (t) => {
  const { dir, root, run, marker, files } = await fixture(t);
  for (const days of ['0', '-1', '03', '3.1', '7x', '9'.repeat(24)]) assert.equal(run(days), 2);
  for (const status of ['relative', dir, path.join(dir, 'videohub-20250101T101500Z.dump')])
    assert.equal(run('', '', status), 2);
  assert.deepEqual(await files(), []);
  assert.deepEqual(
    (await readdir(root)).filter((x) => x === 'calls' || x.startsWith('last-success.')),
    [],
  );
  assert.equal(await marker(), 'previous');
});

test('failed dump, archive listing and decompression leave no scheduled or staged archives', async (t) => {
  const { root, run, marker, files } = await fixture(t);
  for (const failure of ['dump', '--list', '--file=/dev/null']) {
    assert.equal(run('', failure), 1);
    assert.equal(await marker(), 'previous');
    assert.deepEqual(await files(), []);
    assert.ok(!(await readdir(root)).some((x) => x.startsWith('last-success.')));
  }
  assert.equal(
    await readFile(path.join(root, 'calls'), 'utf8'),
    'dump\ndump\n--list\ndump\n--list\n--file=/dev/null\n',
  );
});

test('failed retention preserves previous success and a timestamp collision cannot replace a backup', async (t) => {
  const { dir, run, marker, files } = await fixture(t);
  assert.equal(run('7', 'retention'), 1);
  assert.equal(await marker(), 'previous');
  assert.deepEqual(await files(), ['videohub-20250101T101500Z.dump']);
  const saved = path.join(dir, (await files())[0]);
  await writeFile(saved, 'original');
  assert.equal(run(), 1);
  assert.equal(await readFile(saved, 'utf8'), 'original');
  assert.equal(await marker(), 'previous');
});

test('successful backup expires only scheduled files and atomically advances marker', async (t) => {
  const { dir, run, marker, files } = await fixture(t);
  for (const name of ['videohub-20200101T101500Z.dump', 'manual.dump']) {
    const file = path.join(dir, name);
    await writeFile(file, 'old');
    await utimes(file, new Date(0), new Date(0));
  }
  assert.equal(run('7'), 0);
  assert.deepEqual((await files()).sort(), ['manual.dump', 'videohub-20250101T101500Z.dump']);
  const timestamp = (await marker()).trim();
  assert.equal(new Date(timestamp).toISOString(), timestamp);
  assert.ok(Math.abs(Date.now() - Date.parse(timestamp)) < 60000);
});
