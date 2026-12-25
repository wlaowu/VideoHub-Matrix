import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { openAccountHttp } from './account-support.mjs';

const smtp = process.env.YOUTUBE_TEST_SMTP_DIR;
const smtpEnv = {
  YOUTUBE_SMTP_HOST: '127.0.0.1',
  YOUTUBE_SMTP_PORT: process.env.YOUTUBE_TEST_SMTP_PORT,
  YOUTUBE_SMTP_TLS: 'smtps',
  YOUTUBE_FROM: 'test@example.test',
  YOUTUBE_SMTP_CA_FILE: path.join(smtp, 'smtp-cert.pem'),
};

test('account SMTP accepts a normalized local-domain address and rejects invalid addr-specs', async (t) => {
  const { account } = await openAccountHttp(t, { smtpEnv, mailer: undefined });
  const inbox = path.join(smtp, 'inbox');
  for (const email of [
    'Name <member@intranet>',
    'x..y@intranet',
    'member@a..b',
    'member@[invalid]',
  ])
    assert.equal((await account('send-code', { email })).status, 400);
  assert.equal((await readdir(inbox)).length, 0);
  const response = await account('send-code', { email: ' MEMBER@INTRANET ' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sent: true });
  const [file] = await readdir(inbox);
  assert.match(await readFile(path.join(inbox, file), 'utf8'), /member@intranet/i);
  const retry = await account('send-code', { email: 'member@intranet' });
  assert.equal(retry.status, 429);
  assert.equal(Number(retry.headers.get('Retry-After')), (await retry.json()).retry_after_seconds);
});
