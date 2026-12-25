import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export async function releaseFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'videohub-release-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { publicKey: key, privateKey } = generateKeyPairSync('ed25519');
  const id = randomBytes(8);
  const encode = (text) => Buffer.from(text).toString('base64');
  const line = (...parts) => Buffer.concat(parts).toString('base64');
  const publicKey = encode(
    'untrusted comment: test key\n' +
      line(Buffer.from('Ed'), id, key.export({ format: 'der', type: 'spki' }).subarray(-32)) +
      '\n',
  );
  function artifact(version, schemaMax = 99) {
    const bytes = Buffer.concat([Buffer.from('MZ'), randomBytes(200)]);
    const digest = sign(null, createHash('blake2b512').update(bytes).digest(), privateKey);
    const comment = `timestamp:1234\tfile:VideoHub_${version}_x64_ws0-${schemaMax}-setup.exe\tversion:${version}`;
    const trusted = sign(null, Buffer.concat([digest, Buffer.from(comment)]), privateKey);
    const signature = encode(
      'untrusted comment: test only\n' +
        line(Buffer.from('ED'), id, digest) +
        '\ntrusted comment: ' +
        comment +
        '\n' +
        line(trusted) +
        '\n',
    );
    return {
      bytes,
      metadata: {
        product: 'videohub',
        identifier: 'io.github.wlaowu.videobuddy-youtube',
        version,
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        schema_min: 0,
        schema_max: schemaMax,
        signature,
      },
    };
  }
  return { releases: { directory, publicKey }, artifact };
}
