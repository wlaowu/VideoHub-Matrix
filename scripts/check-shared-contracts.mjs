import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const pairs = [
  ['desktop/contracts/fixtures/collection-v1.json', 'server/contracts/fixtures/collection-v1.json'],
  [
    'desktop/contracts/fixtures/workstation-v1.json',
    'server/contracts/fixtures/workstation-v1.json',
  ],
  [
    'desktop/contracts/fixtures/powertokens-v1.json',
    'server/contracts/fixtures/powertokens-v1.json',
  ],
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

function readFixture(relative) {
  let current = repoRoot;
  const parts = relative.split('/');
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current);
    assert.ok(!stat.isSymbolicLink(), `Symlink forbidden: ${relative}`);
    if (index === parts.length - 1) {
      assert.ok(stat.isFile(), `Expected regular file: ${relative}`);
    } else {
      assert.ok(stat.isDirectory(), `Expected directory: ${relative}`);
    }
  }
  const bytes = fs.readFileSync(current);
  try {
    JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    // JSON.parse may include part of the input in its error message.
    throw new Error(`Invalid UTF-8 JSON: ${relative}`);
  }
  return bytes;
}

for (const [desktopPath, serverPath] of pairs) {
  const desktop = readFixture(desktopPath);
  const server = readFixture(serverPath);
  if (!desktop.equals(server)) {
    const describe = (file, bytes) => {
      const hash = createHash('sha256').update(bytes).digest('hex');
      return `${file} (${hash})`;
    };
    const left = describe(desktopPath, desktop);
    const right = describe(serverPath, server);
    throw new Error(`Shared contract fixture drift between ${left} and ${right}`);
  }
}

console.log(`跨端共享契约夹具 UTF-8 JSON 与逐字节一致性检查通过：${pairs.length} 组。`);
