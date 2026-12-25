// No host network, published ports, real secrets or persistent database.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { releaseFixture } from '../tests/unified/release-support.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const {
  values: { dist, image: existing },
} = parseArgs({
  options: { dist: { type: 'boolean' }, image: { type: 'string' } },
});
if (existing !== undefined && (dist || !/^sha256:[a-f0-9]{64}$/.test(existing)))
  throw new Error('usage: smoke-production.mjs [--dist | --image sha256:<local image ID>]');
const prefix = 'vh-smoke-' + randomUUID();
const pg = 'postgres:17.11-bookworm';
const node = 'node:24.18.0-trixie-slim';
const nginx = 'nginx:alpine';
const image = dist ? node : (existing ?? prefix);
const staging = mkdtempSync(join(tmpdir(), prefix));
const cleanup = [];
const secret = () => randomBytes(32).toString('hex');
const installers = '/var/lib/videohub/installers';
const marker = '/run/backup-status/last-success';
const db = (role) => 'postgresql://vb_' + role + '@localhost/youtube?host=/var/run/postgresql';
const readonly = ['--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges'];
const mount = (source, target, mode = 'ro') => [
  '--mount',
  [
    'type=' + (source.startsWith('/') ? 'bind' : 'volume'),
    'src=' + source,
    'dst=' + target,
    ...(mode === 'ro' ? ['readonly'] : []),
  ].join(','),
];
const deploy = (file, target) => mount(join(root, 'deploy', file), target);
const bundle = dist
  ? [
      ...mount(join(root, 'dist'), '/app/dist'),
      ...deploy('backup.sh', '/app/deploy/backup.sh'),
      '-w',
      '/app',
    ]
  : [];

function run(command, args, input, timeout = 60000) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', input, timeout });
  if (result.error || result.status !== 0)
    throw new Error(
      command + ' ' + args[0] + ' failed: ' + (result.error?.message ?? result.stderr.slice(-2500)),
    );
  return result.stdout.trim();
}
const docker = (...args) => run('docker', args);
function volume(name) {
  const id = docker('volume', 'create', prefix + '-' + name);
  cleanup.push(() => docker('volume', 'rm', id));
  return id;
}
function container(name, args, input, network = 'none') {
  const id = prefix + '-' + name;
  const detached = args.includes('-d');
  cleanup.push(() => docker('rm', '-fv', id));
  const output = run(
    'docker',
    ['run', '--pull=never', '--network', network, '--name', id, ...args],
    input,
  );
  if (!detached) {
    docker('rm', '-v', id);
    cleanup.pop();
  }
  return output;
}
async function dispose() {
  while (cleanup.length) {
    const action = cleanup.pop();
    try {
      await action();
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
    }
  }
  rmSync(staging, { recursive: true, force: true });
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    await dispose();
    process.exit(1);
  });

async function database(name) {
  const socket = volume(name);
  const id = container(name, [
    '-d',
    '-e',
    'POSTGRES_DB=youtube',
    '-e',
    'POSTGRES_PASSWORD=' + secret(),
    ...mount(socket, '/var/run/postgresql', 'rw'),
    ...deploy('pg_hba.conf', '/etc/pg_hba.conf'),
    ...deploy('pg_ident.conf', '/etc/pg_ident.conf'),
    ...deploy('init.sql', '/docker-entrypoint-initdb.d/10-roles.sql'),
    pg,
    'postgres',
    '-c',
    'listen_addresses=',
    '-c',
    'hba_file=/etc/pg_hba.conf',
    '-c',
    'ident_file=/etc/pg_ident.conf',
  ]);
  // Ignore the temporary postmaster used by the image's init scripts.
  for (let i = 0; i < 100; i++) {
    const ready = docker(
      'exec',
      id,
      'sh',
      '-c',
      'test "$(cat /proc/1/comm)" = postgres && pg_isready -q -d youtube && echo ready || true',
    );
    if (ready === 'ready') {
      const sql = (user, role, query) =>
        docker(
          'exec',
          '-u',
          user,
          id,
          'psql',
          '-XAtq',
          '-v',
          'ON_ERROR_STOP=1',
          '-U',
          role,
          '-d',
          'youtube',
          '-c',
          query,
        );
      assert.equal(sql('1', 'vb_owner', 'show server_version_num'), '170011');
      assert.equal(
        sql('33', 'vb_runtime', "select has_schema_privilege(current_user,'public','CREATE')"),
        'f',
      );
      assert.throws(() => sql('33', 'vb_owner', 'select 1'), /Peer authentication failed/);
      return mount(socket, '/var/run/postgresql');
    }
    await sleep(250);
  }
  throw new Error(name + ' did not start');
}

async function smoke() {
  for (const base of [pg, node, nginx]) docker('image', 'inspect', base);
  if (dist) {
    console.warn('DEGRADED --dist: read-only local bundle, no production image verification');
  } else {
    if (!existing) {
      run(
        'docker',
        [
          'build',
          '--builder',
          'default',
          '--pull=false',
          '-f',
          'deploy/Dockerfile',
          '-t',
          image,
          '.',
        ],
        undefined,
        600000,
      );
      cleanup.push(() => docker('image', 'rm', image));
    }
    assert.equal(docker('image', 'inspect', '-f', '{{.Config.User}}', image), '33:33');
  }
  const password = secret();
  const { releases, artifact } = await releaseFixture({ after: (fn) => cleanup.push(fn) });
  const { bytes, metadata } = artifact('2.1.0');
  const source = await database('source');
  const owner = [...readonly, '-u', '1:1', '-e', 'DATABASE_URL=' + db('owner'), ...bundle];
  container('migrate', [...owner, ...source, image, 'node', 'dist/cli.mjs', 'migrate']);
  container(
    'bootstrap',
    ['-i', ...owner, ...source, image, 'node', 'dist/cli.mjs', 'bootstrap-admin'],
    password,
  );
  console.log('PG 17.11 peer roles, owner migration and bootstrap OK');

  const archive = volume('archive'),
    status = volume('status'),
    files = volume('files');
  // The offline Node image has no pg_dump. Run the same CLI with the PG image's clients.
  const tools = dist ? volume('tools') : null;
  container('permissions', [
    ...mount(archive, '/archives', 'rw'),
    ...mount(status, '/status', 'rw'),
    ...mount(files, installers, 'rw'),
    ...(dist ? mount(tools, '/tools', 'rw') : []),
    node,
    'sh',
    '-ec',
    'chown 1:1 /archives /status; chmod 700 /archives; chown 33:33 ' +
      installers +
      (dist ? '; cp /usr/local/bin/node /tools/' : ''),
  ]);
  const maintenance = [...owner, ...(dist ? mount(tools, '/tools') : [])];
  const client = dist
    ? ['--entrypoint', 'sh', '-e', 'PATH=/tools:/usr/lib/postgresql/17/bin:/usr/bin:/bin', pg]
    : [image, 'sh'];
  container('backup', [
    ...maintenance,
    ...source,
    ...mount(archive, '/archives', 'rw'),
    ...mount(status, '/run/backup-status', 'rw'),
    '-e',
    'YOUTUBE_BACKUP_DIR=/archives',
    '-e',
    'YOUTUBE_BACKUP_STATUS_FILE=' + marker,
    ...client,
    '/app/deploy/backup.sh',
  ]);
  const restored = await database('restored');
  container('restore', [
    ...maintenance,
    ...restored,
    ...mount(archive, '/archives'),
    ...client,
    '-ec',
    'pg_restore --exit-on-error --no-owner --no-acl -d "$DATABASE_URL" /archives/videohub-*.dump',
  ]);
  console.log('backup.sh and restore into a fresh PG 17.11 cluster OK');

  const cert = join(staging, 'fullchain.pem');
  run('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=example.com',
    '-addext',
    'subjectAltName=DNS:example.com',
    '-keyout',
    join(staging, 'privkey.pem'),
    '-out',
    cert,
  ]);
  const app = container('runtime', [
    '-d',
    ...readonly,
    ...restored,
    ...bundle,
    '--add-host=example.com:127.0.0.1',
    ...mount(files, installers, 'rw'),
    ...mount(status, '/run/backup-status'),
    ...mount(cert, '/test-ca.pem'),
    '-e',
    'DATABASE_URL=' + db('runtime'),
    '-e',
    'YOUTUBE_ORIGIN=https://example.com',
    '-e',
    'YOUTUBE_CSRF_SECRET=' + secret(),
    '-e',
    'YOUTUBE_BACKUP_STATUS_FILE=' + marker,
    '-e',
    'YOUTUBE_RELEASE_DIR=' + installers,
    '-e',
    'YOUTUBE_UPDATE_PUBKEY=' + releases.publicKey,
    ...(dist ? ['-u', '33:33', image, 'node', 'dist/server.mjs'] : [image]),
  ]);
  docker(
    'exec',
    app,
    'sh',
    '-ec',
    'test "$(id -u)" = 33 && test ! -e /app/src && test ! -e /app/node_modules && test ! -w /tmp',
  );
  // Log the final URI so Node's own Range implementation cannot mask a missing internal redirect.
  const log = join(staging, 'smoke.conf');
  writeFileSync(log, "log_format smoke '$status $uri'; access_log /dev/stdout smoke;\n");
  const proxy = container(
    'nginx',
    [
      '-d',
      '--read-only',
      '--tmpfs=/var/cache/nginx',
      '--tmpfs=/var/run',
      ...mount(staging, '/etc/letsencrypt/live/example.com'),
      ...mount(log, '/etc/nginx/conf.d/00-smoke.conf'),
      ...deploy('nginx.conf', '/etc/nginx/conf.d/default.conf'),
      ...mount(files, installers),
      nginx,
    ],
    undefined,
    'container:' + app,
  );
  docker('exec', proxy, 'nginx', '-t');
  console.log(
    run(
      'docker',
      [
        'exec',
        '-i',
        '-e',
        'NODE_EXTRA_CA_CERTS=/test-ca.pem',
        app,
        'node',
        '--input-type=module',
        '-e',
        'await (' + probe.toString() + ')()',
      ],
      JSON.stringify({ password, metadata, bytes: bytes.toString('base64') }),
    ),
  );
  assert.ok(
    docker('logs', proxy)
      .split('\n')
      .includes('206 /_videohub_installer/' + metadata.sha256 + '.exe'),
    'Nginx did not serve the internal Range',
  );
  console.log('Nginx internal Range redirect OK');
}
try {
  await smoke();
} finally {
  await dispose();
}

// Executed by Node inside the network-isolated runtime. Only test data travels over stdin.
async function probe() {
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync, readdirSync } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  const { setTimeout: sleep } = await import('node:timers/promises');
  const { password, metadata, bytes } = JSON.parse(readFileSync(0, 'utf8'));
  const payload = Buffer.from(bytes, 'base64');
  const origin = 'https://example.com';
  const latest = '/api/desktop/v1/updates/latest';
  const releases = '/admin-api/desktop-releases';
  async function request(path, status = 200, options = {}) {
    const response = await fetch(origin + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      ...options,
    });
    assert.equal(response.status, status, path + ' returned ' + response.status);
    return response;
  }
  for (let i = 0; ; i++) {
    try {
      await request('/ready');
      break;
    } catch (error) {
      if (i === 40) throw error;
      await sleep(250);
    }
  }
  await request('/health');
  assert.match(await (await request('/admin')).text(), /VideoHub/);
  const headers = { origin, 'content-type': 'application/json' };
  const post = (path, value, status) =>
    request(path, status, { method: 'POST', headers, body: JSON.stringify(value) });
  const login = await post('/admin-api/auth/login', { password });
  const cookie = login.headers.getSetCookie()[0];
  assert.ok(cookie.includes('; Secure'));
  headers.cookie = cookie.split(';')[0];
  headers['x-csrf-token'] = (await login.json()).csrf;
  const operations = await (await request('/admin-api/operations', 200, { headers })).json();
  assert.equal(operations.backup.state, 'recent');
  assert.equal(operations.power, false);
  assert.equal(operations.updates, true);
  console.log('TLS, health, readiness, restored admin and backup marker OK');

  await request(latest, 204);
  const upload = (body, status) =>
    request(releases + '/upload', status, {
      method: 'POST',
      body,
      headers: {
        ...headers,
        'content-type': 'application/octet-stream',
        'x-release-metadata': Buffer.from(JSON.stringify(metadata)).toString('base64'),
      },
    });
  await upload(Buffer.alloc(payload.length), 400);
  await upload(payload, 200);
  await request(latest, 204);
  const { items } = await (await request(releases, 200, { headers })).json();
  assert.equal(items.length, 1);
  const draft = releases + '/' + items[0].id;
  await post(draft + '/publish', { revision: 0, mandatory: true, notes: 'smoke' });
  const manifest = await (await request(latest)).json();
  assert.equal(manifest.minimum_version, metadata.version);
  const file = '/downloads/desktop/' + metadata.version + '/' + metadata.sha256 + '.exe';
  assert.equal(manifest.version, metadata.version);
  const platform = manifest.platforms['windows-x86_64'];
  assert.equal(platform.sha256, metadata.sha256);
  assert.equal(platform.size, payload.length);
  assert.equal(platform.url, origin + file);
  assert.equal(platform.signature, metadata.signature);
  await request('/_videohub_installer/' + metadata.sha256 + '.exe', 404);
  const head = await request(file, 200, { method: 'HEAD' });
  assert.equal(head.headers.get('content-length'), String(payload.length));
  assert.deepEqual(Buffer.from(await (await request(file)).arrayBuffer()), payload);
  const range = await request(file, 206, { headers: { range: 'bytes=7-21' } });
  assert.equal(range.headers.get('content-range'), 'bytes 7-21/' + payload.length);
  assert.match(range.headers.get('cache-control'), /no-store/);
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), payload.subarray(7, 22));
  await request(file, 416, { headers: { range: 'bytes=' + payload.length + '-' } });
  await post(draft + '/withdraw', { revision: 0 }, 409);
  await request(latest);
  await post(draft + '/withdraw', { revision: 1 });
  await request(file, 404);
  await request(latest, 204);
  console.log('Upload, publication, Range, withdrawal and download revocation OK');

  for (const name of [
    'favicon.ico',
    'videohub-logo.svg',
    'videohub-icon.png',
    'videohub-favicon.png',
    'videobuddy-icon.png',
    'videobuddy-favicon.png',
  ]) {
    const icon = await request('/' + name);
    assert.match(icon.headers.get('content-type'), /^image\//);
    assert.ok(
      Buffer.from(await icon.arrayBuffer()).equals(readFileSync('dist/admin/' + name)),
      name,
    );
  }
  const fonts = await (await request('/assets/fonts/manifest.json')).json();
  const paths = readdirSync('dist/admin/assets').filter((name) => name.endsWith('.woff2'));
  assert.ok(paths.length);
  const hashes = new Set();
  for (const name of paths) {
    const font = await request('/assets/' + name);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    hashes.add(
      createHash('sha256')
        .update(Buffer.from(await font.arrayBuffer()))
        .digest('hex'),
    );
  }
  for (const { path, sha256 } of fonts.files) {
    if (path.endsWith('.woff2')) assert.ok(hashes.has(sha256), path);
    else {
      assert.ok(path.endsWith('/OFL.txt'));
      const license = await request('/assets/fonts/' + path);
      assert.equal(license.headers.get('content-type'), 'text/plain; charset=utf-8');
      assert.equal(
        createHash('sha256')
          .update(Buffer.from(await license.arrayBuffer()))
          .digest('hex'),
        sha256,
      );
    }
  }
  await request('/assets/fonts/inter/other.txt', 404);
  console.log('Root icons, licenses and ' + paths.length + ' offline fonts OK');
}
