import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { root } from './environment.mjs';
import { prepareTools } from './prepare-tools.mjs';
import { prepareCodex } from './prepare-codex.mjs';

export const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const readJson = async (name) => JSON.parse(await fs.readFile(path.join(root, name), 'utf8'));

export function safeRelative(name) {
  if (!name || /[\\:]/u.test(name) || name.split('/').some((p) => !p || p === '.' || p === '..'))
    throw new Error('安装资源清单包含无效路径。');
  return name;
}

export async function copyFile(source, destination, expected) {
  const info = await fs.lstat(source);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('安装资源不能使用链接。');
  const bytes = await fs.readFile(source);
  if (expected && digest(bytes) !== expected) throw new Error('安装资源摘要不匹配。');
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(destination, bytes, { flag: 'wx' });
}

async function tree(source, target) {
  const info = await fs.lstat(source);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('安装资源根目录不能使用链接。');
  for (const file of await fs.readdir(source, { withFileTypes: true })) {
    if (file.isSymbolicLink()) throw new Error('安装资源目录不能含链接。');
    const from = path.join(source, file.name);
    const to = path.join(target, file.name);
    if (file.isDirectory()) await tree(from, to);
    else await copyFile(from, to);
  }
}

export async function fileManifest(directory) {
  const files = [];
  async function visit(folder, prefix = '') {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const name = safeRelative(prefix + entry.name);
      if (entry.isSymbolicLink()) throw new Error('安装负载中存在链接。');
      if (entry.isDirectory()) await visit(path.join(folder, entry.name), `${name}/`);
      else {
        const bytes = await fs.readFile(path.join(folder, entry.name));
        files.push({ path: name, bytes: bytes.length, sha256: digest(bytes) });
      }
    }
  }
  await visit(directory);
  return files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}

export async function prepareNode() {
  const manifest = await readJson('tools/node-manifest.json');
  const target = path.join(root, 'tools/cache', manifest.file);
  let bytes;
  try {
    bytes = await fs.readFile(target);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!bytes) {
    // A matching development runtime is reusable; it is still checked against Node's pinned release.
    const current = await fs.readFile(process.execPath);
    if (digest(current) === manifest.sha256) bytes = current;
    else {
      const response = await fetch(manifest.url, { signal: AbortSignal.timeout(600000) });
      if (!response.ok) throw new Error(`Node运行依赖下载失败（${response.status}）。`);
      bytes = Buffer.from(await response.arrayBuffer());
    }
    if (digest(bytes) !== manifest.sha256) throw new Error('Node运行依赖摘要不匹配。');
    await fs.writeFile(target, bytes, { flag: 'wx' });
  }
  if (digest(bytes) !== manifest.sha256) throw new Error('现有Node缓存摘要不匹配，原文件已保留。');
  return manifest;
}

export function frontendDirectory(stage) {
  // A Windows drive prefix is also a valid URL scheme to Tauri's untagged enum.
  const relative = path.relative(
    path.join(root, 'crates/desktop-shell'),
    path.join(stage, 'web-dist'),
  );
  return `./${relative.split(path.sep).join('/')}`;
}

export async function stageResources(stage) {
  await prepareTools();
  await prepareCodex();
  const node = await prepareNode();
  const media = await readJson('tools/manifest.json');
  const codex = await readJson('tools/codex-manifest.json');
  const resources = path.join(stage, 'resources');
  await fs.mkdir(resources, { recursive: true });
  // Explicit public inputs only. Never walk the workspace, user data or ignored root configurations.
  for (const name of ['manifest.json', 'node-manifest.json', 'codex-manifest.json'])
    await copyFile(path.join(root, 'tools', name), path.join(resources, 'tools', name));
  for (const tool of [media.ytDlp, media.ffmpeg, node])
    await copyFile(
      path.join(root, 'tools/cache', safeRelative(tool.file)),
      path.join(resources, 'tools/cache', tool.file),
      tool.sha256,
    );
  for (const file of codex.files)
    await copyFile(
      path.join(root, 'tools/cache', codex.directory, safeRelative(file.path)),
      path.join(resources, 'tools/cache', codex.directory, file.path),
      file.sha256,
    );
  for (const tool of [media.ytDlp, media.ffmpeg])
    await copyFile(
      path.join(root, 'tools', safeRelative(tool.licenseFile)),
      path.join(resources, 'tools', tool.licenseFile),
      tool.licenseSha256,
    );
  await copyFile(
    path.join(root, 'tools', node.licenseFile),
    path.join(resources, 'tools', node.licenseFile),
    node.licenseSha256,
  );
  // These additional license texts are repository-owned, immutable upstream copies.
  for (const name of ['Codex-Apache-2.0.txt', 'Pillow-13.0.0.txt'])
    await copyFile(
      path.join(root, 'tools/licenses', name),
      path.join(resources, 'tools/licenses', name),
    );
  await copyFile(
    path.join(root, 'packaging/THIRD-PARTY-NOTICES.txt'),
    path.join(resources, 'THIRD-PARTY-NOTICES.txt'),
  );
  await tree(path.join(root, 'dist-local-ai'), path.join(resources, 'dist-local-ai'));
  await tree(path.join(root, 'dist'), path.join(stage, 'web-dist'));
  await tree(path.join(root, 'apps/web/public/help'), path.join(resources, 'help'));
  const version = (await readJson('package.json')).version;
  const files = await fileManifest(resources);
  await fs.writeFile(
    path.join(resources, 'package-manifest.json'),
    JSON.stringify({ schemaVersion: 1, version, files }, null, 2) + '\n',
    { flag: 'wx' },
  );
  return { resources, version, files };
}
