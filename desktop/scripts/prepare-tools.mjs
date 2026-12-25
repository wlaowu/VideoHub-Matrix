import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await fs.readFile(path.join(root, 'tools/manifest.json'), 'utf8'));
const directory = path.join(root, 'tools/cache');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
export async function prepareTools() {
  await fs.mkdir(directory, { recursive: true });
  for (const tool of [manifest.ytDlp, manifest.ffmpeg]) {
    const destination = path.join(directory, tool.file);
    let existing;
    try {
      existing = await fs.readFile(destination);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (existing && hash(existing) === tool.sha256) continue;
    if (existing) throw new Error(`工具校验失败，请核对后手动移走该文件再重试：${destination}`);
    console.log(`准备第三方工具 ${tool.version}…`);
    const response = await fetch(tool.url, { signal: AbortSignal.timeout(600000) });
    if (!response.ok) throw new Error(`第三方工具下载未完成（HTTP ${response.status}）。`);
    const archive = new Uint8Array(await response.arrayBuffer());
    if (hash(archive) !== (tool.archiveSha256 ?? tool.sha256))
      throw new Error('第三方工具下载摘要不匹配，未安装。');
    const bytes = tool.archiveEntry
      ? unzipSync(archive, { filter: (entry) => entry.name === tool.archiveEntry })[
          tool.archiveEntry
        ]
      : archive;
    if (!bytes || hash(bytes) !== tool.sha256)
      throw new Error('第三方工具内容摘要不匹配，未安装。');
    const temporary = path.join(directory, `${tool.file}.${crypto.randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, bytes, { flag: 'wx' });
      await fs.link(temporary, destination);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareTools();
}
