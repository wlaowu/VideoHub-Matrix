import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  recoveryConfirmationSchema,
  licenseStatusSchema,
  recoveryCodeSchema,
} from '../contracts/license-recovery.ts';

test('device recovery shared examples and strict desktop inputs reject caller-selected installations', () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL('../contracts/fixtures/license-recovery-v1.json', import.meta.url),
      'utf8',
    ),
  );
  assert.equal(licenseStatusSchema.safeParse(fixture.status).success, true);
  assert.equal(recoveryCodeSchema.safeParse(fixture.code).success, true);
  assert.equal(recoveryCodeSchema.safeParse({ ...fixture.code, expiresAt: null }).success, true);
  for (const code of [
    { ...fixture.code, revision: 'short' },
    { ...fixture.code, retryAfterSeconds: 9999 },
    { ...fixture.code, extra: true },
  ])
    assert.equal(recoveryCodeSchema.safeParse(code).success, false);
  const input = {
    credentials: {
      email: 'recover@example.test',
      password: 'synthetic-password',
      sessionScope: null,
    },
    revision: fixture.code.revision,
    operationId: '00000000-0000-4000-8000-000000000001',
    code: '123456',
  };
  assert.equal(recoveryConfirmationSchema.safeParse(input).success, true);
  assert.equal(
    recoveryConfirmationSchema.safeParse({ ...input, installationId: 'arbitrary' }).success,
    false,
  );
  assert.equal(
    recoveryConfirmationSchema.safeParse({
      ...input,
      credentials: { ...input.credentials, installationId: 'arbitrary' },
    }).success,
    false,
  );
  assert.equal(recoveryConfirmationSchema.safeParse({ ...input, code: '12345' }).success, false);
});

test('received HTTP contract and shared examples retain their exact provider byte identities', () => {
  const directory = new URL('../docs/integration/', import.meta.url);
  const record = JSON.parse(
    readFileSync(new URL('publisher-license-recovery-v1.snapshot.json', directory), 'utf8'),
  );
  const bytes = readFileSync(new URL(record.file, directory));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), record.sha256);
  assert.equal(
    createHash('sha256')
      .update(readFileSync(new URL(record.fixture, directory)))
      .digest('hex'),
    record.fixtureSha256,
  );
  const spec = JSON.parse(bytes.toString());
  assert.equal(spec.info.version, '1.0.0');
  assert.equal(Object.keys(spec.paths).length, 3);
  const schema = spec.components.schemas;
  assert.deepEqual(schema.RecoveryCodeRequest.required, [
    'email',
    'password',
    'installationId',
    'platform',
    'appVersion',
  ]);
  assert.equal(schema.RecoveryCodeRequest.additionalProperties, false);
  assert.equal(schema.RecoveryConfirmed.properties.recoveryVersion.const, 1);
  assert.equal(
    schema.RecoveryStatus.properties.data.properties.reason.enum.includes('device_mismatch'),
    true,
  );
});
