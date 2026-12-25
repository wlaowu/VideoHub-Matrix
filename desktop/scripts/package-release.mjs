import { execFile } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { root } from './environment.mjs';
import { copyFile, digest } from './package-resources.mjs';

export const identifier = 'io.github.wlaowu.videobuddy-youtube';
const originName = 'VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN';
const pubkeyName = 'VIDEOBUDDY_YOUTUBE_UPDATE_PUBKEY';
const privateName = 'VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY';
const passwordName = 'VIDEOBUDDY_YOUTUBE_UPDATE_PRIVATE_KEY_PASSWORD';
const certName = 'VIDEOBUDDY_YOUTUBE_CERT_THUMBPRINT';
const timestampName = 'VIDEOBUDDY_YOUTUBE_TIMESTAMP_URL';

function httpsUrl(value, name, originOnly) {
  const url = URL.parse(value);
  if (
    !url ||
    url.port === '0' ||
    !/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^?#\s\\]*)?$/iu.test(value) ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u.test(url.hostname) ||
    /(?:^|\.)(?:localhost|local|internal|invalid|example|test|example\.(?:com|net|org))$/u.test(
      url.hostname,
    ) ||
    (originOnly && !/^https:\/\/[^/]+\/?$/iu.test(value))
  )
    throw new Error(`${name} 需要有效的公网 HTTPS ${originOnly ? '源站' : '地址'}。`);
  return url;
}

function decode(base64) {
  const buffer = Buffer.from(base64, 'base64');
  if (!base64 || buffer.toString('base64') !== base64)
    throw new Error('更新公钥或签名的 Base64 格式无效。');
  return buffer;
}

function minisignLines(value, count) {
  const lines = decode(value)
    .toString('utf8')
    .replace(/\r?\n$/u, '')
    .split(/\r?\n/u);
  if (lines.length !== count || !lines[0].startsWith('untrusted comment: '))
    throw new Error('更新公钥或签名的 minisign 格式无效。');
  return lines;
}

function parsePublicKey(value) {
  const packet = decode(minisignLines(value, 2)[1]);
  const raw = packet.subarray(10);
  if (
    packet.length !== 42 ||
    !packet.subarray(0, 2).equals(Buffer.from('Ed')) ||
    raw.every((byte) => byte === 0) ||
    // Never accept the legacy Publisher key, even with a rewritten key ID or comment.
    digest(raw) === '490a8d524a63a7ece6a63353a81cf12809b03b181c68ca6ecd69ff5e6fd72ccb'
  )
    throw new Error('需要 VideoHub 专用的 Tauri minisign 公钥。');
  return {
    id: packet.subarray(2, 10),
    key: createPublicKey({
      key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]),
      format: 'der',
      type: 'spki',
    }),
  };
}

export function installerMode(args) {
  if (args.includes('--offline')) return 'offline';
  return args.includes('--online') || args.includes('--release') ? 'online' : 'offline';
}

// Remove signing material before Git, resource preparation, Vite or Cargo can inherit it.
export function takeReleaseOptions(args, env) {
  const release = args.includes('--release');
  const updaterOnly = args.includes('--updater-only');
  const allowed = ['--offline', '--online', '--qa', '--release', '--updater-only'];
  if (
    args.some((arg) => !allowed.includes(arg)) ||
    new Set(args).size !== args.length ||
    (args.includes('--offline') && args.includes('--online')) ||
    (updaterOnly && !release) ||
    (release && args.includes('--qa'))
  )
    throw new Error(
      '请选择 --qa（默认）或 --release，只有 --release 可加 --updater-only。离线和在线选项互斥。',
    );
  const selected = {};
  for (const name of Object.keys(env)) {
    const key = name.toUpperCase();
    if (
      [pubkeyName, privateName, passwordName, certName, timestampName].includes(key) ||
      (release && key === originName)
    ) {
      if (release && !(updaterOnly && [certName, timestampName].includes(key)))
        selected[key] = env[name];
      delete env[name];
    } else if (/^(?:TAURI_SIGNING_|PUBLISHER_RELEASE_)/u.test(key)) delete env[name];
  }
  if (!release) return null;
  const required = [originName, pubkeyName, privateName, passwordName];
  if (!updaterOnly) required.push(certName, timestampName);
  for (const name of required)
    if (!selected[name]?.trim()) throw new Error(`正式打包缺少 ${name}。`);
  const origin = httpsUrl(selected[originName], originName, true).origin;
  const pubkey = selected[pubkeyName].trim();
  const publicKey = parsePublicKey(pubkey);
  if (!updaterOnly && !/^[0-9a-f]{40}$/iu.test(selected[certName]))
    throw new Error(`${certName} 应为 Windows 证书指纹。`);
  return {
    frozenEnv: selected,
    buildEnv: { [originName]: origin, [pubkeyName]: pubkey },
    publicKey,
    authenticode: updaterOnly
      ? null
      : {
          thumbprint: selected[certName],
          timestamp: httpsUrl(selected[timestampName], timestampName, false).href,
        },
    signerEnv: {
      TAURI_SIGNING_PRIVATE_KEY: selected[privateName].trim(),
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: selected[passwordName],
    },
  };
}

function verifyUpdater(prehash, signature, version, signedName, publicKey) {
  const [, encoded, trusted, global] = minisignLines(signature, 4);
  const packet = decode(encoded);
  const comment = trusted.slice('trusted comment: '.length);
  const versions = comment.split('\t').filter((field) => field.startsWith('version:'));
  const files = comment.split('\t').filter((field) => field.startsWith('file:'));
  const detached = packet.subarray(10);
  if (
    !trusted.startsWith('trusted comment: ') ||
    files.length !== 1 ||
    files[0] !== `file:${signedName}` ||
    versions.length !== 1 ||
    versions[0] !== `version:${version}` ||
    packet.length !== 74 ||
    !packet.subarray(0, 2).equals(Buffer.from('ED')) ||
    !packet.subarray(2, 10).equals(publicKey.id) ||
    !verify(null, Buffer.concat([detached, Buffer.from(comment)]), publicKey.key, decode(global)) ||
    !verify(null, prehash, publicKey.key, detached)
  )
    throw new Error('安装包的 ED 预哈希签名、公钥或绑定版本不匹配。');
}

async function runSigningTool(command, args, env) {
  try {
    await promisify(execFile)(command, args, {
      cwd: root,
      windowsHide: true,
      timeout: 300000,
      env: { ...process.env, ...env },
    });
  } catch {
    // Do not relay CLI errors, which can include input or environment values.
    throw new Error(
      command === process.execPath ? 'Tauri 更新签名失败。' : 'Windows 签名或验证失败。',
    );
  }
}

export async function stageRelease(
  { source, stage, version, workspaceSchema, release },
  run = runSigningTool,
) {
  if (
    !/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/u.test(version) ||
    version === '0.0.0' ||
    !Number.isSafeInteger(workspaceSchema) ||
    workspaceSchema < 24 ||
    workspaceSchema > 2147483647
  )
    throw new Error('正式包版本或工作区版本无效。');
  const pending = await fs.mkdtemp(path.join(stage, '.signing-'));
  try {
    // Tauri signs the basename in the trusted comment together with the version.
    const signedName = `VideoHub_${version}_x64_ws0-${workspaceSchema}-setup.exe`;
    const installer = path.join(pending, signedName);
    await copyFile(source, installer);
    if (release.authenticode !== null) {
      await run('signtool.exe', [
        'sign',
        '/sha1',
        release.authenticode.thumbprint,
        '/fd',
        'SHA256',
        '/tr',
        release.authenticode.timestamp,
        '/td',
        'SHA256',
        installer,
      ]);
      await run('signtool.exe', ['verify', '/pa', '/all', '/tw', installer]);
    }
    const { size } = await fs.stat(installer);
    if (size < 2 || size > 768 * 1024 * 1024) throw new Error('签名安装包大小不符合服务端限制。');
    const sha = createHash('sha256');
    let header = Buffer.alloc(0);
    for await (const chunk of createReadStream(installer)) {
      if (header.length < 2) header = Buffer.concat([header, chunk.subarray(0, 2 - header.length)]);
      sha.update(chunk);
    }
    if (!header.equals(Buffer.from('MZ'))) throw new Error('安装包缺少 Windows 可执行文件头。');
    const sha256 = sha.digest('hex');
    await run(
      process.execPath,
      [
        path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'),
        'signer',
        'sign',
        '--app-version',
        version,
        installer,
      ],
      release.signerEnv,
    );
    const signature = (await fs.readFile(installer + '.sig', 'utf8')).trim();
    if (signature.length > 4096) throw new Error('签名超过服务端限制。');
    const finalHash = createHash('sha256');
    const blake = createHash('blake2b512');
    for await (const chunk of createReadStream(installer)) {
      finalHash.update(chunk);
      blake.update(chunk);
    }
    if (finalHash.digest('hex') !== sha256) throw new Error('更新签名期间安装包发生变化。');
    verifyUpdater(blake.digest(), signature, version, signedName, release.publicKey);
    await fs.unlink(installer + '.sig');
    const manifest = {
      product: 'videohub',
      identifier,
      version,
      sha256,
      size,
      signature,
      schema_min: 0,
      schema_max: workspaceSchema,
    };
    await fs.writeFile(installer.slice(0, -4) + '.json', JSON.stringify(manifest, null, 2) + '\n', {
      flag: 'wx',
    });
    await fs.rename(pending, path.join(stage, 'upload'));
    return manifest;
  } finally {
    await fs.rm(pending, { recursive: true, force: true });
  }
}
