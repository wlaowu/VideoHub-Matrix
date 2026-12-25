import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { createSelfSignedCert } from '../../scripts/with-youtube-release2-fixtures.mjs';
import { createHttpsFetcher } from '../../src/infra/https-fetcher.ts';

test('HTTPS fetcher tunnels over CONNECT proxy with keep-alive, gzip decoding, redirect rejection, and NO_PROXY bypass', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'youtube-https-fetcher-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { certFile, keyFile } = await createSelfSignedCert(dir, 'upstream', 'IP:127.0.0.1');
  const [cert, key] = await Promise.all([readFile(certFile), readFile(keyFile)]);

  let tlsConnections = 0;
  const upstream = https.createServer({ cert, key }, (req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'https://127.0.0.1/elsewhere' }).end();
      return;
    }
    if (req.url === '/gzip') {
      const payload = gzipSync(Buffer.from(JSON.stringify({ ok: true, mode: 'gzip' })));
      res
        .writeHead(200, {
          'content-type': 'application/json',
          'content-encoding': 'gzip',
          'content-length': String(payload.length),
        })
        .end(payload);
      return;
    }
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ok: true, path: req.url }));
  });
  upstream.on('secureConnection', () => {
    tlsConnections += 1;
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => upstream.close(resolve)));
  const upstreamPort = upstream.address().port;

  let proxyConnects = 0;
  const proxy = http.createServer((_req, res) => res.writeHead(405).end());
  proxy.on('connect', (req, clientSocket, head) => {
    proxyConnects += 1;
    const [host, portText] = (req.url ?? '').split(':');
    const target = net.connect(Number(portText), host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) target.write(head);
      target.pipe(clientSocket);
      clientSocket.pipe(target);
    });
    target.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => target.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => proxy.close(resolve)));
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;

  assert.throws(
    () => createHttpsFetcher({ YOUTUBE_RESOURCE_PROXY: 'ftp://127.0.0.1:9999' }),
    /RESOURCE_PROXY_INVALID/,
  );

  const proxied = createHttpsFetcher({ HTTPS_PROXY: proxyUrl }, cert);
  t.after(() => proxied.close());

  const first = await proxied.fetcher(new URL(`https://127.0.0.1:${upstreamPort}/first`), {
    redirect: 'error',
    headers: { accept: 'application/json' },
  });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { ok: true, path: '/first' });

  const second = await proxied.fetcher(new URL(`https://127.0.0.1:${upstreamPort}/gzip`), {
    redirect: 'error',
    headers: { accept: 'application/json' },
  });
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { ok: true, mode: 'gzip' });
  assert.equal(proxyConnects, 1);
  assert.equal(tlsConnections, 1);

  await assert.rejects(
    proxied.fetcher(new URL(`https://127.0.0.1:${upstreamPort}/redirect`), { redirect: 'error' }),
    /REDIRECT_DISALLOWED/,
  );

  const bypassed = createHttpsFetcher(
    { HTTPS_PROXY: proxyUrl, NO_PROXY: `127.0.0.1:${upstreamPort}` },
    cert,
  );
  t.after(() => bypassed.close());
  const directRes = await bypassed.fetcher(new URL(`https://127.0.0.1:${upstreamPort}/direct`), {
    redirect: 'error',
  });
  assert.equal(directRes.status, 200);
  assert.equal(proxyConnects, 1);
});
test('resource and settlement bypass matches domain boundaries and ports', async () => {
  const { bypassProxy } = await import('../../src/infra/no-proxy.ts');
  assert.equal(bypassProxy('api.example.test', 443, '.example.test:443', false), true);
  assert.equal(bypassProxy('api.example.test', 9443, 'example.test:443', false), false);
  assert.equal(bypassProxy('otherexample.test', 443, 'example.test', false), false);
  assert.equal(bypassProxy('::1', 443, '', false), true);
});
