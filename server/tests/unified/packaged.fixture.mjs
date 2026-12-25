import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import pg from 'pg';
import { disposableDatabase } from './database.mjs';

import { openPowerRelay } from './power-support.mjs';
const smtp = process.env.YOUTUBE_TEST_SMTP_DIR;
const reviewImage =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCCgAAAGkAPEs1jEqAAAAAElFTkSuQmCC';
function device() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const public_key = publicKey
    .export({ type: 'spki', format: 'der' })
    .subarray(-32)
    .toString('hex');
  return (session) => ({
    public_key,
    signature: sign(null, Buffer.from('videobuddy-device-v1:' + session), privateKey).toString(
      'hex',
    ),
  });
}
async function ephemeralPort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

function cli(cwd, env, action, input = '') {
  const run = spawnSync(process.execPath, ['dist/cli.mjs', action], {
    cwd,
    env,
    input,
    stdio: ['pipe', 'ignore', 'inherit'],
    timeout: 30000,
  });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, 'dist/cli.mjs ' + action);
}
function launch(cwd, env) {
  const child = spawn(process.execPath, ['dist/server.mjs'], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const closed = once(child, 'close');
  const ready = Promise.withResolvers();
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    output = (output + chunk).slice(-4096);
    if (output.includes('VIDEOBUDDY_YOUTUBE_READY ' + env.YOUTUBE_ORIGIN)) ready.resolve();
  });
  const deadline = setTimeout(() => ready.reject(Error('packaged server startup timeout')), 15000);
  closed.then(
    ([code, signal]) =>
      ready.reject(Error('packaged server exited before ready (' + (code ?? signal) + ')')),
    ready.reject,
  );
  return {
    ready: ready.promise.finally(() => clearTimeout(deadline)),
    async stop(signal = 'SIGTERM') {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
      const timer = setTimeout(() => child.kill('SIGKILL'), 8000);
      try {
        return await closed;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

test('built service reviews accounts, sends mail, binds and renews cards, and restores personal PowerTokens access', async (t) => {
  const relay = await openPowerRelay(t);
  let running;
  const dbUrl = await disposableDatabase(t, async () => {
    await running?.stop();
  });
  const inspect = new pg.Client({ connectionString: dbUrl });
  await inspect.connect();
  try {
    assert.match((await inspect.query('show server_version')).rows[0].server_version, /^17\./);
  } finally {
    await inspect.end();
  }
  const port = await ephemeralPort(),
    origin = 'http://127.0.0.1:' + port,
    password = randomBytes(20).toString('hex');
  const env = {
    ...relay.env,
    DATABASE_URL: dbUrl,
    PORT: String(port),
    YOUTUBE_ORIGIN: origin,
    YOUTUBE_CSRF_SECRET: randomBytes(32).toString('hex'),
    YOUTUBE_SMTP_TLS: 'smtps',
    YOUTUBE_SMTP_HOST: '127.0.0.1',
    YOUTUBE_SMTP_PORT: process.env.YOUTUBE_TEST_SMTP_PORT,
    YOUTUBE_SMTP_CA_FILE: path.join(smtp, 'smtp-cert.pem'),
    YOUTUBE_FROM: 'fixture@example.test',
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  };
  // Run only the distribution, outside the checkout's node_modules lookup path.
  const cwd = await mkdtemp(path.join(tmpdir(), 'vb-dist-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await cp('dist', path.join(cwd, 'dist'), { recursive: true });
  cli(cwd, env, 'migrate');
  cli(cwd, env, 'bootstrap-admin', password + '\n');
  running = launch(cwd, env);
  await running.ready;
  async function send(route, body, headers = {}, expected = 200) {
    const response = await fetch(origin + route, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'manual',
      body: JSON.stringify(body),
      headers: { origin, 'content-type': 'application/json', ...headers },
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, expected, route);
    return response;
  }
  assert.equal((await (await send('/health')).json()).ready, true);
  for (const route of [
    '/youtube/health',
    '/youtube/admin-api/cards',
    '/api/admin/v1/cards',
    '/unregistered',
    '/register',
    '/api/youtube/v1/unknown',
    '/youtube/register',
  ])
    await send(route, undefined, {}, 404);
  await send('/youtube/api/youtube/v1/challenge', {}, {}, 404);
  for (const action of [
    'challenge',
    'activate',
    'send-code',
    'register',
    'password-login',
    'password-change',
    'password-reset',
    'password-lock',
    'workspace-membership',
    'workspace-resume',
    'key',
    'status',
    'entries',
  ])
    await send('/api/youtube/v1/' + action, {}, {}, 404);
  await send('/admin-api/cards', undefined, {}, 401);
  await send('/admin-api/review-contacts', undefined, {}, 401);
  await send('/admin-api/mail-settings', undefined, {}, 401);
  const login = await send('/admin-api/auth/login', { password });
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const auth = { cookie, 'x-csrf-token': (await login.json()).csrf };
  const admin = async (route, body, expected) =>
    (await send('/admin-api' + route, body, auth, expected)).json();
  await send('/admin-api/cards', { days: 7 }, { cookie }, 403);
  const fallback = await admin('/mail-settings');
  assert.equal(fallback.active, 'custom');
  const { host, port: smtpPort, mode, from } = fallback.profiles.custom;
  await send('/admin-api/mail-settings', {}, { cookie }, 403);
  const storedMail = await admin('/mail-settings', {
    provider: 'custom',
    activate: true,
    host,
    port: smtpPort,
    mode,
    from,
    user: '',
    password: '',
  });
  assert.equal(storedMail.active, 'custom');
  assert.equal(storedMail.profiles.custom.has_proxy, false);
  assert.equal(Object.hasOwn(storedMail.profiles.custom, 'password'), false);
  const originalContacts = await admin('/review-contacts');
  await send('/admin-api/review-contacts', originalContacts, { cookie }, 403);
  const contacts = await admin('/review-contacts', {
    revision: originalContacts.revision,
    message: '请扫码登记邮箱',
    items: [{ label: '本地客服', image: reviewImage }],
  });
  await send('/admin-api/billing/config', undefined, auth, 404);
  await send('/api/youtube/v1/billing/wallet', undefined, {}, 404);
  await send('/api/youtube/ai/v1/models', undefined, {}, 404);
  const card = await admin('/cards', { days: 7 });
  const firstDevice = device();
  let bearer;
  const authorization = (session) => ({ authorization: 'Bearer ' + session });
  const client = async (action, body = {}, expected) =>
    (await send('/api/account/v1/' + action, body, bearer, expected)).json();
  const email = randomUUID() + '@example.test';
  assert.equal((await client('send-code', { email, purpose: 'register' })).sent, true);
  const inbox = path.join(smtp, 'inbox');
  const files = await readdir(inbox);
  assert.equal(files.length, 1);
  const message = await readFile(path.join(inbox, files[0]), 'utf8');
  assert.ok(message.includes(email));
  const code = /\b(\d{6})\b/.exec(
    message.slice(message.indexOf('\r\n\r\n') + 4).replaceAll('=\r\n', ''),
  )?.[1];
  assert.ok(code, 'SMTPS mailbox received a verification code');
  const registered = await client('register', { email, code, password, device: '第一台电脑' });
  assert.ok(Date.parse(registered.session_expires_at) > Date.now() + 6 * 86400000);
  bearer = authorization(registered.session);
  const pending = await client('status', firstDevice(registered.session));
  assert.equal(pending.access, 'pending');
  assert.equal(pending.review_contacts_revision, contacts.revision);
  assert.deepEqual(pending.review_contacts, contacts);
  const brief = await client('status', { access_only: true });
  assert.equal(brief.review_contacts_revision, contacts.revision);
  assert.equal(Object.hasOwn(brief, 'review_contacts'), false);
  await client('activate-card', { code: card.code }, 403);
  await client('entries', {}, 403);
  const { id: member, card: initialCard } = (await admin('/members?review=pending')).items.find(
    (entry) => entry.email === email,
  );
  assert.equal(initialCard, null);
  const memberPath = '/members/' + member;
  await admin(memberPath + '/review', { state: 'rejected' });
  assert.equal((await client('status')).access, 'rejected');
  await admin(memberPath + '/review', { state: 'approved' });
  assert.equal((await client('status')).access, 'activation');
  assert.equal((await client('activate-card', { code: card.code })).activated, true);
  const firstStatus = await client('status');
  assert.equal(firstStatus.access, 'active');
  assert.equal(firstStatus.card_id, card.id);
  assert.equal(firstStatus.points, '123.45678');
  assert.equal(firstStatus.sessions.find((session) => session.current).device, '第一台电脑');
  const model = await client('model-access');
  assert.equal(model.base_url, relay.base + '/v1');
  assert.equal(model.api_key, relay.accounts.get(member).apiKey);
  assert.notEqual(model.api_key, relay.env.YOUTUBE_POWER_TOKEN);
  assert.equal((await client('entries')).entries[0].points, '-90071992547.40993');

  assert.deepEqual(await running.stop(), [0, null]);
  running = launch(cwd, env);
  await running.ready;
  assert.deepEqual(await client('model-access'), model);
  assert.equal(relay.calls.filter(({ action }) => action === 'provision').length, 1);
  const oldBearer = bearer;
  const second = await client('login', { email, password, device: '第二台电脑' });
  const secondProof = device()(second.session);
  bearer = authorization(second.session);
  assert.equal((await client('status', secondProof)).access, 'other_device');
  await client('model-access', {}, 403);
  await admin(memberPath + '/release-device', {});
  assert.equal(relay.accounts.get(member).state.license_enabled, false);
  assert.equal((await client('status')).access, 'activation');
  await client('activate-card', { code: card.code }, 403);
  assert.equal((await client('status', secondProof)).access, 'activation');
  await client('activate-card', { code: card.code });
  const rebound = await client('status');
  assert.equal(rebound.activated_at, firstStatus.activated_at);
  assert.equal(rebound.expires_at, firstStatus.expires_at);
  assert.equal(rebound.points, firstStatus.points);
  const reboundModel = await client('model-access');
  assert.equal(reboundModel.api_key, relay.accounts.get(member).apiKey);
  assert.notEqual(reboundModel.api_key, model.api_key);
  assert.equal(relay.accounts.get(member).state.generation, 2);
  await send('/api/account/v1/entries', {}, oldBearer, 403);
  const expire = new pg.Client({ connectionString: dbUrl });
  await expire.connect();
  try {
    await expire.query("update cards set activated=now()-interval '8 days' where id=$1", [card.id]);
  } finally {
    await expire.end();
  }
  assert.equal((await client('status')).access, 'expired');
  const replacement = await admin('/cards', { days: 15 });
  await client('activate-card', { code: replacement.code });
  await client('activate-card', { code: replacement.code });
  const renewed = await client('status');
  assert.equal(renewed.card_id, replacement.id);
  assert.equal(renewed.points, firstStatus.points);
  assert.equal((await admin('/cards/' + card.id)).enabled, false);
  const nextModel = await client('model-access');
  assert.equal(nextModel.base_url, model.base_url);
  relay.accounts.get(member).state.available = '0';
  const view = await admin(memberPath);
  await admin(memberPath + '/delete', {
    profile_revision: view.profile_revision,
    revision: view.card.revision,
  });
  assert.equal((await admin(memberPath)).archived, true);
  assert.equal(relay.accounts.get(member).state.account_state, 'deleted');
  await client('entries', {}, 401);
  const archive = '/members/archives/' + member;
  assert.equal((await admin(archive + '/entries')).entries[0].id, 'usage-1');
  const operations = (await admin('/members/operations?q=' + member)).items;
  assert.ok(operations.some(({ action }) => action === 'card_changed'));
  assert.ok(operations.some(({ action }) => action === 'device_released'));
  assert.ok(operations.some(({ action }) => action === 'deleted'));
});
