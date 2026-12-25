import { createHmac } from 'node:crypto';

// A pairing reference is never an authorization grant. Only the authenticated
// administrator may redeem it, against a live session and the same card revision.
export function recoveryCode(
  secret: Buffer,
  memberId: string,
  cardId: string,
  revision: bigint,
  digest: string,
  key: string,
  time = Date.now(),
) {
  const slot = Math.floor(time / recoveryInterval);
  return createHmac('sha256', secret)
    .update(['videohub-recover-v1', memberId, cardId, revision, digest, key, slot].join('\0'))
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
}
export const recoveryInterval = 10 * 60_000;
