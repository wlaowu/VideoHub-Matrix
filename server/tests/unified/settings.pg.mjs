import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import tls from 'node:tls';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createSelfSignedCert } from '../../scripts/with-youtube-release2-fixtures.mjs';
import { createMailer } from '../../src/infra/mail.ts';
import { testDatabase } from './database.mjs';

const recipient = 'fixture@intranet';
const code = '038102';
const password = 'test-smtp-secret';
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCCgAAAGkAPEs1jEqAAAAAElFTkSuQmCC';

async function listen(t, server) {
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return server.address().port;
}

async function smtp(t, mode, offerUpgrade = true) {
  const directory = await mkdtemp(path.join(tmpdir(), 'vb-settings-smtp-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const { certFile, keyFile } = await createSelfSignedCert(directory, 'smtp', 'IP:127.0.0.1');
  const [cert, key] = await Promise.all([readFile(certFile), readFile(keyFile)]);
  const secureContext = tls.createSecureContext({ cert, key });
  const messages = [];
  const credentials = [];
  function begin(socket, secure, greet) {
    let input = '';
    let message;
    socket.on('error', () => {});
    socket.on('data', onData);
    if (greet) socket.write('220 localhost ESMTP\r\n');
    function onData(chunk) {
      input += chunk.toString('ascii');
      let newline;
      while ((newline = input.indexOf('\r\n')) !== -1) {
        const line = input.slice(0, newline);
        input = input.slice(newline + 2);
        if (message) {
          if (line === '.') {
            messages.push(message.join('\r\n'));
            message = undefined;
            socket.write('250 accepted\r\n');
          } else message.push(line);
        } else if (/^EHLO /i.test(line)) {
          socket.write(
            !secure && offerUpgrade
              ? '250-localhost\r\n250-STARTTLS\r\n250 AUTH PLAIN\r\n'
              : '250-localhost\r\n250 AUTH PLAIN\r\n',
          );
        } else if (line === 'STARTTLS') {
          if (!offerUpgrade) {
            socket.write('454 TLS unavailable\r\n');
            continue;
          }
          socket.off('data', onData);
          socket.write('220 Ready\r\n', () => {
            begin(new tls.TLSSocket(socket, { isServer: true, secureContext }), true, false);
          });
          return;
        } else if (line.startsWith('AUTH PLAIN ')) {
          credentials.push({ secure, value: Buffer.from(line.slice(11), 'base64').toString() });
          socket.write('235 authenticated\r\n');
        } else if (line.startsWith('MAIL FROM:') || line.startsWith('RCPT TO:')) {
          socket.write('250 OK\r\n');
        } else if (line === 'DATA') {
          message = [];
          socket.write('354 send message\r\n');
        } else if (line === 'QUIT') {
          socket.end('221 goodbye\r\n');
        } else {
          socket.write('500 unsupported\r\n');
        }
      }
    }
  }
  const server =
    mode === 'smtps'
      ? tls.createServer({ cert, key }, (socket) => begin(socket, true, true))
      : net.createServer((socket) => begin(socket, false, true));
  const port = await listen(t, server);
  return {
    port,
    tlsOptions: { cert, key },
    messages,
    credentials,
    env: {
      YOUTUBE_SMTP_HOST: '127.0.0.1',
      YOUTUBE_SMTP_PORT: String(port),
      YOUTUBE_SMTP_TLS: mode,
      YOUTUBE_SMTP_USER: 'sender@example.test',
      YOUTUBE_SMTP_PASSWORD: password,
      YOUTUBE_SMTP_CA_FILE: certFile,
    },
  };
}

async function httpProxy(t, destination, tlsOptions) {
  const seen = [];
  const proxy = tlsOptions ? createHttpsServer(tlsOptions) : createHttpServer();
  proxy.on('connect', (req, socket) => {
    seen.push([req.url, req.headers['proxy-authorization']]);
    const target = net.connect(destination, '127.0.0.1');
    // A CONNECT response can already include the destination's SMTP greeting.
    target.once('data', (greeting) => {
      socket.write(
        Buffer.concat([Buffer.from('HTTP/1.1 200 Connection Established\r\n\r\n'), greeting]),
      );
      target.pipe(socket).pipe(target);
    });
    socket.once('close', () => target.destroy());
    target.on('error', () => socket.destroy());
  });
  return { port: await listen(t, proxy), seen };
}

async function socksProxy(t, destination) {
  const seen = [];
  const proxy = net.createServer((socket) => {
    socket.once('data', (greeting) => {
      assert.deepEqual([...greeting], [5, 2, 0, 2]);
      socket.write(Buffer.from([5, 2]));
      socket.once('data', (auth) => {
        const end = 2 + auth[1];
        seen.push([auth.toString('ascii', 2, end), auth.toString('ascii', end + 1)]);
        socket.write(Buffer.from([1, 0]));
        socket.once('data', (request) => {
          assert.deepEqual([...request.subarray(0, 8)], [5, 1, 0, 1, 127, 0, 0, 1]);
          assert.equal(request.readUInt16BE(8), destination);
          const target = net.connect(destination, '127.0.0.1', () => {
            socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
            target.pipe(socket).pipe(target);
          });
          socket.once('close', () => target.destroy());
          target.on('error', () => socket.destroy());
        });
      });
    });
  });
  return { port: await listen(t, proxy), seen };
}

test('SMTPS through an authenticated SOCKS5h proxy preserves verified TLS', async (t) => {
  const peer = await smtp(t, 'smtps');
  const proxy = await socksProxy(t, peer.port);
  const mailer = await createMailer({
    ...peer.env,
    YOUTUBE_SMTP_PROXY: 'socks5h://user:password%21@127.0.0.1:' + proxy.port,
  });
  await mailer.sendCode(recipient, code);
  assert.deepEqual(proxy.seen, [['user', 'password!']]);
  assert.deepEqual(peer.credentials, [
    { secure: true, value: '\0sender@example.test\0' + password },
  ]);
  assert.match(peer.messages[0], /038102/);
});

test('STARTTLS through Basic-authenticated HTTP CONNECT sends only on verified TLS', async (t) => {
  const peer = await smtp(t, 'starttls');
  const proxy = await httpProxy(t, peer.port);
  const mailer = await createMailer({
    ...peer.env,
    YOUTUBE_FROM: '验证码服务 <verify@example.test>',
    YOUTUBE_SMTP_PROXY: 'http://proxy:secret%21@127.0.0.1:' + proxy.port,
  });
  await mailer.sendCode(recipient, code);
  assert.deepEqual(proxy.seen, [
    ['127.0.0.1:' + peer.port, 'Basic ' + Buffer.from('proxy:secret!').toString('base64')],
  ]);
  assert.deepEqual(peer.credentials, [
    { secure: true, value: '\0sender@example.test\0' + password },
  ]);
  assert.match(peer.messages[0], /<verify@example\.test>/);
  assert.match(peer.messages[0], /038102/);
});

test('an HTTPS CONNECT proxy must also present a trusted certificate', async (t) => {
  const peer = await smtp(t, 'starttls');
  const proxy = await httpProxy(t, peer.port, peer.tlsOptions);
  const env = { ...peer.env, YOUTUBE_SMTP_PROXY: 'https://127.0.0.1:' + proxy.port };
  const untrusted = await createMailer({ ...env, YOUTUBE_SMTP_CA_FILE: undefined });
  await assert.rejects(untrusted.sendCode(recipient, code), /^Error: SMTP_RESULT_UNKNOWN$/);
  assert.deepEqual(proxy.seen, []);
  await (await createMailer(env)).sendCode(recipient, code);
  assert.equal(proxy.seen.length, 1);
  assert.match(peer.messages[0], /038102/);
});

test('an untrusted SMTP server and a server without STARTTLS receive no AUTH or email', async (t) => {
  const peer = await smtp(t, 'smtps');
  const untrusted = await createMailer({ ...peer.env, YOUTUBE_SMTP_CA_FILE: undefined });
  await assert.rejects(untrusted.sendCode(recipient, code), /^Error: SMTP_RESULT_UNKNOWN$/);
  const plaintext = await smtp(t, 'starttls', false);
  await assert.rejects(
    (await createMailer(plaintext.env)).sendCode(recipient, code),
    /^Error: SMTP_RESULT_UNKNOWN$/,
  );
  assert.deepEqual(
    [peer.credentials, peer.messages, plaintext.credentials, plaintext.messages],
    [[], [], [], []],
  );
});

test('a rejected CONNECT fails delivery without falling back to a direct SMTP connection', async (t) => {
  const peer = await smtp(t, 'smtps');
  const proxy = createHttpServer();
  proxy.on('connect', (_req, socket) => {
    socket.end('HTTP/1.1 407 Private proxy diagnostic\r\nContent-Length: 0\r\n\r\n');
  });
  const port = await listen(t, proxy);
  const mailer = await createMailer({
    ...peer.env,
    YOUTUBE_SMTP_PROXY: 'http://127.0.0.1:' + port,
  });
  await assert.rejects(mailer.sendCode(recipient, code), /^Error: SMTP_RESULT_UNKNOWN$/);
  assert.deepEqual([peer.credentials, peer.messages], [[], []]);
});

async function settingsContext(t) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  return { db, pool, secret: randomBytes(32) };
}

test('mail profiles retain encrypted secrets separately, serialize saves and activate for the next send', async (t) => {
  const { readMailSettings, saveMailSettings, sendVerification } =
    await import('../../src/modules/settings/mail-settings.ts');
  const ctx = await settingsContext(t);
  const peer = await smtp(t, 'smtps');
  ctx.smtpEnv = peer.env;
  const { profiles, active } = await readMailSettings(ctx);
  assert.equal(active, 'custom');
  assert.equal(profiles.custom.port, String(peer.port));
  assert.equal(profiles.custom.has_password, true);
  assert.equal(profiles.gmail.host, 'smtp.gmail.com');
  await sendVerification(ctx, recipient, code);

  const gmail = {
    provider: 'gmail',
    activate: false,
    host: 'smtp.gmail.com',
    port: '465',
    mode: 'smtps',
    user: 'sender@example.test',
    from: '',
    password: 'unique-gmail-secret',
    proxy: 'socks5://proxy:protected-proxy-secret@proxy.test:1080',
  };
  const netease = {
    ...gmail,
    provider: '163',
    host: 'smtp.163.com',
    password: 'unique-163-secret',
    proxy: undefined,
  };
  await Promise.all([saveMailSettings(ctx, gmail), saveMailSettings(ctx, netease)]);
  const spare = await readMailSettings(ctx);
  assert.equal(spare.active, 'custom');
  assert.equal(spare.profiles['163'].has_password, true);
  assert.equal(spare.profiles.gmail.has_proxy, true);
  const activeGmail = await saveMailSettings(ctx, {
    ...gmail,
    activate: true,
    password: '',
    proxy: undefined,
  });
  assert.equal(activeGmail.active, 'gmail');
  assert.equal(activeGmail.profiles.gmail.has_proxy, true);
  assert.equal(activeGmail.profiles.custom.has_password, true);
  const cleared = await saveMailSettings(ctx, { ...gmail, proxy: '', password: '' });
  assert.equal(cleared.profiles.gmail.has_proxy, false);
  await assert.rejects(saveMailSettings(ctx, { ...gmail, port: '110', password: '' }), {
    status: 400,
  });
  await assert.rejects(
    saveMailSettings(ctx, { ...gmail, proxy: 'https://user:secret@proxy.test/private' }),
    { status: 400 },
  );
  const ciphertext = (await ctx.pool.query('select encrypted from mail_settings where id=1'))
    .rows[0].encrypted;
  assert.ok(Buffer.isBuffer(ciphertext));
  for (const literal of [password, gmail.password, netease.password, 'protected-proxy-secret']) {
    assert.ok(!ciphertext.includes(literal));
    assert.ok(!JSON.stringify(activeGmail).includes(literal));
  }
  const secondPeer = await smtp(t, 'smtps');
  const switched = await saveMailSettings(ctx, {
    provider: 'custom',
    activate: true,
    host: '127.0.0.1',
    port: String(secondPeer.port),
    mode: 'smtps',
    user: '',
    from: 'verify@example.test',
    password: '',
  });
  assert.equal(switched.profiles.custom.has_password, false);
  await sendVerification(
    {
      ...ctx,
      smtpEnv: { ...ctx.smtpEnv, YOUTUBE_SMTP_CA_FILE: secondPeer.env.YOUTUBE_SMTP_CA_FILE },
    },
    recipient,
    '937801',
  );
  assert.equal(peer.messages.length, 1);
  assert.match(secondPeer.messages[0], /937801/);
  await assert.rejects(
    readMailSettings({ ...ctx, secret: randomBytes(32) }),
    /^Error: MAIL_SETTINGS_UNREADABLE$/,
  );
});

test('review contacts trim Unicode text, validate PNG and JPEG, and CAS concurrent changes', async (t) => {
  const { readReviewContacts, saveReviewContacts } =
    await import('../../src/modules/settings/review-contacts.ts');
  const { encode } = await import('jpeg-js');
  const { PNG } = await import('pngjs');
  const ctx = await settingsContext(t);
  const initial = await readReviewContacts(ctx.db);
  assert.deepEqual(initial.items, []);
  assert.match(initial.message, /扫码|扫描/);
  const jpeg =
    'data:image/jpeg;base64,' +
    Buffer.from(
      encode({ width: 1, height: 1, data: Buffer.from([255, 255, 255, 255]) }).data,
    ).toString('base64');
  const update = {
    revision: initial.revision,
    message: '  请扫码联系  ',
    items: [
      { label: ' 客服一 ', image: png },
      { label: '客服二', image: jpeg },
    ],
  };
  const results = await Promise.allSettled([
    saveReviewContacts(ctx, update),
    saveReviewContacts(ctx, update),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const conflict = results.find((result) => result.status === 'rejected').reason;
  assert.equal(conflict.status, 409);
  const saved = await readReviewContacts(ctx.db);
  assert.equal(saved.revision, initial.revision + 1n);
  assert.equal(saved.message, update.message.trim());
  assert.deepEqual(
    saved.items.map((item) => item.label),
    ['客服一', '客服二'],
  );
  const tooWide = Buffer.from(
    encode({ width: 1025, height: 1, data: Buffer.alloc(1025 * 4, 255) }).data,
  );
  const tallPng = new PNG({ width: 1, height: 1025 });
  for (const image of [
    'data:image/png;base64,' + Buffer.alloc(256 * 1024 + 1).toString('base64'),
    png.slice(0, -8),
    png.replace('image/png', 'image/jpeg'),
    jpeg.slice(0, -4),
    'data:image/jpeg;base64,' + tooWide.toString('base64'),
    'data:image/png;base64,' + PNG.sync.write(tallPng).toString('base64'),
    png + '\n',
  ]) {
    await assert.rejects(saveReviewContacts(ctx, { ...saved, items: [{ label: '客服', image }] }), {
      status: 400,
    });
  }
  for (const change of [
    { message: '' },
    { message: '😀'.repeat(301) },
    { items: Array.from({ length: 9 }, () => saved.items[0]) },
    { items: [{ label: '😀'.repeat(33), image: png }] },
  ])
    await assert.rejects(saveReviewContacts(ctx, { ...saved, ...change }), { status: 400 });
  assert.deepEqual(await readReviewContacts(ctx.db), saved);
});
