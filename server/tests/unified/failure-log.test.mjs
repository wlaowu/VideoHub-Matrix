import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { createApp } from '../../src/app.ts';
import { HttpFailure } from '../../src/http/failure.ts';
import { logFailure } from '../../src/infra/failure-log.ts';
import { PowerFailure } from '../../src/infra/powertokens.ts';
import { WorkError } from '../../src/modules/resources/policy.ts';
import { ProviderError } from '../../src/modules/resources/provider.ts';

test('HTTP 503 logs diagnostics without request or upstream secrets', async (t) => {
  const portProbe = createApp({
    db: {},
    origin: 'http://127.0.0.1',
    csrfSecret: Buffer.alloc(32),
  });
  portProbe.listen(0, '127.0.0.1');
  await once(portProbe, 'listening');
  const port = portProbe.address().port;
  await new Promise((resolve) => portProbe.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const secrets = [
    'FIXTURE_PASSWORD',
    'fixture-cookie-secret',
    'fixture-bearer-secret',
    'fixture-card-secret',
    'fixture-upstream-key',
    '918273',
  ];
  const failure = Object.assign(
    new TypeError(secrets.join('\n') + `\n    at node:internal/${secrets[4]}:1:2`),
    {
      code: 'ECONNRESET',
      cause: { requestBody: { card: secrets[3], apiKey: secrets[4], code: secrets[5] } },
    },
  );
  const log = t.mock.method(console, 'error', () => {});
  const server = createApp({
    db: {
      select() {
        throw failure;
      },
    },
    origin,
    csrfSecret: Buffer.alloc(32),
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const requestId = '71d952d1-663d-4fad-a1c2-ead24563b999';
  const result = await fetch(origin + '/admin-api/auth/login', {
    method: 'POST',
    headers: {
      origin,
      'x-request-id': requestId,
      cookie: 'videobuddy_console=' + secrets[1],
      authorization: 'Bearer ' + secrets[2],
      'content-type': 'application/json',
    },
    body: JSON.stringify({ password: secrets[0] }),
  });
  assert.equal(result.status, 503);
  assert.equal(result.headers.get('x-request-id'), requestId);
  assert.deepEqual(await result.json(), { code: 'SERVICE_UNAVAILABLE' });
  assert.equal(log.mock.callCount(), 1);
  const [line] = log.mock.calls[0].arguments;
  const record = JSON.parse(line);
  assert.equal(record.requestId, requestId);
  assert.equal(record.method, 'POST');
  assert.equal(record.path, '/admin-api/auth/login');
  assert.equal(record.errorName, 'TypeError');
  assert.equal(record.errorCode, 'ECONNRESET');
  assert.ok(record.stack.length > 0);
  assert.doesNotMatch(line, /cookie|authorization|requestBody|apiKey/i);
  for (const secret of secrets) assert.ok(!line.includes(secret));
});

test('successful and rejected requests have safe request IDs', async (t) => {
  const server = createApp({
    db: { execute() {} },
    origin: 'http://127.0.0.1',
    csrfSecret: Buffer.alloc(32),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const invalid = 'fixture-password-in-request-id';
  const rejected = await fetch(origin + '/health', { headers: { 'x-request-id': invalid } });
  assert.equal(rejected.status, 403);
  const generated = rejected.headers.get('x-request-id');
  assert.match(generated ?? '', /^[0-9a-f-]{36}$/);
  assert.notEqual(generated, invalid);
  const log = t.mock.method(console, 'error', () => {});
  const success = await new Promise((resolve, reject) => {
    request(origin + '/health', { headers: { host: '127.0.0.1' } }, (res) => {
      res.resume();
      resolve(res);
    })
      .on('error', reject)
      .end();
  });
  assert.equal(success.statusCode, 200);
  assert.match(success.headers['x-request-id'] ?? '', /^[0-9a-f-]{36}$/);
  assert.notEqual(success.headers['x-request-id'], generated);
  assert.equal(log.mock.callCount(), 0);
});

test('typed failures expose only validated diagnostic codes and metadata', (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const secret = 'fixture-key/value@example.test';
  const power = new PowerFailure(429, 'rate_limited');
  power.cause = Object.assign(new Error(secret), { code: 'ECONNRESET' });
  const http = new HttpFailure(503, 'FUTURE_INTERNAL_CODE_2', undefined, secret);
  const work = new WorkError('RESOURCE_DISCOVERY_RESERVE', 120, secret);
  const provider = new ProviderError('quota', secret, 'search', { key: secret, q: secret });
  const cases = [
    [power, { errorName: 'PowerFailure', errorCode: 'rate_limited', status: 429 }],
    [http, { errorName: 'HttpFailure', errorCode: 'FUTURE_INTERNAL_CODE_2' }],
    [work, { errorName: 'WorkError', errorCode: 'RESOURCE_DISCOVERY_RESERVE' }],
    [
      provider,
      {
        errorName: 'ProviderError',
        errorCode: 'RESOURCE_QUOTA_EXHAUSTED',
        category: 'quota',
      },
    ],
    [
      new Error(secret, { cause: power }),
      { errorName: 'Error', errorCode: 'rate_limited', status: 429 },
    ],
    [
      new PowerFailure(502, secret),
      { errorName: 'PowerFailure', errorCode: 'FAILED', status: 502 },
    ],
    [new HttpFailure(503, secret), { errorName: 'HttpFailure', errorCode: 'FAILED' }],
    [new WorkError(secret), { errorName: 'WorkError', errorCode: 'FAILED' }],
    [
      Object.assign(new ProviderError('source', secret, 'search', {}), {
        message: secret,
        category: secret,
      }),
      { errorName: 'ProviderError', errorCode: 'FAILED' },
    ],
  ];
  for (const [failure, expected] of cases) {
    logFailure('FAILED', failure);
    const [line] = log.mock.calls.at(-1).arguments;
    const { level, event, stack, ...details } = JSON.parse(line);
    assert.equal(level, 'error');
    assert.equal(event, 'FAILED');
    assert.ok(Array.isArray(stack));
    assert.deepEqual(details, expected);
    assert.ok(!line.includes(secret));
    assert.doesNotMatch(
      line,
      /"(?:message|cause|requestBody|params|publicMessage|reason|faultId)"\s*:/,
    );
  }
});
