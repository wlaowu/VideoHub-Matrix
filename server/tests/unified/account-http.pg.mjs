import test from 'node:test';
import assert from 'node:assert/strict';
import { openAccountHttp } from './account-support.mjs';

test('development mail requires a code request and binds the test code to its purpose', async (t) => {
  const email = 'local-code@example.test';
  const password = 'local test password';
  const code = '888888';
  const { account, pool } = await openAccountHttp(t, {
    mailer: {
      createCode: () => code,
      async sendCode() {},
    },
  });

  assert.equal((await account('register', { email, password, code })).status, 400);
  assert.deepEqual(await (await account('send-code', { email })).json(), { sent: true });
  assert.equal((await account('reset', { email, password, code })).status, 400);
  assert.equal((await account('register', { email, password, code })).status, 200);
  assert.equal((await account('register', { email, password, code })).status, 400);

  await pool.query("update account_limits set expires = clock_timestamp() - interval '1 second'");
  const resetRequest = await account('send-code', { email, purpose: 'reset' });
  assert.equal(resetRequest.status, 200);
  const nextPassword = 'updated local test password';
  assert.equal((await account('reset', { email, password: nextPassword, code })).status, 200);
  assert.equal((await account('login', { email, password: nextPassword })).status, 200);
});

test('failed account email delivery logs only the route and safe diagnostics', async (t) => {
  const email = 'delivery-failure@example.test';
  const smtpPassword = 'fixture private SMTP credential';
  const proxy = 'socks5://test:fixture-proxy-credential@127.0.0.1:1080';
  const cookie = 'private-cookie-marker';
  const bearer = 'private-bearer-marker';
  let sentCode;
  const { account, request, pool } = await openAccountHttp(t, {
    mailer: {
      async sendCode(recipient, code) {
        sentCode = code;
        throw new Error(JSON.stringify({ recipient, code, smtpPassword, proxy }));
      },
    },
  });
  const diagnostics = t.mock.method(console, 'error', () => {});
  const response = await request(
    '/api/account/v1/send-code',
    { email },
    {
      cookie,
      authorization: 'Bearer ' + bearer,
    },
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'MAIL_UNCONFIRMED');
  assert.match(sentCode, /^\d{6}$/);
  assert.equal(diagnostics.mock.callCount(), 1);
  const [entry] = diagnostics.mock.calls[0].arguments;
  const event = JSON.parse(entry);
  assert.equal(event.method, 'POST');
  assert.equal(event.path, '/api/account/v1/send-code');
  assert.equal(event.errorCode, 'MAIL_UNCONFIRMED');
  assert.deepEqual(Object.keys(event).sort(), [
    'errorCode',
    'errorName',
    'event',
    'level',
    'method',
    'path',
    'requestId',
    'stack',
  ]);
  for (const secret of [email, smtpPassword, proxy, cookie, bearer])
    assert.ok(!entry.includes(secret));
  assert.ok(event.stack.every((frame) => /^[\w/.-]+:\d+:\d+$|^node:[\w/.-]+:\d+:\d+$/.test(frame)));
  assert.equal((await pool.query('select 1 from account_codes')).rowCount, 0);
  assert.equal((await account('send-code', { email })).status, 429);
});
