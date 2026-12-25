import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const pairs = [
  [
    'desktop/contracts/fixtures/ai-text-formats-v1.json',
    'server/contracts/fixtures/ai-text-formats-v1.json',
  ],
  ['desktop/contracts/material-modes-v1.json', 'server/contracts/fixtures/material-modes-v1.json'],
  [
    'desktop/contracts/material-topic-budget-v1.json',
    'server/contracts/fixtures/material-topic-budget-v1.json',
  ],
  [
    'desktop/contracts/fixtures/resource-library-cache-v1.json',
    'server/contracts/fixtures/resource-library-cache-v1.json',
  ],
  [
    'desktop/contracts/fixtures/source-cleanup-projection-v1.json',
    'server/contracts/fixtures/source-cleanup-projection-v1.json',
  ],
  [
    'desktop/contracts/fixtures/source-cleanup-v2.json',
    'server/contracts/fixtures/source-cleanup-v2.json',
  ],
  [
    'desktop/contracts/fixtures/source-cleanup-v3.json',
    'server/contracts/fixtures/source-cleanup-v3.json',
  ],
];

const sha256 = (relPath) =>
  createHash('sha256')
    .update(fs.readFileSync(path.join(repoRoot, relPath)))
    .digest('hex');

for (const [desktopPath, serverPath] of pairs) {
  const desktopStat = fs.lstatSync(path.join(repoRoot, desktopPath));
  const serverStat = fs.lstatSync(path.join(repoRoot, serverPath));
  assert.ok(!desktopStat.isSymbolicLink(), `Symlink forbidden: ${desktopPath}`);
  assert.ok(!serverStat.isSymbolicLink(), `Symlink forbidden: ${serverPath}`);
  const dHash = sha256(desktopPath);
  const sHash = sha256(serverPath);
  assert.equal(
    dHash,
    sHash,
    `Shared contract fixture drift between ${desktopPath} (${dHash}) and ${serverPath} (${sHash})`,
  );
}

console.log(`跨端共享契约夹具逐字节一致性检查通过：${pairs.length} 组。`);
