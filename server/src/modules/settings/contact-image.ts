import { crc32 } from 'node:zlib';

const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');
const validSize = (w: number, h: number) => w > 0 && h > 0 && w * h <= 40_000_000;
const pngDepths: Readonly<Partial<Record<number, readonly number[]>>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

function png(bytes: Buffer): boolean {
  let pos = 8,
    hasData = false;
  while (pos + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(pos),
      name = bytes.toString('latin1', pos + 4, pos + 8);
    const start = pos + 8,
      end = start + length;
    if (end + 4 > bytes.length || crc32(bytes.subarray(pos + 4, end)) !== bytes.readUInt32BE(end))
      return false;
    if (pos === 8 && name !== 'IHDR') return false;
    if (name === 'IHDR') {
      if (
        pos !== 8 ||
        length !== 13 ||
        !validSize(bytes.readUInt32BE(start), bytes.readUInt32BE(start + 4)) ||
        !pngDepths[bytes[start + 9]]?.includes(bytes[start + 8]) ||
        bytes[start + 10] !== 0 ||
        bytes[start + 11] !== 0 ||
        bytes[start + 12] > 1
      )
        return false;
    }
    if (name === 'acTL' || name === 'fcTL' || name === 'fdAT') return false;
    if (name === 'IDAT' && length > 0) hasData = true;
    if (name === 'IEND') return hasData && length === 0 && end + 4 === bytes.length;
    pos = end + 4;
  }
  return false;
}
function jpeg(bytes: Buffer): boolean {
  let pos = 2,
    frame = false,
    scan = false;
  while (pos + 1 < bytes.length) {
    if (bytes[pos++] !== 0xff) return false;
    while (bytes[pos] === 0xff) pos++;
    const marker = bytes[pos++];
    if (marker === 0xd9) return frame && scan && pos === bytes.length;
    if (pos + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(pos),
      end = pos + length;
    if (length < 2 || end > bytes.length) return false;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 8 || !validSize(bytes.readUInt16BE(pos + 3), bytes.readUInt16BE(pos + 5)))
        return false;
      frame = true;
    }
    pos = end;
    if (marker === 0xda) {
      if (!frame || length < 6) return false;
      // The next marker terminates the scan. FF00 and restart markers belong to the scan.
      const start = pos;
      while (pos < bytes.length) {
        const next = bytes.indexOf(0xff, pos);
        if (next < 0 || next + 1 >= bytes.length) return false;
        pos = next;
        while (bytes[pos + 1] === 0xff) pos++;
        const code = bytes[pos + 1];
        if (code !== 0 && !(code >= 0xd0 && code <= 0xd7)) break;
        pos += 2;
      }
      if (pos === start) return false;
      scan = true;
    }
  }
  return false;
}
export function imageMime(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(pngHeader) && png(bytes)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && jpeg(bytes)) return 'image/jpeg';
}
