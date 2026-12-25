import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  derivePassword,
  verifyPassword,
  sealKey,
  openKey,
  verifyDeviceSignature,
} from '../../src/infra/crypto.ts';
test('credential ciphertext is bound to its context and device challenges are verified', async () => {
  const member = '9a9acebb-9fdd-4474-b064-edec3565a843';
  const secret = Buffer.alloc(32, 1);
  const box = sealKey(secret, member, 'fixture-user-key');
  assert.equal(openKey(secret, member, box), 'fixture-user-key');
  assert.throws(() => openKey(secret, 'other', box));
  const password = await derivePassword('synthetic password');
  assert.equal(await verifyPassword('synthetic password', password), true);
  assert.equal(await verifyPassword('another password', password), false);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pk = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
  const message = 'videobuddy-device-v1:fixture';
  const sig = sign(null, Buffer.from(message), privateKey).toString('hex');
  assert.equal(verifyDeviceSignature(pk, message, sig), true);
  assert.equal(verifyDeviceSignature(pk, 'videobuddy-device-v1:other', sig), false);
});
