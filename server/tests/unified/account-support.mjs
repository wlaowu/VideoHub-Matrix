import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createApp } from '../../src/app.ts';
import { bootstrapAdmin } from '../../src/modules/auth/admin.ts';
import { testDatabase } from './database.mjs';

export function deviceProofGenerator() {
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

export async function openAccountHttp(t, { onRequest, ...options } = {}) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const listener = createServer().listen(0, '127.0.0.1');
  t.after(async () => {
    listener.closeAllConnections();
    await new Promise((resolve) => listener.close(resolve));
  });
  await once(listener, 'listening');
  const origin = 'http://127.0.0.1:' + listener.address().port;
  const codes = new Map();
  const app = createApp({
    db,
    csrfSecret: randomBytes(32),
    origin,
    mailer: {
      async sendCode(email, digits) {
        codes.set(email, digits);
      },
    },
    ...options,
  });
  listener.on('request', (req, res) => {
    onRequest?.(req, res);
    app.emit('request', req, res);
  });
  function request(path, input, headers, method = input === undefined ? 'GET' : 'POST') {
    return fetch(origin + path, {
      method,
      body: JSON.stringify(input),
      headers: { origin, 'content-type': 'application/json', ...headers },
      signal: AbortSignal.timeout(10000),
    });
  }
  function account(action, input = {}, session) {
    return request(
      '/api/account/v1/' + action,
      input,
      session ? { authorization: 'Bearer ' + session } : {},
    );
  }
  async function asAdmin() {
    const password = 'account admin fixture password';
    await bootstrapAdmin(db, password);
    const login = await request('/admin-api/auth/login', { password });
    assert.equal(login.status, 200);
    const headers = {
      cookie: login.headers.getSetCookie()[0].split(';')[0],
      'x-csrf-token': (await login.json()).csrf,
    };
    return (path, input, overrides) =>
      request('/admin-api' + path, input, { ...headers, ...overrides });
  }
  return { db, pool, origin, codes, request, account, asAdmin };
}
