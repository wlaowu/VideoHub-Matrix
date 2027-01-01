import { validStationName as validName } from '@gitroom/helpers/matrix/station-name';
import { HttpException } from '@nestjs/common';
import { createHash, createPublicKey, verify } from 'node:crypto';

export function fail(status: number, code: string): never {
  throw new HttpException({ version: 1, code }, status);
}
export const conflict = (): never => fail(409, 'PAIRING_CONFLICT');
export const denied = (): never => fail(403, 'PAIRING_DENIED');
export const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
export function validText(value: unknown, max = 256): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 2 * max &&
    Array.from(value).length <= max &&
    !/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value)
  );
}
export { validName };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function bytes(value: unknown, size: number) {
  if (typeof value !== 'string' || value.length !== Math.ceil((size * 4) / 3)) return false;
  const decoded = Buffer.from(value, 'base64url');
  return decoded.length === size && decoded.toString('base64url') === value;
}
export type Operation = 'apply' | 'status' | 'challenge' | 'complete';
type Proof = {
  organizationId: string;
  requestId: string;
  publicKey: string;
  deviceName: string;
  profile?: unknown;
  loginId: string;
  nonce: string;
  signature: string;
};
export function parsePairing(operation: Operation, input: Record<string, unknown>) {
  const challenge = operation === 'complete' || operation === 'challenge';
  const fields = [
    'version',
    'organizationId',
    'requestId',
    'publicKey',
    ...(operation === 'apply' ? ['deviceName', 'profile'] : []),
    ...(challenge ? ['loginId'] : []),
    ...(operation === 'complete' ? ['nonce', 'signature'] : []),
  ];
  if (
    input?.version !== 1 ||
    Object.keys(input).some((key) => !fields.includes(key)) ||
    !validText(input.organizationId) ||
    input.organizationId !== input.organizationId.trim() ||
    typeof input.requestId !== 'string' ||
    !uuid.test(input.requestId) ||
    !bytes(input.publicKey, 32) ||
    (operation === 'apply' && input.profile === undefined && !validName(input.deviceName)) ||
    (challenge &&
      (typeof input.loginId !== 'string' ||
        !uuid.test(input.loginId) ||
        input.loginId.toLowerCase() === input.requestId.toLowerCase())) ||
    (operation === 'complete' && (!bytes(input.nonce, 32) || !bytes(input.signature, 64)))
  )
    fail(400, 'INVALID_INPUT');
  return input as Proof;
}
export function payload(p: Proof) {
  return Buffer.from(
    [
      'VideoHub-Matrix/workstation/v1',
      p.organizationId,
      p.requestId,
      p.publicKey,
      p.loginId,
      p.nonce,
    ].join('\n'),
    'utf8',
  );
}
export function verifyProof(p: Proof) {
  try {
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: p.publicKey },
      format: 'jwk',
    });
    return verify(null, payload(p), key, Buffer.from(p.signature, 'base64url'));
  } catch {
    return false;
  }
}
