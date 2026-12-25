import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { attachDevWeb } from '../../scripts/dev-web.mjs';
import { loadDevResourceProxy } from '../../scripts/dev-resource-proxy.mjs';

test('development startup only loads the resource proxy from a private regular env file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'youtube-dev-env-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'dev.env');
  const proxy = 'http://127.0.0.1:9999';
  await writeFile(
    file,
    `YOUTUBE_RESOURCE_PROXY="${proxy}"\nDATABASE_URL=fixture\nYOUTUBE_POWER_TOKEN=fixture\n`,
    { mode: 0o600 },
  );
  const env = {};
  loadDevResourceProxy(env, file);
  assert.deepEqual(env, { YOUTUBE_RESOURCE_PROXY: proxy });
  for (const key of [
    'YOUTUBE_RESOURCE_PROXY',
    'HTTPS_PROXY',
    'https_proxy',
    'ALL_PROXY',
    'all_proxy',
  ]) {
    const supplied = { [key]: '' };
    loadDevResourceProxy(supplied, file);
    assert.deepEqual(supplied, { [key]: '' });
  }
  const production = { NODE_ENV: 'production' };
  loadDevResourceProxy(production, file);
  assert.deepEqual(production, { NODE_ENV: 'production' });
  const alias = join(dir, 'linked.env');
  await symlink(file, alias);
  for (const invalid of [alias, dir, join(dir, 'absent')]) {
    const untouched = {};
    loadDevResourceProxy(untouched, invalid);
    assert.deepEqual(untouched, {});
  }
  await chmod(file, 0o640);
  const exposed = {};
  loadDevResourceProxy(exposed, file);
  assert.deepEqual(exposed, {});
});

test('systemd runs under the account that can read the PowerTokens credential', async () => {
  const unit = await readFile(
    new URL('../../deploy/videobuddy-youtube.service', import.meta.url),
    'utf8',
  );
  const section = /^\[Service\]\r?\n([^\[]*)/m.exec(unit)?.[1] ?? '';
  for (const directive of ['User', 'Group']) {
    assert.deepEqual(
      [...section.matchAll(new RegExp('^' + directive + '=(.*)$', 'gm'))].map((match) =>
        match[1].trim(),
      ),
      ['videobuddy-youtube'],
    );
  }
});

test('Vite mounts only the admin shell and leaves backend routes to the app', async (t) => {
  const httpServer = http.createServer(async (req, res) => {
    if (!(await serve(req, res))) res.writeHead(404).end();
  });
  const { serve, close } = await attachDevWeb(httpServer);
  httpServer.listen(0, '127.0.0.1');
  await once(httpServer, 'listening');
  t.after(async () => {
    await close();
    await new Promise((resolve) => httpServer.close(resolve));
  });
  const base = 'http://127.0.0.1:' + httpServer.address().port;
  for (const entry of ['/admin/members', '/admin/login']) {
    const res = await fetch(base + entry, { headers: { accept: 'text/html' } });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /\/@vite\/client/);
  }
  for (const route of [
    '/register',
    '/api/youtube/v1/status',
    '/admin-api/auth/session',
    '/absent',
  ]) {
    assert.equal((await fetch(base + route)).status, 404);
  }
});
