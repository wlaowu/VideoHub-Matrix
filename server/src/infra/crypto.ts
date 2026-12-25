import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  pbkdf2,
  randomBytes,
  timingSafeEqual,
  verify,
} from 'node:crypto';
import { promisify } from 'node:util';
const pbkdf = promisify(pbkdf2);
export function passwordHash(password: string, salt: Buffer) {
  return pbkdf(password, salt, 600000, 32, 'sha256');
}
export function validPassword(password: string) {
  return (
    [...password].length >= 8 && Buffer.byteLength(password) <= 128 && !/\p{Cc}/u.test(password)
  );
}
export async function derivePassword(password: string) {
  if (!validPassword(password)) throw new Error('PASSWORD_INVALID');
  const salt = randomBytes(16);
  return { salt, hash: await passwordHash(password, salt) };
}
export async function verifyPassword(password: string, credential: { salt: Buffer; hash: Buffer }) {
  return (
    validPassword(password) &&
    credential.hash.length === 32 &&
    timingSafeEqual(credential.hash, await passwordHash(password, credential.salt))
  );
}
export function sealKey(key: Buffer, member: string, value: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(member));
  return Buffer.concat([nonce, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]);
}
export function openKey(key: Buffer, member: string, box: Buffer) {
  const decipher = createDecipheriv('aes-256-gcm', key, box.subarray(0, 12));
  decipher.setAAD(Buffer.from(member));
  decipher.setAuthTag(box.subarray(-16));
  return Buffer.concat([decipher.update(box.subarray(12, -16)), decipher.final()]).toString('utf8');
}
export function verifyDeviceSignature(device: string, message: string, signature: string) {
  if (!/^[a-f\d]{64}$/i.test(device) || !/^[a-f\d]{128}$/i.test(signature)) return false;
  const key = createPublicKey({
    key: Buffer.from('302a300506032b6570032100' + device, 'hex'),
    type: 'spki',
    format: 'der',
  });
  return verify(null, Buffer.from(message), key, Buffer.from(signature, 'hex'));
}

export function integrationId(member: string, action: string) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(member))
    throw new Error('MEMBER_ID_INVALID');
  const id = createHash('sha1')
    .update(Buffer.from(member.replaceAll('-', ''), 'hex'))
    .update(action)
    .digest()
    .subarray(0, 16);
  id[6] = (id[6] & 15) | 80;
  id[8] = (id[8] & 63) | 128;
  const hex = id.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}
