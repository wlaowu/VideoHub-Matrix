import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serveWeb } from '../../src/http/static.ts';

test('the admin shell serves deep links while public registration and unknown files return 404', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'youtube-web-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'assets'));
  await writeFile(path.join(root, 'index.html'), '<title>VideoHub 管理台</title>');
  await writeFile(path.join(root, 'assets', 'app.js'), 'console.log(1)');
  await writeFile(path.join(root, 'videobuddy-favicon.png'), Buffer.from([1]));
  await writeFile(path.join(root, 'videohub-logo.svg'), '<svg/>');
  await writeFile(path.join(root, 'videohub-icon.png'), Buffer.from([2]));
  await writeFile(path.join(root, 'videohub-favicon.png'), Buffer.from([3]));
  const server = createServer(async (req, res) => {
    if (!(await serveWeb(root, req, res))) res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const route of ['/admin/login', '/admin/resource-library/jobs'])
    assert.match(await (await fetch(base + route)).text(), /VideoHub 管理台/);
  for (const asset of ['logo.svg', 'icon.png', 'favicon.png']) {
    const response = await fetch(base + '/videohub-' + asset);
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get('content-type'),
      asset.endsWith('png') ? 'image/png' : 'image/svg+xml',
    );
  }
  assert.match((await fetch(base + '/assets/app.js')).headers.get('content-type'), /javascript/);
  assert.equal(
    (await fetch(base + '/videobuddy-favicon.png')).headers.get('content-type'),
    'image/png',
  );
  for (const route of [
    '/register',
    '/api/youtube/v1/unknown',
    '/obsolete/register',
    '/assets/missing.js',
  ])
    assert.equal((await fetch(base + route)).status, 404);
});
