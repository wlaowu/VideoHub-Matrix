import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { constants, type BigIntStats, type Dir } from 'node:fs';
import { open, link, unlink, lstat, access, opendir } from 'node:fs/promises';
import { dirname, join, isAbsolute, resolve } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { parseJson } from '../../http/json.ts';
import { HttpFailure } from '../../http/failure.ts';

import {
  releaseMetadata as schema,
  firstWorkspaceSchema,
  type Metadata,
} from '../../../packages/business-contracts/src/desktop-release.ts';
export {
  identifier,
  product,
  versionPattern,
  type Metadata,
} from '../../../packages/business-contracts/src/desktop-release.ts';
export type ReleaseConfig = { directory: string; publicKey: string };
function decode(value: string) {
  const result = Buffer.from(value, 'base64');
  if (!result.length || result.toString('base64') !== value) throw new Error('BAD_BASE64');
  return result;
}
function lines(value: string) {
  return decode(value).toString('utf8').trimEnd().split(/\r?\n/);
}
function parseKey(value: string) {
  const parts = lines(value),
    bytes = decode(parts[1]);
  if (
    parts.length !== 2 ||
    !parts[0].startsWith('untrusted comment:') ||
    bytes.length !== 42 ||
    bytes.subarray(10).every((byte) => byte === 0) ||
    !bytes.subarray(0, 2).equals(Buffer.from('Ed')) ||
    createHash('sha256').update(bytes.subarray(10)).digest('hex') ===
      '490a8d524a63a7ece6a63353a81cf12809b03b181c68ca6ecd69ff5e6fd72ccb'
  )
    throw new Error('BAD_UPDATE_KEY');
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), bytes.subarray(10)]),
    format: 'der',
    type: 'spki',
  });
  return { id: bytes.subarray(2, 10), key };
}
export async function releaseConfig(
  env: NodeJS.ProcessEnv,
  origin: string,
): Promise<ReleaseConfig | undefined> {
  const directory = env.YOUTUBE_RELEASE_DIR,
    publicKey = env.YOUTUBE_UPDATE_PUBKEY?.trim();
  if (!directory && !publicKey) return;
  if (
    !directory ||
    !publicKey ||
    !isAbsolute(directory) ||
    new URL(origin).protocol !== 'https:' ||
    !(await lstat(resolve(directory))).isDirectory()
  )
    throw new Error('RELEASE_CONFIG_INVALID');
  parseKey(publicKey);
  await access(directory, constants.W_OK | constants.R_OK | constants.X_OK);
  return { directory, publicKey };
}
export function metadata(req: IncomingMessage) {
  if (req.headers['content-type'] !== 'application/octet-stream')
    throw new HttpFailure(415, 'INSTALLER_REQUIRED', undefined, '请选择安装包文件。');
  const header = req.headers['x-release-metadata'];
  try {
    if (typeof header !== 'string' || header.length > 8192) throw new Error('BAD_HEADER');
    return schema.parse(parseJson(decode(header).toString('utf8')));
  } catch {
    throw new HttpFailure(400, 'INVALID_RELEASE', undefined, '发行清单格式、产品或版本不匹配。');
  }
}
// Tauri 2.14 restore_update requires a signed version. Verify both minisign signatures,
// including the trusted comment, before making an installer eligible for publication.
function verifyReceipt(config: ReleaseConfig, m: Metadata, prehash: Buffer) {
  try {
    const { id, key } = parseKey(config.publicKey);
    const parts = lines(m.signature);
    const sig = decode(parts[1]),
      global = decode(parts[3]);
    const prefix = 'trusted comment: ';
    if (
      parts.length !== 4 ||
      !parts[2].startsWith(prefix) ||
      sig.length !== 74 ||
      global.length !== 64 ||
      !sig.subarray(0, 2).equals(Buffer.from('ED')) ||
      !sig.subarray(2, 10).equals(id)
    )
      return false;
    const comment = parts[2].slice(prefix.length);
    const versions = comment.split('\t').filter((field) => field.startsWith('version:'));
    const files = comment.split('\t').filter((field) => field.startsWith('file:'));
    const raw = sig.subarray(10);
    return (
      m.schema_min === 0 &&
      m.schema_max >= firstWorkspaceSchema &&
      files.length === 1 &&
      files[0] === `file:VideoHub_${m.version}_x64_ws0-${m.schema_max}-setup.exe` &&
      versions.length === 1 &&
      versions[0] === 'version:' + m.version &&
      verify(null, prehash, key, raw) &&
      verify(null, Buffer.concat([raw, Buffer.from(comment)]), key, global)
    );
  } catch {
    return false;
  }
}
export async function verifyStream(
  config: ReleaseConfig,
  m: Metadata,
  chunks: AsyncIterable<Buffer>,
  sink?: (bytes: Buffer) => Promise<void>,
) {
  const sha = createHash('sha256'),
    blake = createHash('blake2b512');
  let size = 0,
    header = Buffer.alloc(0);
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > m.size)
      throw new HttpFailure(413, 'RELEASE_TOO_LARGE', undefined, '安装包超过清单大小。');
    if (header.length < 2) header = Buffer.concat([header, chunk.subarray(0, 2 - header.length)]);
    sha.update(chunk);
    blake.update(chunk);
    if (sink) await sink(chunk);
  }
  if (
    size !== m.size ||
    !header.equals(Buffer.from('MZ')) ||
    sha.digest('hex') !== m.sha256 ||
    !verifyReceipt(config, m, blake.digest())
  )
    throw new HttpFailure(
      400,
      'INVALID_SIGNATURE',
      undefined,
      '安装包大小、摘要、版本或工作区兼容范围验签失败。',
    );
}
export function filename(config: ReleaseConfig, sha: string) {
  if (!/^[a-f0-9]{64}$/.test(sha)) throw new Error('BAD_DIGEST');
  return join(config.directory, sha + '.exe');
}
export async function verifyStored(
  config: ReleaseConfig,
  m: Metadata,
  sink?: (bytes: Buffer) => Promise<void>,
) {
  const file = await open(
    filename(config, m.sha256),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat({ bigint: true });
    if (!stat.isFile()) throw new Error('BAD_ARTIFACT');
    await verifyStream(config, m, file.createReadStream({ autoClose: false }), sink);
    return stat;
  } finally {
    await file.close();
  }
}

export type Artifact = { path: string; stat: BigIntStats; sha256?: string };

export async function unchanged({ path, stat }: Artifact) {
  if (!(await lstat(dirname(path))).isDirectory()) return false;
  const current = await lstat(path, { bigint: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err;
  });
  return (
    current?.isFile() &&
    current.dev === stat.dev &&
    current.ino === stat.ino &&
    current.mtimeNs === stat.mtimeNs &&
    current.size === stat.size
  );
}

export async function removeArtifact(item: Artifact) {
  if (await unchanged(item)) await unlink(item.path);
}

const temporary = /^\.upload-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const installer = /^([0-9a-f]{64})\.exe$/;
const hour = 3_600_000;

// Continue past large runs of retained versions without reading the entire directory
// into memory. Release the cursor if the admin stops visiting the releases page.
export function artifactScanner(directory: string) {
  let cursor: Dir | undefined;
  let idle: NodeJS.Timeout | undefined;
  async function close() {
    const current = cursor;
    cursor = undefined;
    await current?.close();
  }
  return async function scan() {
    const now = Date.now();
    const batch: Artifact[] = [];
    clearTimeout(idle);
    try {
      if (!(await lstat(resolve(directory))).isDirectory())
        throw new Error('BAD_RELEASE_DIRECTORY');
      cursor ??= await opendir(directory);
      for (let i = 0; i < 128 && batch.length < 32; i++) {
        const entry = await cursor.read();
        if (!entry) {
          await close();
          return batch;
        }
        const sha256 = installer.exec(entry.name)?.[1];
        if (!entry.isFile() || (!sha256 && !temporary.test(entry.name))) continue;
        const path = join(directory, entry.name);
        const stat = await lstat(path, { bigint: true });
        if (stat.isFile() && stat.mtimeMs < BigInt(now - 24 * hour))
          batch.push({ path, stat, sha256 });
      }
      idle = setTimeout(() => void close().catch(() => {}), 24 * 7 * hour).unref();
      return batch;
    } catch (error) {
      await close();
      throw error;
    }
  };
}

export async function receive(
  config: ReleaseConfig,
  m: Metadata,
  req: IncomingMessage,
  hooks: {
    authorize(): Promise<void>;
    commit(item: Artifact): Promise<void>;
    rollback(item: Artifact): Promise<void>;
  },
) {
  if (Number(req.headers['content-length']) !== m.size)
    throw new HttpFailure(400, 'SIZE_MISMATCH', undefined, '安装包长度与发行清单不符。');
  const temp = join(config.directory, '.upload-' + randomUUID());
  const path = filename(config, m.sha256);
  if (!(await lstat(resolve(config.directory))).isDirectory())
    throw new Error('BAD_RELEASE_DIRECTORY');
  const file = await open(temp, 'wx', 0o600);
  let owned: Artifact | undefined;
  let staged: Artifact | undefined;
  try {
    try {
      await verifyStream(config, m, req.iterator({ destroyOnReturn: false }), (chunk) =>
        file.writeFile(chunk),
      );
      await file.chmod(0o644);
      await file.sync();
    } finally {
      try {
        staged = { path: temp, stat: await file.stat({ bigint: true }) };
      } finally {
        await file.close();
      }
    }
    await hooks.authorize();
    if (!(await unchanged(staged))) throw new Error('BAD_ARTIFACT');
    let stat = staged.stat;
    try {
      await link(temp, path);
      owned = { path, stat, sha256: m.sha256 };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      stat = await verifyStored(config, m);
    }
    await removeArtifact(staged);
    staged = undefined;
    const folder = await open(config.directory, constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      await folder.sync();
    } finally {
      await folder.close();
    }
    await hooks.commit({ path, stat, sha256: m.sha256 });
  } catch (error) {
    // Never unlink an EEXIST target. If reconciliation fails, defer to a later scan.
    if (owned) await hooks.rollback(owned).catch(() => {});
    throw error;
  } finally {
    if (staged) await removeArtifact(staged);
  }
}
