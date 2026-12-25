import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BlockMap } from '../../src/modules/releases/block-map.ts';

const digest = (data) => createHash('sha256').update(data).digest();
test('VHB1 block positions depend on bytes, not stream boundaries', () => {
  const data = Buffer.concat(Array.from({ length: 12000 }, (_, i) => digest(String(i))));
  const encode = (step) => {
    const map = new BlockMap();
    for (let i = 0; i < data.length; i += step) map.push(data.subarray(i, i + step));
    return map.finish(digest(data).toString('hex'));
  };
  const map = encode(129);
  assert.deepEqual(map, encode(data.length));
  assert.equal(map.subarray(0, 4).toString(), 'VHB1');
  assert.deepEqual(map.subarray(4, 36), digest(data));
  let start = 0;
  const lengths = [];
  for (let i = 36; i < map.length; i += 36) {
    const length = map.readUInt32LE(i);
    lengths.push(length);
    assert.deepEqual(map.subarray(i + 4, i + 36), digest(data.subarray(start, start + length)));
    start += length;
  }
  assert.equal(start, data.length);
  // The same vector is consumed by desktop/crates/app-core/src/updates/delta/tests.rs.
  assert.deepEqual(lengths, [131072, 58379, 24297, 31264, 48890, 90098]);
  assert.equal(
    digest(map).toString('hex'),
    '00504ec20e56de5ed5ae2c4d1cfab8fc31a1fa9a090679a610afa49aaeb15094',
  );
  assert.ok(lengths.every((n) => n > 0 && n <= 131072));
  assert.ok(lengths.slice(0, -1).every((n) => n >= 16384));
});
