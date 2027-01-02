// Explicit local TLS integration only. Trust the throwaway certificate for this
// client only. No global verification override, API credentials or outbound calls.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request as https } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { device } from './matrix-workstation.cases.mjs';
import { wire, station } from './matrix-collection.fixture.mjs';

const require = createRequire(import.meta.url);
export async function tlsLab({ base, db, request, enroll, accountId, operator }) {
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
    const stationProof = device('证书隔离测试');
    const session = await enroll(stationProof);
    const other = await enroll(device('共享采集账号乙'));
    await db.matrixSourceAccount.update({
      where: { id: accountId },
      data: { accountRate: 50, endpointRate: 50 },
    });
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
    const call = (path, body, expected = 200, actor = session, extra = {}) =>
      new Promise((resolve, reject) => {
        const req = https(
          origin +
            (path.startsWith('/')
              ? path
              : path === 'claim'
              ? '/api/account/v1/creators/claim'
              : root + path),
          {
            ca,
            headers: { ...headers, authorization: 'Bearer ' + actor.accessToken, ...extra },
            agent: false,
            method: body ? 'POST' : 'GET',
          },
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
    // Unknown UID alone must not give a workstation an assignment. A verified
    // preexisting import (no supplier orders yet) still pins the provider.
    await call('claim', wire.creators.claim.request, 403);
    assert.equal(await db.matrixAssignment.count(), 0);
    const { platform, creatorUid } = wire.creators.claim.request;
    const identity = { organizationId: station.organizationId, platform, creatorUid };
    await db.matrixSourceCreator.create({
      data: {
        ...identity,
        firstSource: 'IMPORT',
        firstStationId: session.workstationId,
        firstVerifiedAt: new Date(),
        sources: {
          create: {
            workstationId: session.workstationId,
            source: 'IMPORT',
            reference: 'v7:tikhub:import:' + randomUUID(),
            evidence: { kind: 'UID', first: true },
          },
        },
      },
    });
    const owned = await call('claim', wire.creators.claim.request);
    assert.equal(owned.result, 'OWNED_HERE');
    assert.equal(await db.matrixSourceOrder.count(), 0);
    process.env.NODE_ENV = 'test';
    process.env.MATRIX_COLLECTION_PROVIDER = 'mock';
    assert.equal((await request(root + 'workspace', undefined, headers)).status, 409);
    process.env.NODE_ENV = 'production';
    process.env.MATRIX_COLLECTION_PROVIDER = 'tikhub';
    const grant = await call('authorize', wire.catalog.profile.intent, 201);
    const { version, requestId, orderId, executionId, keyVersion } = grant;
    const message = { version, requestId, orderId, executionId, keyVersion, provider: 'tikhub' };
    await call('dispatch', { ...message, executionId: randomUUID() }, 409);
    process.env.MATRIX_TIKHUB_BALANCE_ACCOUNT_ID = 'other-account';
    await call('dispatch', message, 409);
    process.env.MATRIX_TIKHUB_BALANCE_ACCOUNT_ID = accountId;
    process.env.MATRIX_TIKHUB_KEY_VERSION = 'wrong-version';
    await call('dispatch', message, 409);
    process.env.MATRIX_TIKHUB_KEY_VERSION = message.keyVersion;
    const delivered = await call('dispatch', message);
    assert.ok(delivered.apiKey === token);
    await call('dispatch', message, 409);
    let calls = 0;
    const supplier = createServer({ key: readFileSync(key), cert: ca }, (req, res) => {
      if (req.headers.authorization !== 'Bearer ' + token) {
        res.writeHead(403);
        res.end();
        return;
      }
      calls++;
      res.writeHead(200);
      res.end('{}');
    });
    await new Promise((done) => supplier.listen(0, '127.0.0.1', done));
    const direct = (credential) =>
      new Promise((resolve, reject) => {
        const req = https(
          'https://127.0.0.1:' + supplier.address().port + '/mock-profile',
          { ca, agent: false, headers: { authorization: 'Bearer ' + credential } },
          (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
          },
        );
        req.once('error', reject);
        req.end();
      });
    try {
      const another = (suffix) => ({
        ...wire.catalog.profile.intent,
        requestId: randomUUID(),
        params: { platform: 'douyin', secUserId: suffix },
      });
      const issue = await call('authorize', another('profile-b'), 201, other);
      const msg = ({ version, requestId, orderId, executionId, keyVersion }) => ({
        version,
        requestId,
        orderId,
        executionId,
        keyVersion,
        provider: 'tikhub',
      });
      await call('dispatch', msg(issue), 403);
      const second = await call('dispatch', msg(issue), 200, other);
      assert.ok(second.apiKey === delivered.apiKey);
      assert.deepEqual(
        await Promise.all([direct(delivered.apiKey), direct(second.apiKey)]),
        [200, 200],
      );
      const pending = await call('authorize', another('revoked'), 201, other);
      assert.equal(
        (
          await request(
            '/matrix/workstations/disable',
            { workstationId: other.workstationId, revision: '0' },
            { ...operator, origin: settings.FRONTEND_URL },
          )
        ).status,
        200,
      );
      await call('dispatch', msg(pending), 403, other);
      await call('workspace', undefined, 403, other);
      assert.equal((await call('workspace')).workstationId, session.workstationId);
      assert.equal(calls, 2);
      console.log(
        'PASS 01-02.11 两台真实配对会话同一模拟 Key、直连回环 HTTPS 两包、错站和撤权零新增',
      );
    } finally {
      await new Promise((done) => supplier.close(done));
    }
    const { screening } = await import('./matrix-discovery.screening.mjs');
    await screening({ db, call, stationProof, grant, assignmentId: owned.assignment.assignmentId });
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
    delete process.env.MATRIX_TIKHUB_BALANCE_ACCOUNT_ID;
    delete process.env.MATRIX_TIKHUB_KEY_VERSION;
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
