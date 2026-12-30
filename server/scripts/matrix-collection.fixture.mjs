// Explicit local integration runs only. No inherited DB, Docker context or provider.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const wire = require('../contracts/fixtures/collection-v1.json');
export const station = require('../contracts/fixtures/workstation-v1.json');
const root = fileURLToPath(new URL('../', import.meta.url));
const secret = () => randomBytes(24).toString('hex');
const config = mkdtempSync(join(tmpdir(), 'matrix-collection-'));
let password = secret();
const containers = [];
function docker(...args) {
  return execFileSync('docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
    env: { PATH: process.env.PATH, DOCKER_CONFIG: config, POSTGRES_PASSWORD: password },
  }).trim();
}
function start(image, port, ...args) {
  const id = docker(
    'run',
    '--pull=never',
    '--rm',
    '-d',
    '-p',
    '127.0.0.1::' + port,
    ...args,
    image,
  );
  assert.match(id, /^[a-f0-9]{64}$/);
  containers.push(id);
  const address = docker('port', id, port + '/tcp');
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  return { id, address };
}
process.once('SIGINT', () => process.exit(130));
process.once('SIGTERM', () => process.exit(143));
process.once('exit', () => {
  try {
    if (containers.length) docker('stop', '-t', '1', ...containers);
  } finally {
    rmSync(config, { recursive: true, force: true });
  }
});
export function prisma(...args) {
  return execFileSync(process.execPath, ['node_modules/prisma/build/index.js', ...args], {
    cwd: root,
    stdio: 'pipe',
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: process.env.DATABASE_URL,
      CHECKPOINT_DISABLE: '1',
    },
  });
}
export const schema = 'libraries/nestjs-libraries/src/database/prisma/schema.prisma';
export async function database(profile) {
  // The daily lab opts into a private local data directory. Tests default to tmpfs.
  let storage = ['--tmpfs', '/var/lib/postgresql/data'];
  if (profile) {
    assert(profile.startsWith('/') && !profile.includes(','));
    const directory = join(profile, 'postgres');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = join(profile, 'postgres.local');
    if (!existsSync(file)) writeFileSync(file, password, { mode: 0o600, flag: 'wx' });
    password = readFileSync(file, 'utf8');
    assert.match(password, /^[0-9a-f]{48}$/);
    // Reject a second writer before a second database can mount this profile.
    const name = 'matrix-lab-' + createHash('sha256').update(directory).digest('hex').slice(0, 20);
    storage = [
      '--name',
      name,
      '--user',
      process.getuid() + ':' + process.getgid(),
      '--mount',
      'type=bind,src=' + directory + ',dst=/var/lib/postgresql/data',
    ];
  }
  const pg = start(
    'postgres:16-alpine',
    5432,
    ...storage,
    '-e',
    'POSTGRES_PASSWORD',
    '-e',
    'POSTGRES_DB=collection',
  );
  const redis = start('redis:8.2.10-bookworm', 6379, '--tmpfs', '/data');
  for (let i = 0; ; i++) {
    try {
      docker('exec', pg.id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'collection');
      assert.equal(docker('exec', redis.id, 'redis-cli', 'PING'), 'PONG');
      break;
    } catch (error) {
      if (i > 80) throw error;
      await delay(200);
    }
  }
  Object.assign(process.env, {
    DATABASE_URL: 'postgresql://postgres:' + password + '@' + pg.address + '/collection',
    REDIS_URL: 'redis://' + redis.address,
    FRONTEND_URL: 'http://127.0.0.1:4200',
    JWT_SECRET: secret(),
    NOT_SECURED: 'true',
    TEMPORAL_ADDRESS: '127.0.0.1:7233',
    TEMPORAL_NAMESPACE: 'matrix-collection-test',
  });
  const command = (...args) => docker('exec', redis.id, 'redis-cli', ...args);
  return {
    redis: command,
    async restartRedis() {
      docker('restart', '-t', '1', redis.id);
      const address = docker('port', redis.id, '6379/tcp');
      assert.match(address, /^127\.0\.0\.1:\d+$/);
      process.env.REDIS_URL = 'redis://' + address;
      for (let i = 0; ; i++) {
        try {
          if (command('PING') === 'PONG') return;
        } catch (error) {
          if (i > 60) throw error;
        }
        if (i > 60) throw new Error('isolated Redis did not restart');
        await delay(100);
      }
    },
  };
}
const dist = '../apps/backend/dist/';
export const domain = (name) => require(dist + 'libraries/nestjs-libraries/src/matrix/' + name);
export async function api(trusted = true, offlineStorage) {
  const { Test } = require('@nestjs/testing');
  const { MatrixApiModule } = require(dist + 'apps/backend/src/matrix/api.module.js');
  const { configureApi } = require(dist + 'apps/backend/src/matrix/http.js');
  const { PrismaService } = require(dist +
    'libraries/nestjs-libraries/src/database/prisma/prisma.service.js');
  const connections = new Map();
  const builder = Test.createTestingModule({ imports: [MatrixApiModule] });
  if (offlineStorage) builder.overrideProvider(PrismaService).useValue(offlineStorage);
  if (trusted)
    builder.overrideProvider('MATRIX_WORKSTATION_IDENTITY').useValue({
      resolve: (req) => connections.get(req.socket.remotePort),
    });
  const module = await builder.compile();
  const app = module.createNestApplication();
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  // One connection per request. Bind identity before writing, never through a client header.
  const call = (actor, path, body, status = 200, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        base + wire.basePath + path,
        {
          agent: false,
          method: body === undefined ? 'GET' : 'POST',
          headers: { 'content-type': 'application/json', ...headers },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            try {
              if (status)
                assert.equal(
                  res.statusCode,
                  status,
                  path + ' returned ' + res.statusCode + ' expected ' + status,
                );
              const value = JSON.parse(data);
              resolve(status ? value : { status: res.statusCode, value });
            } catch (err) {
              reject(err);
            }
          });
        },
      );
      req.once('error', reject);
      req.on('socket', (socket) =>
        socket.once('connect', () => {
          const port = socket.localPort;
          connections.set(port, actor);
          req.once('close', () => connections.delete(port));
          req.end(body === undefined ? undefined : JSON.stringify(body));
        }),
      );
    });
  const callRaw = (actor, path, raw, status = 200, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        base + wire.basePath + path,
        {
          agent: false,
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(raw),
            ...headers,
          },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            try {
              if (status)
                assert.equal(
                  res.statusCode,
                  status,
                  path + ' returned ' + res.statusCode + ' expected ' + status,
                );
              const value = data ? JSON.parse(data) : null;
              resolve(status ? value : { status: res.statusCode, value });
            } catch (err) {
              reject(err);
            }
          });
        },
      );
      req.once('error', reject);
      req.on('socket', (socket) =>
        socket.once('connect', () => {
          const port = socket.localPort;
          connections.set(port, actor);
          req.once('close', () => connections.delete(port));
          req.end(raw);
        }),
      );
    });
  return {
    app,
    call,
    callRaw,
    db: app.get(PrismaService),
    devices: app.get(domain('devices').MatrixDevices),
  };
}
