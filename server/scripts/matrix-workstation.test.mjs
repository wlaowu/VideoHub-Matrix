import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { pairing } = require('../contracts/fixtures/workstation-v1.json');

test('公开样例按六行原字节验签，拒绝不规范编码及错绑登录号', () => {
  const {
    payload,
    verifyProof,
    parsePairing,
  } = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/devices/proof');
  const proof = pairing.complete.request;
  assert.ok(payload(proof).toString('base64url') === pairing.payloadBase64url);
  assert.ok(verifyProof(proof));
  assert.ok(!verifyProof({ ...proof, loginId: proof.requestId }));
  for (const changes of [
    { organizationId: 'matrix\nb' },
    { publicKey: proof.publicKey + '=' },
    { requestId: 'bogus' },
    { loginId: proof.requestId },
    { nonce: 'na' },
    { signature: 'aa' },
    { version: 2 },
    { approved: true },
  ]) {
    assert.throws(() => parsePairing('complete', { ...proof, ...changes }), { status: 400 });
  }
  for (const name of [' ', '\0', '\ud800', 'a'.repeat(81)])
    assert.throws(() => parsePairing('apply', { ...pairing.apply.request, deviceName: name }), {
      status: 400,
    });
});
