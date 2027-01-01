// Explicit isolated run. No existing database, provider, login, Docker context or tenant.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { database, prisma, schema, station } from './matrix-collection.fixture.mjs';

const require = createRequire(import.meta.url);
const temporal = process.env.MATRIX_TEST_TEMPORAL || 'temporal';
const dist = '../apps/backend/dist/';
const loopback = '127.0.0.1';
async function freePort() {
  const s = createServer().listen(0, loopback);
  await once(s, 'listening');
  const port = s.address().port;
  await new Promise((resolve) => s.close(resolve));
  assert.ok(port > 5399);
  return port;
}

async function run() {
  const lab = await database();
  prisma('db', 'push', '--skip-generate', '--schema', schema);
  const port = await freePort();
  const env = { PATH: process.env.PATH };
  const namespace = 'ws-' + randomUUID();
  const address = loopback + ':' + port;
  Object.assign(process.env, {
    TEMPORAL_ADDRESS: address,
    TEMPORAL_NAMESPACE: namespace,
    TEMPORAL_TLS: 'false',
    FRONTEND_URL: 'http://' + loopback + ':' + (await freePort()),
  });
  delete process.env.TEMPORAL_API_KEY;
  delete process.env.MATRIX_TIKHUB_API_KEY;
  process.env.NODE_ENV = 'test';
  process.env.MATRIX_COLLECTION_PROVIDER = 'mock';
  const flags = ['--disable-config-env', '--disable-config-file'];
  const child = spawn(
    temporal,
    [
      'server',
      'start-dev',
      ...flags,
      '--ip',
      loopback,
      '--port',
      String(port),
      '--namespace',
      namespace,
      '--headless',
    ],
    { env, stdio: 'ignore' },
  );
  await once(child, 'spawn');
  process.once('exit', () => child.kill());
  let app;
  try {
    for (let i = 0; ; i++) {
      try {
        execFileSync(
          temporal,
          [
            'operator',
            'cluster',
            'health',
            ...flags,
            '--address',
            address,
            '--command-timeout',
            '1s',
          ],
          { env, stdio: 'ignore' },
        );
        break;
      } catch {
        if (i > 30) throw Error('local Temporal not ready');
        await wait(150);
      }
    }
    const { NestFactory } = require('@nestjs/core');
    const { AppModule } = require(dist + 'apps/backend/src/app.module');
    const { configureApi } = require(dist + 'apps/backend/src/matrix/http');
    const { PrismaService } = require(dist +
      'libraries/nestjs-libraries/src/database/prisma/prisma.service');
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    configureApi(app);
    await app.listen(0, loopback);
    let base = await app.getUrl();
    const db = app.get(PrismaService);
    await db.organization.create({ data: { id: station.organizationId, name: '演练矩阵' } });
    const prefix = '/api/account/v1/workstations/';
    const post = async (path, body, status = 200, headers = {}) => {
      const res = await fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(6000),
      });
      assert.equal(res.status, status, path + ' returned ' + res.status + ' expected ' + status);
      return res.json();
    };
    if (process.argv.includes('--profile')) {
      const { stationLab } = await import('./matrix-workstation.s7.mjs');
      const { profileCases } = await import('./matrix-profile.postgres.mjs');
      await profileCases(await stationLab({ base, prefix, db, lab }));
      return;
    }
    if (process.argv.includes('--phase1') || process.argv.includes('--discovery')) {
      const { stationLab } = await import('./matrix-workstation.s7.mjs');
      const { verifyPhase1 } = await import('./matrix-collection.phase1.mjs');
      const initial = await stationLab({ base, prefix, db, lab });
      const restart = async () => {
        const port = Number(new URL(base).port);
        await app.close();
        app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
        configureApi(app);
        await app.listen(port, loopback);
      };
      if (process.argv.includes('--discovery')) {
        const { discovery } = await import('./matrix-discovery.postgres.mjs');
        await discovery({ ...initial, restart });
      } else await verifyPhase1({ ...initial, restart, service: (type) => app.get(type) });
      return;
    }
    if (process.argv.includes('--admin')) {
      const { stationLab } = await import('./matrix-workstation.s7.mjs');
      const { verifyAdmin } = await import('./matrix-collection.admin.mjs');
      await verifyAdmin(await stationLab({ base, prefix, db, lab }));
      return;
    }
    if (process.argv.includes('--tls-check')) {
      const { stationLab } = await import('./matrix-workstation.s7.mjs');
      const { tlsLab } = await import('./matrix-collection.tls.mjs');
      await tlsLab(await stationLab({ base, prefix, db, lab }));
      return;
    }
    if (process.argv.includes('--ready')) {
      const { stationLab } = await import('./matrix-workstation.s7.mjs');
      const { verifyReady } = await import('./matrix-collection.ready.mjs');
      await verifyReady(await stationLab({ base, prefix, db, lab }));
      return;
    }
    if (process.argv.includes('--fees')) {
      const { stationLab } = await import('./matrix-workstation.s7.mjs');
      const { verifyFees } = await import('./matrix-collection.fees.mjs');
      await verifyFees(await stationLab({ base, prefix, db, lab }));
      return;
    }
    if (process.argv.includes('--unified')) {
      const { stationLab } = await import('./matrix-workstation.s7.mjs');
      const { unified } = await import('./matrix-collection.unified.mjs');
      await unified(await stationLab({ base, prefix, db, lab }));
      return;
    }
    if (process.argv.includes('--s7')) {
      const { verifyRegressions } = await import('./matrix-workstation.s7.mjs');
      const second = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
      try {
        configureApi(second);
        await second.listen(0, loopback);
        await verifyRegressions({ base, peer: await second.getUrl(), prefix, db, lab });
      } finally {
        await second.close();
      }
      return;
    }
    const { apply, challenge } = station.pairing;
    const pending = await post(prefix + 'pairing/apply', apply.request);
    assert.equal(pending.state, apply.response.state);
    assert.match(pending.code, /^\d{6}$/);
    assert.ok(!('accessToken' in pending));
    assert.equal(
      (await post(prefix + 'pairing/challenge', challenge.request, 403)).code,
      'PAIRING_DENIED',
    );
    assert.equal(await db.matrixWorkstation.count(), 0);
    console.log('PASS 真实根应用 · 合法申请待批，未批不能获取挑战或身份');
    const { cases } = await import('./matrix-workstation.cases.mjs');
    const restart = await cases({ base, prefix, db, post, app, lab });
    await app.close();
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    configureApi(app);
    await app.listen(0, loopback);
    base = await app.getUrl();
    await restart();
  } finally {
    child.kill();
    await app?.close();
  }
}

try {
  await run();
  process.exit(0);
} catch (e) {
  console.error(
    e.name,
    e.code ?? '',
    e.message.split('\n')[0].replace(/\w+:\/\/[^ ]+/g, '[redacted]'),
    e.stack
      .split('\n')
      .filter(
        (s) =>
          s.includes('matrix-workstation') ||
          s.includes('matrix-profile') ||
          s.includes('matrix-collection.admin'),
      )
      .slice(0, 3)
      .join('\n'),
  );
  process.exit(1);
}
