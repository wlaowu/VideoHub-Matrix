// Explicit local TLS integration only. Trust the throwaway certificate for this
// client only. No global verification override, API credentials or outbound calls.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request as https } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { device } from './matrix-workstation.cases.mjs';
import { wire } from './matrix-collection.fixture.mjs';

const require = createRequire(import.meta.url);
export async function tlsLab({ base, db, request, enroll }) {
  const dir = mkdtempSync(join(tmpdir(), 'matrix-tls-test-'));
  const key = join(dir, 'server.key'),
    cert = join(dir, 'server.crt');
  const { apiTransport } = require('../apps/backend/dist/apps/backend/src/matrix/tls');
  const { AppModule } = require('../apps/backend/dist/apps/backend/src/app.module');
  const { configureApi } = require('../apps/backend/dist/apps/backend/src/matrix/http');
  const { NestFactory } = require('@nestjs/core');
  const root = '/api/account/v1/collection/';
  const settings = {
    MATRIX_API_TLS: 'true',
    MATRIX_API_TLS_KEY_FILE: key,
    MATRIX_API_TLS_CERT_FILE: cert,
    NOT_SECURED: 'false',
    FRONTEND_URL: 'https://127.0.0.1',
  };
  let app;
  try {
    assert.deepEqual(
      apiTransport({ MATRIX_API_TLS: 'false', MATRIX_API_TLS_CERT_FILE: 'not-read' }),
      {},
    );
    assert.throws(
      () => apiTransport({ ...settings, MATRIX_API_TLS: '1' }),
      /Invalid Matrix API TLS/,
    );
    assert.throws(() => apiTransport(settings), {
      message: 'Matrix API TLS initialization failed',
    });
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-keyout',
        key,
        '-out',
        cert,
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
      ],
      { stdio: 'ignore', env: { PATH: process.env.PATH } },
    );
    const ca = readFileSync(cert);
    const session = await enroll(device('证书隔离测试'));
    const headers = {
      authorization: 'Bearer ' + session.accessToken,
      'content-type': 'application/json',
    };
    const token = randomBytes(30).toString('hex');
    Object.assign(process.env, settings, {
      MATRIX_COLLECTION_PROVIDER: 'tikhub',
      NODE_ENV: 'production',
    });
    app = await NestFactory.create(AppModule, {
      ...apiTransport(),
      abortOnError: false,
      logger: false,
    });
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    assert.ok(origin.startsWith('https://127.0.0.1:'));
    const call = (path, body, expected = 200) =>
      new Promise((resolve, reject) => {
        const req = https(
          origin + (path === 'claim' ? '/api/account/v1/creators/claim' : root + path),
          { ca, headers, agent: false, method: body ? 'POST' : 'GET' },
          (res) => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (s) => (data += s));
            res.on('end', () => {
              try {
                assert.equal(res.statusCode, expected, path);
                if (path === 'dispatch' && expected === 200)
                  assert.match(res.headers['cache-control'], /no-store/);
                else assert.ok(!data.includes(token));
                resolve(JSON.parse(data));
              } catch (error) {
                reject(error);
              }
            });
          },
        );
        req.once('error', reject);
        req.setTimeout(6000, () => req.destroy(Error('timeout')));
        req.end(body ? JSON.stringify(body) : undefined);
      });
    assert.equal((await call('workspace')).provider, 'disabled');
    process.env.MATRIX_TIKHUB_API_KEY = token;
    const plain = await request(
      root + 'workspace',
      undefined,
      { ...headers, 'x-forwarded-proto': 'https' },
      base,
    );
    assert.equal(plain.data.provider, 'disabled');
    assert.equal((await call('workspace')).provider, 'tikhub');
    await call('authorize', wire.assigned.authorize.request, 403);
    // With no orders yet, even a direct UID import cannot be adopted by
    // a different provider. The first claim belongs to the TLS environment.
    await call('claim', wire.creators.claim.request);
    process.env.NODE_ENV = 'test';
    process.env.MATRIX_COLLECTION_PROVIDER = 'mock';
    assert.equal((await request(root + 'workspace', undefined, headers)).status, 409);
    process.env.NODE_ENV = 'production';
    process.env.MATRIX_COLLECTION_PROVIDER = 'tikhub';
    const grant = await call('authorize', wire.catalog.profile.intent, 201);
    const { version, requestId, orderId, executionId, keyVersion } = grant;
    const message = { version, requestId, orderId, executionId, keyVersion, provider: 'tikhub' };
    await call('dispatch', { ...message, executionId: randomUUID() }, 409);
    const delivered = await call('dispatch', message);
    assert.ok(delivered.apiKey === token);
    await call('dispatch', message, 409);
    const attempts = await db.matrixSourceAttempt.findMany();
    assert.ok(
      !JSON.stringify(attempts, (_, v) => (typeof v === 'bigint' ? String(v) : v)).includes(token),
    );
    process.env.NODE_ENV = 'test';
    process.env.MATRIX_COLLECTION_PROVIDER = 'mock';
    assert.equal((await request(root + 'workspace', undefined, headers)).status, 409);
    assert.equal(
      (await request(root + 'dispatch', { ...message, provider: 'mock' }, headers)).status,
      409,
    );
    console.log(
      'PASS 临时原生 TLS、无密钥拒绝、转发头无效、单次内存取材、跨模式历史拒绝；供应商请求 0',
    );
  } finally {
    delete process.env.MATRIX_TIKHUB_API_KEY;
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
