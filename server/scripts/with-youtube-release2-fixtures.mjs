import { spawn } from 'node:child_process';
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign as cryptoSign,
} from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const serverRoot = fileURLToPath(new URL('..', import.meta.url));

function derLength(len) {
  if (len < 128) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tag]), derLength(buf.length), buf]);
}

function derSeq(...items) {
  return derTlv(0x30, Buffer.concat(items));
}

function derSet(...items) {
  return derTlv(0x31, Buffer.concat(items));
}

function derOid(oidString) {
  const parts = oidString.split('.').map(Number);
  const out = [40 * parts[0] + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    if (val === 0) {
      out.push(0);
      continue;
    }
    const stack = [];
    while (val > 0) {
      stack.unshift(val & 0x7f);
      val = Math.floor(val / 128);
    }
    for (let j = 0; j < stack.length - 1; j++) stack[j] |= 0x80;
    out.push(...stack);
  }
  return derTlv(0x06, Buffer.from(out));
}

function derInteger(bytes) {
  let buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from([bytes]);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0x00]), buf]);
  return derTlv(0x02, buf);
}

function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const str =
    pad(date.getUTCFullYear() % 100) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z';
  return derTlv(0x17, Buffer.from(str, 'ascii'));
}

export async function createSelfSignedCert(directory, prefix, san) {
  const keyFile = path.join(directory, `${prefix}-key.pem`);
  const certFile = path.join(directory, `${prefix}-cert.pem`);
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const sigAlg = derSeq(derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));
  const name = derSeq(
    derSet(derSeq(derOid('2.5.4.3'), derTlv(0x0c, Buffer.from('localhost', 'utf8')))),
  );
  const now = Date.now();
  const validity = derSeq(
    derUtcTime(new Date(now - 3600_000)),
    derUtcTime(new Date(now + 48 * 3600_000)),
  );
  const sanEntries = [];
  for (const item of san.split(',').map((s) => s.trim())) {
    if (item.startsWith('DNS:')) {
      sanEntries.push(derTlv(0x82, Buffer.from(item.slice(4), 'ascii')));
    } else if (item.startsWith('IP:')) {
      const octets = item
        .slice(3)
        .split('.')
        .map((n) => Number(n));
      sanEntries.push(derTlv(0x87, Buffer.from(octets)));
    }
  }
  const extBasicConstraints = derSeq(
    derOid('2.5.29.19'),
    derTlv(0x01, Buffer.from([0xff])),
    derTlv(0x04, derSeq(derTlv(0x01, Buffer.from([0xff])))),
  );
  const extKeyUsage = derSeq(
    derOid('2.5.29.15'),
    derTlv(0x01, Buffer.from([0xff])),
    derTlv(0x04, derTlv(0x03, Buffer.from([0x02, 0xa4]))),
  );
  const extExtendedKeyUsage = derSeq(
    derOid('2.5.29.37'),
    derTlv(0x04, derSeq(derOid('1.3.6.1.5.5.7.3.1'))),
  );
  const extSan = derSeq(derOid('2.5.29.17'), derTlv(0x04, derSeq(...sanEntries)));
  const serial = randomBytes(16);
  serial[0] &= 0x7f;
  if (serial[0] === 0) serial[0] = 1;
  const tbs = derSeq(
    derTlv(0xa0, derInteger(2)),
    derInteger(serial),
    sigAlg,
    name,
    validity,
    name,
    spkiDer,
    derTlv(0xa3, derSeq(extBasicConstraints, extKeyUsage, extExtendedKeyUsage, extSan)),
  );
  const signature = cryptoSign('sha256', tbs, privateKey);
  const certDer = derSeq(
    tbs,
    sigAlg,
    derTlv(0x03, Buffer.concat([Buffer.from([0x00]), signature])),
  );
  const b64 = certDer
    .toString('base64')
    .replace(/(.{64})/g, '$1\n')
    .trim();
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  await writeFile(keyFile, keyPem, { mode: 0o600 });
  await writeFile(certFile, certPem, { mode: 0o644 });
  return { keyFile, certFile };
}

const fixtureModels = {
  object: 'list',
  data: [
    { id: 'gpt-6.2-sol', object: 'model', capabilities: ['text'] },
    { id: 'gpt-image', object: 'model', capabilities: ['image'] },
  ],
};
const fixturePng =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCCgAAAGkAPEs1jEqAAAAAElFTkSuQmCC';

function defaultReply(endpoint) {
  if (endpoint === '/v1/models') return fixtureModels;
  if (endpoint === '/v1/responses') {
    const text = JSON.stringify({
      title: '本地测试标题',
      description: '本地测试简介',
      cover_prompt: 'A landscape for a fixture',
    });
    return {
      id: 'resp_' + randomUUID(),
      object: 'response',
      status: 'completed',
      output_text: text,
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
      usage: { input_tokens: 8, output_tokens: 6, total_tokens: 14 },
    };
  }
  return { created: Math.floor(Date.now() / 1000), data: [{ b64_json: fixturePng }] };
}
async function fixtureReply(directory, endpoint) {
  let control;
  try {
    control = JSON.parse(await readFile(path.join(directory, 'control.json'), 'utf8'))[endpoint];
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (control?.delayMs) await delay(Math.min(180000, control.delayMs), undefined, { ref: false });
  const status = control?.status ?? 200;
  return {
    status,
    text:
      control?.raw ??
      JSON.stringify(
        control && Object.hasOwn(control, 'body') ? control.body : defaultReply(endpoint),
      ),
  };
}
async function fixtureInput(req, endpoint) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 16 * 1024 * 1024) throw Error('request_too_large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks, length);
  const type = req.headers['content-type'] ?? '';
  if (endpoint !== '/v1/images/edits') {
    if (!type.startsWith('application/json')) throw Error('invalid_media_type');
    return JSON.parse(raw.toString('utf8'));
  }
  if (!type.startsWith('multipart/form-data;')) throw Error('invalid_media_type');
  const form = await new Response(raw, { headers: { 'content-type': type } }).formData();
  const input = Object.create(null);
  for (const [name, value] of form) {
    if (Object.hasOwn(input, name)) throw Error('duplicate_field');
    if (name === 'image') {
      if (
        typeof value === 'string' ||
        !value.size ||
        !['image/png', 'image/webp', 'image/jpeg'].includes(value.type)
      )
        throw Error('invalid_reference');
      input.image = {
        mime: value.type,
        sha256: createHash('sha256')
          .update(Buffer.from(await value.arrayBuffer()))
          .digest('hex'),
      };
    } else if (typeof value === 'string') input[name] = value;
    else throw Error('unexpected_file');
  }
  if (!input.image) throw Error('missing_reference');
  return input;
}
async function startIsolatedPowerTokens(relayDir) {
  const { keyFile, certFile } = await createSelfSignedCert(
    relayDir,
    'relay',
    'IP:127.0.0.1,DNS:localhost',
  );
  const cert = await readFile(certFile);
  await writeFile(path.join(relayDir, 'relay-ca.pem'), cert);
  const token = 'pt_fixture_' + randomBytes(32).toString('hex');
  await writeFile(path.join(relayDir, 'integration-token'), token + '\n', { mode: 0o600 });
  const callsFile = path.join(relayDir, 'calls.jsonl');
  await writeFile(callsFile, '');
  const writes = new Map();
  const endpoints = new Set([
    '/v1/models',
    '/v1/responses',
    '/v1/images/generations',
    '/v1/images/edits',
  ]);
  async function handle(req, res) {
    const endpoint = req.url;
    function reply(status, text) {
      res.writeHead(status, { 'content-type': 'application/json' }).end(text);
    }
    const fail = (status, code) => reply(status, JSON.stringify({ error: { code } }));
    if (req.headers.authorization !== 'Bearer ' + token) return fail(401, 'unauthorized');
    if (!endpoints.has(endpoint)) return fail(404, 'not_found');
    const listing = endpoint === '/v1/models';
    if (req.method !== (listing ? 'GET' : 'POST')) return fail(405, 'method_not_allowed');
    const key = req.headers['idempotency-key'];
    const record = (replayed) =>
      appendFile(
        callsFile,
        JSON.stringify({
          method: req.method,
          path: endpoint,
          idempotencyKey: key ?? null,
          replayed,
        }) + '\n',
      );
    if (listing) {
      await record(false);
      const result = await fixtureReply(relayDir, endpoint);
      return reply(result.status, result.text);
    }
    if (typeof key !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(key))
      return fail(400, 'invalid_idempotency_key');
    let input;
    try {
      input = await fixtureInput(req, endpoint);
    } catch {
      return fail(400, 'invalid_payload');
    }
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return fail(400, 'invalid_payload');
    if (endpoint === '/v1/responses' ? !input.input : typeof input.prompt !== 'string')
      return fail(400, 'invalid_payload');
    if (
      endpoint !== '/v1/responses' &&
      input.model === 'gpt-image' &&
      (!['1024x1024', '1536x1024'].includes(input.size) ||
        !['auto', 'high'].includes(input.quality) ||
        String(input.n) !== '1' ||
        input.response_format !== 'b64_json')
    )
      return fail(400, 'invalid_image_settings');
    // Multipart boundaries differ per attempt. Compare semantic fields and image bytes.
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([endpoint, input], (_key, value) =>
          value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(
                Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
              )
            : value,
        ),
      )
      .digest('hex');
    const previous = writes.get(key);
    if (previous && previous.fingerprint !== fingerprint) {
      await record(false);
      return fail(409, 'idempotency_conflict');
    }
    // Reserve before any I/O so concurrent retries share the first completion.
    const operation = previous?.operation ?? fixtureReply(relayDir, endpoint);
    if (!previous) writes.set(key, { fingerprint, operation });
    try {
      const [result] = await Promise.all([operation, record(Boolean(previous))]);
      if (result.status >= 300 && writes.get(key)?.operation === operation) writes.delete(key);
      reply(result.status, result.text);
    } catch (error) {
      if (writes.get(key)?.operation === operation) writes.delete(key);
      throw error;
    }
  }
  const server = https.createServer({ cert, key: await readFile(keyFile) }, (req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed)
        res
          .writeHead(500, { 'content-type': 'application/json' })
          .end('{"error":{"code":"fixture_failed"}}');
      else res.destroy();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await writeFile(
    path.join(relayDir, 'relay-url'),
    'https://127.0.0.1:' + server.address().port + '\n',
  );
  return {
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function startIsolatedSmtps(smtpDir) {
  const { keyFile, certFile } = await createSelfSignedCert(
    smtpDir,
    'smtp',
    'DNS:localhost,IP:127.0.0.1',
  );
  const inboxDir = path.join(smtpDir, 'inbox');
  await mkdir(inboxDir, { recursive: true });
  const keyBytes = await readFile(keyFile);
  const certBytes = await readFile(certFile);

  const server = tls.createServer({ key: keyBytes, cert: certBytes }, (socket) => {
    socket.setEncoding('utf8');
    socket.write('220 localhost ESMTP isolated\r\n');
    let buffer = '';
    let inData = false;
    let messageLines = [];

    socket.on('data', async (chunk) => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const rawLine = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (inData) {
          if (rawLine === '.') {
            inData = false;
            const content = messageLines.join('\r\n') + '\r\n';
            messageLines = [];
            const file = path.join(inboxDir, `${Date.now()}-${randomUUID()}.eml`);
            await writeFile(file, content, 'utf8');
            socket.write('250 2.0.0 Message accepted\r\n');
          } else {
            messageLines.push(rawLine.startsWith('..') ? rawLine.slice(1) : rawLine);
          }
          continue;
        }
        const upper = rawLine.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-localhost\r\n250 8BITMIME\r\n');
        } else if (upper.startsWith('MAIL FROM:')) {
          socket.write('250 2.1.0 OK\r\n');
        } else if (upper.startsWith('RCPT TO:')) {
          socket.write('250 2.1.5 OK\r\n');
        } else if (upper === 'DATA') {
          inData = true;
          messageLines = [];
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (upper === 'RSET' || upper === 'NOOP') {
          socket.write('250 2.0.0 OK\r\n');
        } else if (upper === 'QUIT') {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 OK\r\n');
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function runFixtures(target = 'tests/unified/upstreams.fixture.mjs', ...args) {
  const tempFixtureRoot = await mkdtemp(path.join(os.tmpdir(), 'vb-yt2-e2e-fixtures-'));
  const relayDir = path.join(tempFixtureRoot, 'relay');
  const smtpDir = path.join(tempFixtureRoot, 'smtp');
  let relayServer;
  let smtpServer;
  try {
    await Promise.all([mkdir(relayDir), mkdir(smtpDir)]);
    relayServer = await startIsolatedPowerTokens(relayDir);
    smtpServer = await startIsolatedSmtps(smtpDir);
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [target, ...args], {
        cwd: serverRoot,
        stdio: 'inherit',
        env: {
          ...process.env,
          YOUTUBE_TEST_RELAY_DIR: relayDir,
          YOUTUBE_TEST_SMTP_DIR: smtpDir,
          YOUTUBE_TEST_SMTP_PORT: String(smtpServer.port),
        },
      });
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve(signal ? 1 : (code ?? 1)));
    });
    if (exitCode) process.exitCode = exitCode;
  } finally {
    await smtpServer?.close().catch(() => {});
    await relayServer?.close().catch(() => {});
    await rm(tempFixtureRoot, { recursive: true, force: true }).catch(() => {});
  }
}

if (import.meta.main) await runFixtures(...process.argv.slice(2));
