import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  symlink,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { bootstrapAdmin, login, logout } from '../../src/modules/auth/admin.ts';
import { desktopReleases } from '../../src/modules/releases/index.ts';
import { testDatabase } from './database.mjs';
import { releaseFixture } from './release-support.mjs';

async function setup(t) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const { releases, artifact } = await releaseFixture(t);
  const password = 'release fixture password';
  await bootstrapAdmin(db, password);
  const token = await login(db, password);
  const api = desktopReleases(db, 'https://example.test', releases);
  const path = (name) => join(releases.directory, name);
  function upload(a, chunks = [a.bytes]) {
    const req = Readable.from(chunks);
    req.headers = {
      'content-type': 'application/octet-stream',
      'content-length': String(a.bytes.length),
      'x-release-metadata': Buffer.from(JSON.stringify(a.metadata)).toString('base64'),
    };
    return api.upload(req, token);
  }
  return { db, pool, api, token, artifact, upload, path, files: () => readdir(releases.directory) };
}

const name = (a) => a.metadata.sha256 + '.exe';
const old = new Date('2020-01-01');
async function stale(path) {
  await writeFile(path, 'stale');
  await utimes(path, old, old);
}

test('interrupted stream and revoked session leave no installer or temporary file', async (t) => {
  const { db, token, artifact, upload, files } = await setup(t);
  const a = artifact('2.2.0');
  async function* interrupted() {
    yield a.bytes.subarray(0, 10);
    throw new Error('connection reset');
  }
  await assert.rejects(upload(a, interrupted()), /connection reset/);
  assert.deepEqual(await files(), []);
  async function* revoked() {
    yield a.bytes;
    await logout(db, token);
  }
  await assert.rejects(upload(a, revoked()), { status: 401 });
  assert.deepEqual(await files(), []);
});

test('session is checked again after linking and failed writes remove only owned links', async (t) => {
  const { db, token, artifact, upload, files, path } = await setup(t);
  const a = artifact('2.2.1');
  const transaction = db.transaction.bind(db);
  t.mock.method(
    db,
    'transaction',
    async (...args) => {
      assert.deepEqual(await readFile(path(name(a))), a.bytes);
      await logout(db, token);
      return transaction(...args);
    },
    { times: 1 },
  );
  await assert.rejects(upload(a), { status: 401 });
  assert.deepEqual(await files(), []);
});

test('rollback protects existing files, including restored drafts and symlinks', async (t) => {
  const { db, artifact, upload, files, path } = await setup(t);
  const a = artifact('2.2.2');
  const fail = () =>
    t.mock.method(
      db,
      'transaction',
      async () => {
        throw new Error('failed write');
      },
      { times: 1 },
    );
  fail();
  await assert.rejects(upload(a), /failed write/);
  assert.deepEqual(await files(), []);
  await writeFile(path(name(a)), a.bytes);
  fail();
  await assert.rejects(upload(a), /failed write/);
  assert.deepEqual(await readFile(path(name(a))), a.bytes);
  await upload(a);
  await unlink(path(name(a)));
  fail();
  await assert.rejects(upload(a), /failed write/);
  assert.deepEqual(await readFile(path(name(a))), a.bytes);
  const b = artifact('2.2.3');
  await writeFile(path('target'), b.bytes);
  await symlink('target', path(name(b)));
  await assert.rejects(upload(b), { code: 'ELOOP' });
  assert.ok((await lstat(path(name(b)))).isSymbolicLink());
  assert.deepEqual(await readFile(path('target')), b.bytes);
});

test('a late commit blocks a rival upload and cleanup, lost acknowledgement preserves the file', async (t) => {
  const { db, api, artifact, upload, path, files } = await setup(t);
  const a = artifact('2.3.0');
  const transaction = db.transaction.bind(db);
  const pending = Promise.withResolvers();
  const finish = Promise.withResolvers();
  t.mock.method(
    db,
    'transaction',
    async (work) => {
      await transaction(async (tx) => {
        await work(tx);
        pending.resolve();
        await finish.promise;
      });
      throw new Error('commit acknowledgement lost');
    },
    { times: 1 },
  );
  const result = assert.rejects(upload(a), /acknowledgement lost/);
  await pending.promise;
  try {
    await utimes(path(name(a)), old, old);
    await assert.rejects(upload(artifact('2.3.1')), { status: 409, message: 'UPLOAD_BUSY' });
    assert.deepEqual((await api.list()).items, []);
    assert.deepEqual(await readFile(path(name(a))), a.bytes);
  } finally {
    finish.resolve();
    await result;
  }
  assert.deepEqual(await files(), [name(a)]);
  assert.equal((await api.list()).items[0].state, 'draft');
  await upload(a);
});

test('cleanup protects every release state, recent files, lookalikes, directories and symlinks', async (t) => {
  const { api, pool, path, files } = await setup(t);
  const hash = (n) => n.toString(16).padStart(64, '0');
  const exe = (n) => hash(n) + '.exe';
  await pool.query(`
    insert into desktop_releases(version,sha256,size,signature,schema_min,schema_max,published_at,withdrawn_at,minimum_version)
    select '2.0.'||i, lpad(to_hex(i),64,'0'), 5, 'test', 0, 1,
      case when i <> 1 then now() end, case when i=2 then now() end,
      case when i <> 1 then '0.0.0' end from generate_series(1,4) i;
    update desktop_release_policy set current_id=(select id from desktop_releases where version='2.0.4')
  `);
  const temp = '.upload-' + randomUUID();
  const keep = [
    exe(1),
    exe(2),
    exe(3),
    exe(4),
    exe(5) + '.bak',
    hash(6) + '.EXE',
    'A'.repeat(64) + '.exe',
    '.upload-unknown',
    temp + 'x',
    '.upload-00000000-0000-0000-0000-000000000000',
    'other',
  ];
  for (const entry of keep) await stale(path(entry));
  await mkdir(path(exe(7)));
  await utimes(path(exe(7)), old, old);
  await symlink('other', path(exe(8)));
  await writeFile(path(exe(9)), 'recent');
  const fresh = '.upload-' + randomUUID();
  await writeFile(path(fresh), 'recent');
  await stale(path(exe(10)));
  await stale(path(temp));
  assert.deepEqual((await api.list()).items.map((r) => r.state).sort(), [
    'current',
    'draft',
    'history',
    'withdrawn',
  ]);
  assert.deepEqual((await files()).sort(), [...keep, exe(7), exe(8), exe(9), fresh].sort());
  assert.ok((await lstat(path(exe(8)))).isSymbolicLink());
  await stale(path(exe(11)));
  await api.list();
  assert.equal(await readFile(path(exe(11)), 'utf8'), 'stale');
});

test('cleanup is bounded, continues its scan, and blocks uploads while checking references', async (t) => {
  const { api, db, artifact, upload, path, files } = await setup(t);
  for (let i = 0; i < 40; i++) await stale(path('.upload-' + randomUUID()));
  const transaction = db.transaction.bind(db);
  t.mock.method(
    db,
    'transaction',
    async (...args) => {
      await assert.rejects(upload(artifact('3.0.0')), { message: 'UPLOAD_BUSY' });
      return transaction(...args);
    },
    { times: 1 },
  );
  await api.list();
  assert.equal((await files()).length, 8);
  await api.list();
  assert.equal((await files()).length, 8);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 3600_001);
  await api.list();
  assert.deepEqual(await files(), []);
});

test('late version collision rolls back only the losing installer', async (t) => {
  const { pool, artifact, upload, files, api } = await setup(t);
  const a = artifact('3.1.0');
  const b = artifact('3.1.0');
  async function* race() {
    yield a.bytes;
    await pool.query(
      `insert into desktop_releases(version,sha256,size,signature,schema_min,schema_max)
      values ($1,$2,$3,$4,0,99)`,
      [b.metadata.version, b.metadata.sha256, b.bytes.length, b.metadata.signature],
    );
  }
  await assert.rejects(upload(a, race()), { status: 409, message: 'RELEASE_CHANGED' });
  assert.deepEqual(await files(), []);
  assert.equal((await api.list()).items[0].sha256, b.metadata.sha256);
  await upload(b);
  assert.deepEqual(await files(), [name(b)]);
});

test('a lost connection before the database finishes COMMIT cannot race reconciliation', async (t) => {
  const { db, api, artifact, upload, path, files } = await setup(t);
  const a = artifact('3.2.0');
  const transaction = db.transaction.bind(db);
  const pending = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let late;
  t.mock.method(
    db,
    'transaction',
    async (work) => {
      late = transaction(async (tx) => {
        await work(tx);
        pending.resolve();
        await finish.promise;
      });
      late.catch(pending.reject);
      await pending.promise;
      throw new Error('connection lost');
    },
    { times: 1 },
  );
  try {
    await assert.rejects(upload(a), /connection lost/);
    assert.deepEqual(await files(), [name(a)]);
    await utimes(path(name(a)), old, old);
    assert.deepEqual((await api.list()).items, []);
    assert.deepEqual(await readFile(path(name(a))), a.bytes);
  } finally {
    finish.resolve();
    await late;
  }
  assert.equal((await api.list()).items[0].sha256, a.metadata.sha256);
});

test('streaming excludes uploads and cleanup, revocation is checked before touching the target', async (t) => {
  const { db, token, api, artifact, upload, path, files } = await setup(t);
  const a = artifact('3.3.0');
  const orphan = '.upload-' + randomUUID();
  await stale(path(orphan));
  // Opening this target before checking the session would raise ELOOP.
  await symlink(orphan, path(name(a)));
  async function* slow() {
    yield a.bytes.subarray(0, 2);
    await assert.rejects(upload(a), { message: 'UPLOAD_BUSY' });
    assert.deepEqual((await api.list()).items, []);
    assert.equal(await readFile(path(orphan), 'utf8'), 'stale');
    await logout(db, token);
    yield a.bytes.subarray(2);
  }
  await assert.rejects(upload(a, slow()), { status: 401 });
  assert.deepEqual((await files()).sort(), [orphan, name(a)].sort());
  await api.list();
  assert.deepEqual(await files(), [name(a)]);
});

test('cleanup rechecks identity after the scan and keeps files when references cannot be read', async (t) => {
  const { db, api, path, files } = await setup(t);
  const a = 'a'.repeat(64) + '.exe';
  const b = 'b'.repeat(64) + '.exe';
  await stale(path(a));
  await stale(path(b));
  t.mock.method(
    db,
    'transaction',
    async () => {
      throw new Error('database unavailable');
    },
    { times: 1 },
  );
  assert.deepEqual((await api.list()).items, []);
  assert.deepEqual((await files()).sort(), [a, b]);
  const transaction = db.transaction.bind(db);
  t.mock.method(
    db,
    'transaction',
    async (...args) => {
      await unlink(path(a));
      await symlink('other', path(a));
      await writeFile(path(b), 'replacement');
      return transaction(...args);
    },
    { times: 1 },
  );
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 3_600_001);
  await api.list();
  assert.ok((await lstat(path(a))).isSymbolicLink());
  assert.equal(await readFile(path(b), 'utf8'), 'replacement');
});

test('audit failure rolls back the draft and installer together and permits retry', async (t) => {
  const { pool, api, artifact, upload, files } = await setup(t);
  const a = artifact('3.4.0');
  await pool.query(
    "alter table admin_events add constraint reject_upload check (action not like 'desktop-releases/upload/%')",
  );
  await assert.rejects(upload(a), (error) => error.cause?.constraint === 'reject_upload');
  assert.deepEqual((await api.list()).items, []);
  assert.deepEqual(await files(), []);
  await pool.query('alter table admin_events drop constraint reject_upload');
  await upload(a);
  assert.equal((await api.list()).items[0].sha256, a.metadata.sha256);
  assert.deepEqual(await files(), [name(a)]);
});

test('draft deletion rolls back on audit failure and never follows a replaced link', async (t) => {
  const { pool, api, token, artifact, upload, path, files } = await setup(t);
  const a = artifact('2.0.0');
  await upload(a);
  const before = await api.list();
  const remove = () => api.change(before.items[0].id, 'delete-draft', { revision: 0 }, token);
  await pool.query(
    "alter table admin_events add constraint reject_delete check (action not like 'desktop-releases/delete-draft/%')",
  );
  await assert.rejects(remove(), (error) => error.cause?.constraint === 'reject_delete');
  assert.deepEqual(await api.list(), before);
  assert.deepEqual(await readFile(path(name(a))), a.bytes);
  await pool.query('alter table admin_events drop constraint reject_delete');
  await unlink(path(name(a)));
  await writeFile(path('other'), 'protected');
  await symlink('other', path(name(a)));
  await remove();
  assert.deepEqual((await api.list()).items, []);
  assert.deepEqual((await files()).sort(), [name(a), 'other']);
  assert.equal(await readFile(path('other'), 'utf8'), 'protected');
});

test('publication and draft deletion cannot both win for the same release', async (t) => {
  const { api, token, artifact, upload, files } = await setup(t);
  const a = artifact('2.0.0');
  await upload(a);
  const {
    items: [draft],
  } = await api.list();
  const [published, deleted] = await Promise.allSettled([
    api.change(draft.id, 'publish', { revision: 0, mandatory: false, notes: '普通发布' }, token),
    api.change(draft.id, 'delete-draft', { revision: 0 }, token),
  ]);
  assert.notEqual(published.status, deleted.status);
  const kept = published.status === 'fulfilled';
  assert.deepEqual(await files(), kept ? [name(a)] : []);
  assert.equal((await api.latest())?.version, kept ? '2.0.0' : undefined);
  assert.deepEqual(
    (await api.list()).items.map((row) => row.state),
    kept ? ['current'] : [],
  );
});
