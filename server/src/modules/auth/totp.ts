import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpFailure } from '../../http/failure.ts';
import { openKey, sealKey } from '../../infra/crypto.ts';
import type { admin } from '../../db/schema/admin.ts';

type Admin = typeof admin.$inferSelect;
export const clearPending = { totpPending: null, totpPendingUntil: null };
export const clearFactor = {
  ...clearPending,
  totpSecret: null,
  totpLastStep: null,
  recoveryHashes: [],
};

// Each seed is exactly 160 bits, so the Base32 representation needs no padding.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(seed: Buffer) {
  let bits = 0,
    value = 0,
    result = '';
  for (const byte of seed) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += alphabet[(value >>> bits) & 31];
    }
  }
  return result;
}

function encryptionKey(secret: Buffer) {
  return createHmac('sha256', secret).update('admin-totp:v1').digest();
}

export function beginSetup(secret: Buffer, token: string) {
  const seed = randomBytes(20);
  return {
    setupKey: base32(seed),
    pending: {
      totpPending: sealKey(encryptionKey(secret), 'pending:' + token, seed.toString('hex')),
      totpPendingUntil: new Date(Date.now() + 10 * 60_000),
    },
  };
}

// RFC 6238, SHA-1, six digits, 30-second period. The caller holds the singleton row lock.
export function matchStep(seed: Buffer, code: string, last: number | null, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(now / 30_000);
  for (const candidate of [step, step - 1, step + 1]) {
    if (candidate <= (last ?? -1)) continue;
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(candidate));
    const mac = createHmac('sha1', seed).update(counter).digest();
    const number = (mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000;
    if (timingSafeEqual(Buffer.from(String(number).padStart(6, '0')), Buffer.from(code)))
      return candidate;
  }
  return null;
}

export function confirmSetup(current: Admin, secret: Buffer, token: string, code: string) {
  let seed: string;
  try {
    if (
      !current.totpPending ||
      !current.totpPendingUntil ||
      current.totpPendingUntil.getTime() <= Date.now()
    )
      throw new Error();
    seed = openKey(encryptionKey(secret), 'pending:' + token, current.totpPending);
  } catch {
    throw new HttpFailure(409, 'SETUP_EXPIRED', undefined, '设置已失效，请取消后重新开始。');
  }
  const totpLastStep = matchStep(Buffer.from(seed, 'hex'), code, null);
  if (totpLastStep === null) return null;
  return {
    ...clearPending,
    totpSecret: sealKey(encryptionKey(secret), 'active', seed),
    totpLastStep,
  };
}

function recoveryHash(code: string) {
  return createHash('sha256').update(code.replaceAll('-', '').toUpperCase()).digest('hex');
}

export function newRecoveryCodes() {
  const codes = Array.from({ length: 8 }, () =>
    randomBytes(12).toString('hex').toUpperCase().match(/.{4}/g)!.join('-'),
  );
  return { codes, recoveryHashes: codes.map(recoveryHash) };
}

export function consumeFactor(current: Admin, input?: string, secret?: Buffer, login = false) {
  if (!current.totpSecret) return {};
  const code = input?.trim();
  if (!code)
    throw new HttpFailure(
      login ? 401 : 403,
      'SECOND_FACTOR_REQUIRED',
      undefined,
      '请输入动态码或恢复码。',
    );
  if (!secret) throw new HttpFailure(503, 'TOTP_UNAVAILABLE');
  if (/^[\da-f]{4}(?:-?[\da-f]{4}){5}$/i.test(code)) {
    const hash = recoveryHash(code);
    const recoveryHashes = current.recoveryHashes.filter((item) => item !== hash);
    return recoveryHashes.length < current.recoveryHashes.length ? { recoveryHashes } : null;
  }
  const seed = openKey(encryptionKey(secret), 'active', current.totpSecret);
  const totpLastStep = matchStep(Buffer.from(seed, 'hex'), code, current.totpLastStep);
  return totpLastStep === null ? null : { totpLastStep };
}
