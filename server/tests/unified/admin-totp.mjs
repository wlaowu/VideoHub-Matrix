import { createHmac } from 'node:crypto';

export function code(key, step = Math.floor(Date.now() / 30_000)) {
  const bits = Array.from(key, (c) =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'),
  ).join('');
  const seed = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const mac = createHmac('sha1', seed)
    .update(Buffer.from(step.toString(16).padStart(16, '0'), 'hex'))
    .digest();
  return String((mac.readUInt32BE(mac[19] % 16) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
