import { createHash } from 'node:crypto';

// VHB1. Little endian lengths and raw SHA-256 digests. Gear boundaries
// resynchronize after insertions. The client never executes this index.
const gear = new Uint32Array(256);
let seed = 0x9e3779b9;
for (let i = 0; i < gear.length; i++) {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  gear[i] = seed;
}

export class BlockMap {
  private readonly records: Buffer[] = [];
  private readonly bytes = Buffer.allocUnsafe(128 * 1024);
  private length = 0;
  private hash = 0;

  push(data: Buffer) {
    for (const byte of data) {
      this.bytes[this.length++] = byte;
      this.hash = (this.hash << 1) + gear[byte];
      if (this.length === this.bytes.length || (this.length >= 16384 && (this.hash & 32767) === 0))
        this.flush();
    }
  }

  private flush() {
    const record = Buffer.allocUnsafe(36);
    record.writeUInt32LE(this.length);
    createHash('sha256').update(this.bytes.subarray(0, this.length)).digest().copy(record, 4);
    this.records.push(record);
    this.hash = this.length = 0;
  }

  finish(sha256: string) {
    if (this.length) this.flush();
    return Buffer.concat([Buffer.from('VHB1'), Buffer.from(sha256, 'hex'), ...this.records]);
  }
}
