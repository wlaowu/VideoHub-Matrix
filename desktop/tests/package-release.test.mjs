import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { root } from '../scripts/environment.mjs';
import { stageRelease, takeReleaseOptions } from '../scripts/package-release.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const keyId = Buffer.from('mock-key');
const base64 = (value) => Buffer.from(value).toString('base64');
const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
const pubkey = base64(
  'untrusted comment: test\n' + base64(Buffer.concat([Buffer.from('Ed'), keyId, raw])) + '\n',
);
const origin = 'VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN';
const pub = 'VIDEOBUDDY_YOUTUBE_UPDATE_PUBKEY';
const options = {
  [origin]: 'https://mock-update-host.org/',
  [pub]: pubkey,
  VIDEOBUDDY_YOUTUBE_CERT_THUMBPRINT: 'a'.repeat(40),
  VIDEOBUDDY_YOUTUBE_TIMESTAMP_URL: 'https://mock-timestamp-host.org/service',
  VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY: 'fake-key-for-mock-only',
  VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY_PASSWORD: 'mock-password',
};
const legacy = {
  TAURI_SIGNING_PRIVATE_KEY: 'old',
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'old-password',
  TAURI_SIGNING_PRIVATE_KEY_PATH: 'old-path',
  PUBLISHER_RELEASE_SSH_KEY: 'old-ssh',
};

test('QA by default removes updater and signing values, including Windows case variants', () => {
  for (const args of [[], ['--online'], ['--qa', '--offline']]) {
    const env = { ...legacy, ...options, [pub.toLowerCase()]: 'ignored', PATH: 'tools' };
    assert.equal(takeReleaseOptions(args, env), null);
    assert.deepEqual(env, { [origin]: options[origin], PATH: 'tools' });
  }
  for (const args of [
    ['--qa', '--release'],
    ['--release', '--release'],
    ['--signed'],
    ['--online', '--offline'],
  ])
    assert.throws(() => takeReleaseOptions(args, { ...options }));
});

test('only explicit release injects the normalized origin and public key into Rust', () => {
  for (const mode of ['--offline', '--online']) {
    const env = { ...legacy, ...options, PATH: 'tools' };
    const release = takeReleaseOptions(['--release', mode], env);
    assert.deepEqual(env, { PATH: 'tools' });
    assert.deepEqual(release.buildEnv, { [origin]: 'https://mock-update-host.org', [pub]: pubkey });
    assert.deepEqual(release.frozenEnv, options);
    assert.deepEqual(release.signerEnv, {
      TAURI_SIGNING_PRIVATE_KEY: options.VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY,
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: options.VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY_PASSWORD,
    });
  }
});

test('release rejects absent inputs, insecure origins, legacy keys and malformed public data', async () => {
  const old = JSON.parse(await fs.readFile(path.join(root, 'packaging/release.json'), 'utf8'));
  const reject = (change) =>
    assert.throws(
      () => takeReleaseOptions(['--release'], { ...legacy, ...options, ...change }),
      (error) => !error.message.includes('mock-password') && !error.message.includes('fake-key'),
    );
  for (const key of Object.keys(options)) reject({ [key]: '' });
  for (const value of [
    'http://mock-update-host.org',
    'https://127.0.0.1',
    'https://[::1]',
    'https://localhost',
    'https://host.org:0',
    'https://example.com',
    'https://private.test',
    'https://u:p@host.org',
    'https://host.org/path',
    'https://host.org/?token=hidden',
    'https://host.org/#',
    'https://host.org/a/..',
    'https://host.org\\path',
  ])
    reject({ [origin]: value });
  for (const value of [
    'invalid',
    base64('untrusted comment: key\n' + base64(raw)),
    old.pubkey,
    pubkey + '!',
  ])
    reject({ [pub]: value });
  reject({ VIDEOBUDDY_YOUTUBE_CERT_THUMBPRINT: 'xx' });
  reject({ VIDEOBUDDY_YOUTUBE_TIMESTAMP_URL: 'https://mock-timestamp-host.org/?key=token' });
});

const version = '2.0.15';
test('desktop package, shell and both locks agree with the installer version', async () => {
  const read = (file) => fs.readFile(path.join(root, file), 'utf8');
  const pkg = JSON.parse(await read('package.json'));
  const lock = JSON.parse(await read('package-lock.json'));
  const config = JSON.parse(await read('crates/desktop-shell/tauri.conf.json'));
  assert.equal(config.productName, 'VideoHub');
  assert.match(await read('scripts/package-windows.mjs'), /mainBinaryName: productName,/u);
  for (const value of [config.version, pkg.version, lock.version, lock.packages[''].version])
    assert.equal(value, version);
  for (const file of ['Cargo.lock', 'crates/desktop-shell/Cargo.toml']) {
    const cargo = await read(file);
    assert.equal(
      cargo.match(/^name = "VideoBuddy-YouTube"\r?\nversion = "([^"]+)"/mu)?.[1],
      version,
    );
  }
  assert.match(
    await read('scripts/package-windows.mjs'),
    /const config = \{\s+identifier,\s+version: payload.version,/u,
  );
});

// Simulate the two signing tools entirely in memory on non-executable test bytes.
function fakeSignature(bytes, fault) {
  const prehash = createHash('blake2b512')
    .update(fault === 'payload' ? 'different' : bytes)
    .digest();
  const detached = sign(null, prehash, privateKey);
  const comment =
    `timestamp:1\tfile:VideoHub_${version}_x64_ws0-${fault === 'schema' ? 36 : 37}-setup.exe\tversion:` +
    (fault === 'version' ? '1.0.0' : version) +
    (fault === 'duplicate' ? '\tversion:2.0.0' : '');
  const global = sign(null, Buffer.concat([detached, Buffer.from(comment)]), privateKey);
  const packet = Buffer.concat([Buffer.from(fault === 'algorithm' ? 'Ed' : 'ED'), keyId, detached]);
  if (fault === 'key') packet[2] ^= 1;
  if (fault === 'comment') global[0] ^= 1;
  return base64(
    [
      'untrusted comment: test',
      base64(packet),
      'trusted comment: ' + comment,
      base64(global),
      '',
    ].join('\n'),
  );
}

async function fixture(t) {
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'videohub-fixture-'));
  t.after(() => fs.rm(stage, { recursive: true, force: true }));
  const source = path.join(stage, 'fixture.exe');
  await fs.writeFile(source, 'MZ-not-an-installer');
  const release = takeReleaseOptions(['--release'], { ...options });
  return { stage, source, release, version, workspaceSchema: 37 };
}

function mockTools(fault, calls, updaterOnly = false) {
  return async (command, args, env) => {
    const file = args.at(-1);
    if (command === 'signtool.exe') {
      calls.push(args[0]);
      assert.equal(env, undefined);
      if (args[0] === 'sign') {
        assert.deepEqual(args.slice(1, -1), [
          '/sha1',
          options.VIDEOBUDDY_YOUTUBE_CERT_THUMBPRINT,
          '/fd',
          'SHA256',
          '/tr',
          options.VIDEOBUDDY_YOUTUBE_TIMESTAMP_URL,
          '/td',
          'SHA256',
        ]);
        await fs.appendFile(file, '-mock-authenticode');
      } else {
        assert.deepEqual(args.slice(0, -1), ['verify', '/pa', '/all', '/tw']);
        if (fault === 'windows') throw new Error('Windows verification failed');
      }
      return;
    }
    calls.push('updater');
    assert.equal(path.basename(file), `VideoHub_${version}_x64_ws0-37-setup.exe`);
    assert.equal(command, process.execPath);
    assert.deepEqual(args.slice(1, -1), ['signer', 'sign', '--app-version', version]);
    assert.equal(env.TAURI_SIGNING_PRIVATE_KEY, options.VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY);
    const bytes = await fs.readFile(file);
    assert.equal(
      bytes.toString(),
      updaterOnly ? 'MZ-not-an-installer' : 'MZ-not-an-installer-mock-authenticode',
    );
    if (fault === 'changed') await fs.appendFile(file, 'changed');
    if (fault !== 'missing') await fs.writeFile(file + '.sig', fakeSignature(bytes, fault));
  };
}

test('upload consists only of the Authenticode bytes and a verified version-bound sidecar', async (t) => {
  const input = await fixture(t);
  const calls = [];
  await stageRelease(input, mockTools(null, calls));
  assert.deepEqual(calls, ['sign', 'verify', 'updater']);
  const dir = path.join(input.stage, 'upload');
  const name = `VideoHub_${version}_x64_ws0-37-setup`;
  assert.deepEqual((await fs.readdir(dir)).sort(), [name + '.exe', name + '.json']);
  const bytes = await fs.readFile(path.join(dir, name + '.exe'));
  assert.equal(bytes.toString(), 'MZ-not-an-installer-mock-authenticode');
  const sidecar = JSON.parse(await fs.readFile(path.join(dir, name + '.json'), 'utf8'));
  assert.deepEqual(sidecar, {
    product: 'videohub',
    identifier: 'io.github.wlaowu.videobuddy-youtube',
    version,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    signature: fakeSignature(bytes, null),
    schema_min: 0,
    schema_max: 37,
  });
});

const updaterArgs = ['--release', '--updater-only'];
const updaterOptions = {
  [origin]: options[origin],
  [pub]: pubkey,
  VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY: options.VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY,
  VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY_PASSWORD:
    options.VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY_PASSWORD,
};

test('updater-only is explicit and retains the release trust requirements', async () => {
  for (const args of [
    ['--updater-only'],
    ['--qa', '--updater-only'],
    ['--release'],
    [...updaterArgs, '--qa'],
    [...updaterArgs, '--updater-only'],
  ])
    assert.throws(() => takeReleaseOptions(args, { ...updaterOptions }));
  for (const name of Object.keys(updaterOptions))
    assert.throws(() => takeReleaseOptions(updaterArgs, { ...updaterOptions, [name]: '' }));
  const old = JSON.parse(await fs.readFile(path.join(root, 'packaging/release.json'), 'utf8'));
  for (const change of [{ [origin]: 'http://mock-update-host.org' }, { [pub]: old.pubkey }])
    assert.throws(() => takeReleaseOptions(updaterArgs, { ...updaterOptions, ...change }));
  const env = { ...legacy, ...options, PATH: 'tools' };
  const release = takeReleaseOptions([...updaterArgs, '--offline'], env);
  assert.deepEqual(env, { PATH: 'tools' });
  assert.deepEqual(release.frozenEnv, updaterOptions);
  assert.deepEqual(release.buildEnv, { [origin]: 'https://mock-update-host.org', [pub]: pubkey });
});

test('updater-only signs exact installer bytes and refuses tampered uploads', async (t) => {
  const input = await fixture(t);
  input.release = takeReleaseOptions(updaterArgs, { ...updaterOptions });
  for (const fault of ['version', 'schema', 'payload', 'changed', 'missing', 'key', 'comment']) {
    const calls = [];
    await assert.rejects(stageRelease(input, mockTools(fault, calls, true)));
    assert.deepEqual(calls, ['updater']);
    assert.deepEqual(await fs.readdir(input.stage), ['fixture.exe']);
  }
  const calls = [];
  const result = await stageRelease(input, mockTools(null, calls, true));
  assert.deepEqual(calls, ['updater']);
  const dir = path.join(input.stage, 'upload');
  const name = `VideoHub_${version}_x64_ws0-37-setup`;
  assert.deepEqual((await fs.readdir(dir)).sort(), [name + '.exe', name + '.json']);
  const bytes = await fs.readFile(path.join(dir, name + '.exe'));
  assert.deepEqual(bytes, await fs.readFile(input.source));
  assert.equal(result.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(result.signature, fakeSignature(bytes, null));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, name + '.json'), 'utf8')), result);
});

test('non-Windows input cannot reach the updater signer', async (t) => {
  const input = await fixture(t);
  await fs.writeFile(input.source, 'text file');
  const calls = [];
  await assert.rejects(stageRelease(input, mockTools(null, calls)), /Windows 可执行文件头/u);
  assert.deepEqual(calls, ['sign', 'verify']);
  assert.deepEqual(await fs.readdir(input.stage), ['fixture.exe']);
});

test('no partial upload on failed verification, mutation or missing signature', async (t) => {
  const input = await fixture(t);
  for (const fault of [
    'windows',
    'missing',
    'version',
    'duplicate',
    'schema',
    'algorithm',
    'key',
    'payload',
    'comment',
    'changed',
  ]) {
    const calls = [];
    await assert.rejects(stageRelease(input, mockTools(fault, calls)), fault);
    assert.deepEqual(
      calls,
      fault === 'windows' ? ['sign', 'verify'] : ['sign', 'verify', 'updater'],
    );
    assert.deepEqual(await fs.readdir(input.stage), ['fixture.exe']);
  }
  for (const change of [
    { workspaceSchema: 23 },
    { workspaceSchema: 0 },
    { version: '0.0.0' },
    { version: '2.0.0-rc1' },
  ]) {
    const calls = [];
    await assert.rejects(stageRelease({ ...input, ...change }, mockTools(null, calls)));
    assert.deepEqual(calls, []);
  }
});
