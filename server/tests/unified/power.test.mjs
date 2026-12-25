import assert from 'node:assert/strict';
import test from 'node:test';
import https from 'node:https';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PowerTokens } from '../../src/infra/powertokens.ts';
import { parseJson, encodeJson } from '../../src/http/json.ts';
import { createSelfSignedCert } from '../../scripts/with-youtube-release2-fixtures.mjs';

async function localPower(t, handle) {
  const dir = await mkdtemp(path.join(tmpdir(), 'youtube-power-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { certFile, keyFile } = await createSelfSignedCert(dir, 'power', 'IP:127.0.0.1');
  const [cert, key] = await Promise.all([readFile(certFile), readFile(keyFile)]);
  const server = https.createServer({ cert, key }, handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return new PowerTokens('https://127.0.0.1:' + server.address().port, 'fixture-token', cert);
}

test('64-bit amount survives JSON ingress/egress; duplicate receipt fields are rejected', () => {
  const text = '{"amount_micro_cny":9007199254740993,"small":12}';
  assert.equal(encodeJson(parseJson(text)), text);
  assert.throws(() => parseJson('{"binding_state":"absent","binding_\\u0073tate":"present"}'));
  assert.doesNotThrow(() => parseJson('{"a":[{"k":"{}"},{"k":"key:"}]}'));
});

test('ledger checks ownership before entries, using integration Bearer and an opaque cursor', async (t) => {
  const calls = [];
  let owner = 'member-a';
  let redirect = false;
  const client = await localPower(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push([req.method, req.url, req.headers.authorization, JSON.parse(Buffer.concat(chunks))]);
    if (redirect) {
      res.writeHead(307, { Location: '/wrong' }).end();
      return;
    }
    res.end(
      req.url.endsWith('/status')
        ? JSON.stringify({
            external_user_id: owner,
            key_id: 'bound-key',
            generation: 1,
            active: true,
            account_state: 'active',
          })
        : '{"currency":"CNY","next_cursor":"after/2","entries":[{"id":"charge-1","kind":"usage","created_at":"2026-12-01T00:00:00Z","amount_micro_cny":-9007199254740993}]}',
    );
  });
  const page = await client.entries('member-a', 'bound-key', 'after/1', '10');
  assert.equal(page.entries[0].amount_cny, '-9007199254.740993');
  assert.equal(page.entries[0].points, '-90071992547.40993');
  assert.equal(page.next_cursor, 'after/2');
  assert.deepEqual(calls, [
    [
      'POST',
      '/api/integrations/v1/status',
      'Bearer fixture-token',
      { key_id: 'bound-key', external_user_id: 'member-a' },
    ],
    [
      'POST',
      '/api/integrations/v1/entries',
      'Bearer fixture-token',
      { key_id: 'bound-key', before: 'after/1' },
    ],
  ]);
  owner = 'other-member';
  await assert.rejects(client.entries('member-a', 'bound-key', '', '10'));
  assert.equal(calls.length, 3);
  redirect = true;
  await assert.rejects(client.entries('member-a', 'bound-key', '', '10'));
  assert.equal(calls.length, 4);
});

test('an integration credential requires an explicit HTTPS base and a single token source', async () => {
  for (const base of [
    undefined,
    'http://127.0.0.1',
    'https://u:p@example.test',
    'https://example.test/?q=1',
  ])
    await assert.rejects(
      PowerTokens.fromEnv({ YOUTUBE_POWER_TOKEN: 'fixture-only', YOUTUBE_POWER_BASE: base }),
    );
  await assert.rejects(
    PowerTokens.fromEnv({
      YOUTUBE_POWER_TOKEN: 'fixture-only',
      YOUTUBE_POWER_TOKEN_FILE: 'fixture',
    }),
    /POWER_TOKEN_AMBIGUOUS/,
  );
});

test('integration receipts reject duplicate fields, truncated JSON and unknown diagnostics', async (t) => {
  let scenario;
  const client = await localPower(t, (req, res) => {
    req.resume();
    if (scenario === 'too-large') {
      res.write(Buffer.alloc(768 * 1024, 32));
      res.end(Buffer.alloc(512 * 1024, 32));
    } else if (scenario === 'invalid-error') {
      res.writeHead(429).end('{"error":"contains a fixture credential"}');
    } else {
      res.end(scenario);
    }
  });
  for (const body of [
    '{"binding_state":"absent","binding_state":"present"}',
    '{"binding_state":',
    'too-large',
  ]) {
    scenario = body;
    await assert.rejects(client.request('prepare-removal', { external_user_id: 'fixture' }), {
      status: 503,
      code: 'invalid_receipt',
    });
  }
  scenario = 'invalid-error';
  await assert.rejects(client.request('status', { external_user_id: 'fixture' }), {
    status: 429,
    code: 'unknown',
  });
});
test('integer receipt fields cannot be rounded by the JavaScript parser', () => {
  const fields = new Set(['amount_micro_cny']);
  assert.throws(() => parseJson('{"amount_micro_cny":1.00000000000000001}', fields));
  assert.throws(() => parseJson('{"amount_micro_cny":1e1}', fields));
});

test('wallet cache coalesces same-owner reads and never reuses a balance across members or invalidation', async () => {
  const client = new PowerTokens('https://example.test', 'test');
  const calls = [];
  client.request = async (_action, input) => {
    calls.push(input.external_user_id);
    return {
      key_id: 'key',
      external_user_id: input.external_user_id,
      generation: 1,
      active: true,
      currency: 'CNY',
      available: String(calls.length),
    };
  };
  const [a, b] = await Promise.all([
    client.wallet('a', 'key', '10'),
    client.wallet('a', 'key', '12'),
  ]);
  assert.deepEqual([a.points, b.points], ['10', '12']);
  assert.equal((await client.wallet('b', 'key', '10')).points, '20');
  client.invalidateWallet('key');
  assert.equal((await client.wallet('b', 'key', '10')).points, '30');
});

test('wallet freshness is ten seconds from receipt, including the exact expiration boundary', async (t) => {
  let now = 10_000,
    reads = 0;
  t.mock.method(Date, 'now', () => now);
  const client = new PowerTokens('https://example.test', 'token');
  client.request = async () => {
    now += 2000;
    return {
      key_id: 'key',
      external_user_id: 'member',
      generation: 1,
      active: true,
      currency: 'CNY',
      available: String(++reads),
    };
  };
  assert.equal((await client.wallet('member', 'key', '10')).points, '10');
  now = 21_999;
  assert.equal((await client.wallet('member', 'key', '10')).points, '10');
  now = 22_000;
  assert.equal((await client.wallet('member', 'key', '10')).points, '20');
});
