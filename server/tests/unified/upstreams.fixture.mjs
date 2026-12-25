import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { PowerTokens } from '../../src/infra/powertokens.ts';
import { createMailer } from '../../src/infra/mail.ts';
import { openPowerRelay } from './power-support.mjs';

const { YOUTUBE_TEST_SMTP_DIR: smtp, YOUTUBE_TEST_SMTP_PORT: port } = process.env;

test('PowerTokens authenticates the integration and rotates an idempotent provision replay', async (t) => {
  const relay = await openPowerRelay(t);
  const owner = randomUUID();
  const email = owner + '@example.test';
  const unauthorized = await PowerTokens.fromEnv({
    ...relay.env,
    YOUTUBE_POWER_TOKEN: 'wrong-fixture-token',
  });
  await assert.rejects(unauthorized.provision(owner, email), {
    status: 401,
    code: 'authorization_failed',
  });
  const untrusted = await PowerTokens.fromEnv({ ...relay.env, YOUTUBE_POWER_CA_FILE: undefined });
  await assert.rejects(untrusted.provision(owner, email), { status: 503, code: 'outcome_unknown' });

  const client = await PowerTokens.fromEnv(relay.env);
  const account = await client.provision(owner, email);
  assert.match(account.api_key, /^fixture_/);
  const replay = await client.provision(owner, email);
  assert.deepEqual(replay, { key_id: account.key_id, generation: 1n, api_key: '' });
  assert.equal(relay.calls[0].idempotencyKey, relay.calls[1].idempotencyKey);
  const rotated = await client.rotate(owner, replay.key_id, replay.generation);
  assert.equal(rotated.key_id, replay.key_id);
  assert.equal(rotated.generation, 2n);
  assert.notEqual(rotated.api_key, account.api_key);
});

test('SMTP accepts the verification code over the configured TLS connection', async () => {
  const mail = await createMailer({
    YOUTUBE_SMTP_HOST: '127.0.0.1',
    YOUTUBE_SMTP_PORT: port,
    YOUTUBE_SMTP_TLS: 'smtps',
    YOUTUBE_SMTP_CA_FILE: path.join(smtp, 'smtp-cert.pem'),
    YOUTUBE_FROM: 'test@example.test',
  });
  await mail.sendCode('fixture@example.test', '003921');
  const inbox = await readdir(path.join(smtp, 'inbox'));
  assert.equal(inbox.length, 1);
  const raw = await readFile(path.join(smtp, 'inbox', inbox[0]), 'utf8');
  assert.match(raw, /^Subject: VideoHub verification code\r?$/m);
  assert.match(raw, /003921/);
  assert.match(raw, /Content-Transfer-Encoding: quoted-printable/i);
  assert.match(raw, /^[\x00-\x7f]*$/);
});
