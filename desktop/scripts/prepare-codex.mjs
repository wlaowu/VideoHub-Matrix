import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(
  await fs.readFile(path.join(root, 'tools/codex-manifest.json'), 'utf8'),
);
const cache = path.join(root, 'tools/cache');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
async function verify(directory) {
  const canonical = await fs.realpath(directory);
  for (const file of manifest.files) {
    const target = path.join(directory, file.path);
    const actual = await fs.realpath(target);
    if (
      !actual.startsWith(canonical + path.sep) ||
      !(await fs.lstat(target)).isFile() ||
      hash(await fs.readFile(target)) !== file.sha256
    )
      throw new Error('官方 Codex 工具内容校验失败，保留原文件，请核对后再处理。');
  }
}
export async function prepareCodex() {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('当前固定工具仅支持 Windows x64。');
  await fs.mkdir(cache, { recursive: true });
  const destination = path.join(cache, manifest.directory);
  let existing = false;
  try {
    await fs.access(destination);
    existing = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (existing) {
    await verify(destination);
    return;
  }
  const temporary = await fs.mkdtemp(path.join(cache, '.codex-'));
  try {
    const packageRoot = path.join(temporary, 'package');
    for (const archive of manifest.archives) {
      console.log(`准备官方 Codex ${manifest.version}（${archive.file}）…`);
      const archivePath = path.join(temporary, archive.file);
      let bytes;
      try {
        bytes = await fs.readFile(path.join(root, 'artifacts/local-ai', archive.file));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (!bytes) {
        const response = await fetch(archive.url, { signal: AbortSignal.timeout(600000) });
        if (!response.ok) throw new Error(`Codex 下载未完成（HTTP ${response.status}）。`);
        bytes = Buffer.from(await response.arrayBuffer());
      }
      if (hash(bytes) !== archive.sha256) throw new Error('Codex 下载摘要不匹配，未安装。');
      await fs.writeFile(archivePath, bytes, { flag: 'wx' });
      if (
        archive.entries.some(
          (entry) =>
            !entry.startsWith('package/') ||
            entry.includes('..') ||
            entry.includes('\\') ||
            entry.includes(':'),
        )
      )
        throw new Error('工具清单路径无效。');
      await promisify(execFile)(
        'tar.exe',
        ['-xzf', archivePath, '-C', temporary, '--', ...archive.entries],
        { windowsHide: true, timeout: 120000 },
      );
    }
    await verify(packageRoot);
    await fs.rename(packageRoot, destination);
  } finally {
    const absolute = path.resolve(temporary);
    if (
      path.dirname(absolute) !== path.resolve(cache) ||
      !path.basename(absolute).startsWith('.codex-')
    )
      throw new Error('工具临时目录边界不匹配，未清理。');
    await fs.rm(absolute, { recursive: true, force: true });
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await prepareCodex();
