// Local runner for the actual Matrix application. Only the provider is synthetic.
// Never inherit a remote database, credentials, or the production environment.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const server = join(repo, 'server');
const profile = resolve(process.env.MATRIX_PROFILE_DIR);
const require = createRequire(join(server, 'package.json'));
const host = '127.0.0.1';
// Browser tests fork this same process on fresh ports, with an empty temporary home.
const disposable = process.argv[2] === '--test' && typeof process.send === 'function';
const webPort = disposable ? await checkPort(0) : 5417;
const apiPort = disposable ? await checkPort(0) : 5418;
const vitePort = disposable ? await checkPort(0) : 5297;
const web = 'http://' + host + ':' + webPort;
const api = 'http://' + host + ':' + apiPort;
const accountFile = join(profile, 'workbench.json');
const provisioning = join(profile, 'initializing.json');
const sessionFile = join(profile, 'session.local');
const stationFile = join(profile, 'station.json');
const tools = join(repo, 'scripts/postiz-tools/node_modules/.bin');
const temporal = process.env.MATRIX_TEST_TEMPORAL;
const childEnv = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  NEXT_TELEMETRY_DISABLED: '1',
  CHECKPOINT_DISABLE: '1',
  npm_config_offline: 'true',
};
const children = new Set();
let app;
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  const deadline = setTimeout(() => process.exit(code || 1), 8000);
  Promise.resolve(app?.close())
    .catch(() => (code = 1))
    .finally(() => {
      clearTimeout(deadline);
      process.exit(code);
    });
}
function launch(command, args, cwd, env = childEnv) {
  const child = spawn(command, args, { cwd, env, stdio: 'inherit' });
  children.add(child);
  child.once('error', () => stop(1));
  child.once('exit', () => {
    children.delete(child);
    if (!stopping) stop(1);
  });
  return child;
}
async function checkPort(port) {
  const socket = createServer().listen(port, host);
  await once(socket, 'listening');
  const actual = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return actual;
}
async function startTemporal() {
  const address = host + ':' + (await checkPort(0));
  const namespace = 'matrix-dev-' + randomUUID();
  const flags = ['--disable-config-env', '--disable-config-file'];
  launch(
    temporal,
    [
      'server',
      'start-dev',
      ...flags,
      '--ip',
      host,
      '--port',
      address.split(':')[1],
      '--namespace',
      namespace,
      '--headless',
      '--log-level',
      'error',
    ],
    profile,
  );
  for (let attempt = 0; ; attempt++) {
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
        { env: childEnv, stdio: 'ignore' },
      );
      break;
    } catch {
      if (attempt >= 40) throw Error('Temporal');
      await wait(200);
    }
  }
  Object.assign(process.env, {
    TEMPORAL_ADDRESS: address,
    TEMPORAL_NAMESPACE: namespace,
    TEMPORAL_TLS: 'false',
  });
}

function readProfile() {
  const dir = lstatSync(profile);
  assert(
    dir.isDirectory() &&
      realpathSync(profile) === profile &&
      dir.uid === process.getuid() &&
      !(dir.mode & 0o077),
  );
  for (const file of [
    accountFile,
    stationFile,
    provisioning,
    sessionFile,
    join(profile, 'postgres.local'),
  ]) {
    if (existsSync(file)) {
      const meta = lstatSync(file);
      assert(meta.isFile() && meta.uid === dir.uid && !(meta.mode & 0o077));
    }
  }
  if (existsSync(join(profile, 'postgres'))) {
    assert(lstatSync(join(profile, 'postgres')).isDirectory());
    assert(existsSync(accountFile) || existsSync(provisioning));
    if (existsSync(accountFile)) assert(existsSync(join(profile, 'postgres.local')));
  }
  if (!existsSync(accountFile)) {
    assert(!existsSync(stationFile));
    // Only a profile started by us may retry a partially initialized empty DB.
    if (!existsSync(provisioning)) {
      writeFileSync(
        provisioning,
        JSON.stringify({
          organizationId: randomUUID(),
          email: 'matrix-preview@example.test',
          password: randomBytes(20).toString('hex'),
        }),
        { flag: 'wx', mode: 0o600 },
      );
    }
    return null;
  }
  assert(existsSync(join(profile, 'postgres', 'PG_VERSION')));
  const stored = JSON.parse(readFileSync(accountFile, 'utf8'));
  assert(typeof stored.organizationId === 'string' && stored.organizationId);
  if (existsSync(stationFile)) {
    const install = JSON.parse(readFileSync(stationFile, 'utf8'));
    assert(install.root === api && install.organizationId === stored.organizationId);
  }
  return stored;
}
async function seed(db, existing) {
  const orgName = 'VideoHub Matrix · 本地预览';
  if (existing) {
    const org = await db.organization.findUnique({
      where: { id: existing.organizationId },
      select: { name: true },
    });
    assert.equal(org?.name, orgName);
    return existing.organizationId;
  }
  const { organizationId, email, password } = JSON.parse(readFileSync(provisioning, 'utf8'));
  assert(
    typeof organizationId === 'string' &&
      email === 'matrix-preview@example.test' &&
      /^[a-f0-9]{40}$/.test(password),
  );
  const { AuthService } = require('./apps/backend/dist/libraries/helpers/src/auth/auth.service');
  const hash = AuthService.hashPassword(password);
  await db.$transaction(async (tx) => {
    const found = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    });
    if (found) {
      assert.equal(found.name, orgName);
      return; // The seed transaction already committed, only publication was interrupted.
    }
    assert.equal(await tx.organization.count(), 0);
    await tx.organization.create({ data: { id: organizationId, name: orgName } });
    await tx.matrixSourceAccount.create({
      data: {
        id: randomUUID(),
        keyVersion: 'dev-mock',
        accountRate: 10,
        endpointRate: 5,
        paused: false,
        upper: 1000n,
        price: 1000n,
        balance: 10000000n,
        policies: { create: { organizationId, version: 'p1', batchId: 'local-v1' } },
      },
    });
    await tx.user.create({
      data: {
        name: '本地管理员',
        email,
        providerName: 'LOCAL',
        password: hash,
        activated: true,
        timezone: 0,
        organizations: { create: { role: 'ADMIN', organizationId } },
      },
    });
  });
  renameSync(provisioning, accountFile);
  return organizationId;
}
async function run() {
  assert(process.platform === 'linux' && process.env.MATRIX_COLLECTION_PROVIDER === 'mock');
  assert(
    !process.env.DATABASE_URL &&
      !process.env.REDIS_URL &&
      !process.env.MATRIX_TIKHUB_API_KEY &&
      !process.env.TEMPORAL_API_KEY,
  );
  for (const directory of [server, join(server, 'apps/frontend'), join(server, 'apps/backend')]) {
    for (const name of [
      '.env',
      '.env.local',
      '.env.development',
      '.env.development.local',
      '.env.production',
      '.env.production.local',
    ]) {
      if (existsSync(join(directory, name))) throw Error('isolated checkout required');
    }
  }
  const existing = readProfile();
  if (disposable) assert(!existing && !existsSync(join(profile, 'postgres')));
  for (const port of [webPort, apiPort, vitePort]) await checkPort(port);
  // Reuse only the loopback container lifecycle. No test identity provider, test
  // controllers or alternate collection logic are mounted.
  const { database, prisma, schema } = await import(
    '../../server/scripts/matrix-collection.fixture.mjs'
  );
  await database(disposable ? undefined : profile);
  if (!existsSync(sessionFile))
    writeFileSync(sessionFile, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  const localSecret = readFileSync(sessionFile, 'utf8');
  if (!/^[a-f0-9]{64}$/.test(localSecret)) throw Error('invalid local profile');
  process.env.JWT_SECRET = localSecret;
  await startTemporal();
  if (!existing) prisma('db', 'push', '--skip-generate', '--schema', schema);
  Object.assign(process.env, {
    FRONTEND_URL: web,
    PORT: String(apiPort),
    NODE_ENV: 'development',
    TZ: 'UTC',
  });
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('./apps/backend/dist/apps/backend/src/app.module');
  const { configureApi } = require('./apps/backend/dist/apps/backend/src/matrix/http');
  const {
    PrismaService,
  } = require('./apps/backend/dist/libraries/nestjs-libraries/src/database/prisma/prisma.service');
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configureApi(app);
  const organizationId = await seed(app.get(PrismaService), existing);
  if (!existsSync(stationFile))
    writeFileSync(
      stationFile,
      JSON.stringify({
        root: api,
        organizationId,
        deviceName: 'Matrix 开发工作站',
      }),
      { flag: 'wx', mode: 0o600 },
    );
  await app.listen(apiPort, host);
  launch(
    join(tools, 'node'),
    [require.resolve('next/dist/bin/next'), 'start', '-H', host, '-p', String(webPort)],
    join(server, 'apps/frontend'),
    {
      ...childEnv,
      NODE_ENV: 'production',
      NOT_SECURED: 'true',
      FRONTEND_URL: web,
      NEXT_PUBLIC_BACKEND_URL: api,
      BACKEND_INTERNAL_URL: api,
    },
  );
  launch(
    process.env.MATRIX_VITE_NODE,
    [
      join(repo, 'desktop/node_modules/vite/bin/vite.js'),
      '--config',
      'apps/web/vite.config.ts',
      '--port',
      String(vitePort),
    ],
    join(repo, 'desktop'),
  );
  if (disposable) {
    process.send({ web, api, desktop: 'http://' + host + ':' + vitePort });
    return;
  }
  console.log(
    'Matrix 本机工作区 · 运营管理台 ' +
      web +
      '/overview · API ' +
      api +
      ' · 桌面 5297 · 模拟数据源',
  );
}
if (disposable) process.once('disconnect', () => stop(0));
process.once('SIGTERM', () => stop(0));
process.once('SIGINT', () => stop(0));
run().catch((error) => {
  console.error(
    '本机工作区启动失败。核对端口、隔离配置、构建和数据库目录。',
    error.name,
    error.code || '',
  );
  stop(1);
});
