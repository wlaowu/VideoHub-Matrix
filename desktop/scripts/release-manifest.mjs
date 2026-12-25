import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { root } from './environment.mjs';
import { digest, safeRelative } from './package-resources.mjs';

export function releaseManifest(receipt, configuration, notes, now = new Date()) {
  if (
    receipt.status !== 'update_signed_candidate' ||
    receipt.identifier !== configuration.identifier ||
    !/^\d+\.\d+\.\d+$/u.test(receipt.version) ||
    !/^[a-f0-9]{64}$/u.test(receipt.sha256) ||
    !receipt.updateSignature ||
    !Number.isSafeInteger(receipt.bytes) ||
    receipt.bytes < 1 ||
    receipt.bytes > 768 * 1024 * 1024 ||
    !Number.isSafeInteger(receipt.workspaceSchema)
  )
    throw new Error('候选收据不符合发布合同。');
  const installer = safeRelative(receipt.installer);
  if (installer.includes('/') || !installer.endsWith('.exe'))
    throw new Error('候选安装器文件名无效。');
  const endpoint = new URL(configuration.endpoint);
  if (endpoint.protocol !== 'https:') throw new Error('更新源必须使用 HTTPS。');
  return {
    product: configuration.product,
    identifier: configuration.identifier,
    version: receipt.version,
    notes,
    pub_date: now.toISOString(),
    schema_min: 0,
    schema_max: receipt.workspaceSchema,
    platforms: {
      'windows-x86_64': {
        url: `${endpoint.origin}/publisher/desktop/releases/${receipt.version}/${receipt.sha256}/${installer}`,
        signature: receipt.updateSignature,
        sha256: receipt.sha256,
        size: receipt.bytes,
      },
    },
  };
}

export async function createManifest(directory) {
  const receipt = JSON.parse(await fs.readFile(path.join(directory, 'receipt.json'), 'utf8'));
  const configuration = JSON.parse(
    await fs.readFile(path.join(root, 'packaging/release.json'), 'utf8'),
  );
  const file = path.join(directory, safeRelative(receipt.installer));
  const bytes = await fs.readFile(file);
  if (digest(bytes) !== receipt.sha256 || bytes.length !== receipt.bytes)
    throw new Error('候选字节与收据不符。');
  const notes = await fs.readFile(path.join(root, 'packaging/release-notes.md'), 'utf8');
  const manifest = releaseManifest(receipt, configuration, notes);
  await fs.writeFile(
    path.join(directory, 'latest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    { flag: 'wx' },
  );
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error('请提供一个候选目录。');
  const manifest = await createManifest(path.resolve(process.argv[2]));
  console.log(`候选清单已生成 ${manifest.version}`);
}
