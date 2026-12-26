import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

// Keep the inventory independent of the implementation. Never mutate the real fixtures.
const names = [
  'ai-text-formats-v1',
  'material-modes-v1',
  'material-topic-budget-v1',
  'resource-library-cache-v1',
  'source-cleanup-projection-v1',
  'source-cleanup-v2',
  'source-cleanup-v3',
  'workstation-v1',
  'powertokens-v1',
  'collection-v1',
];

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'matrix-contracts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = join(root, 'scripts', 'check-shared-contracts.mjs');
  mkdirSync(dirname(script));
  copyFileSync(new URL('./check-shared-contracts.mjs', import.meta.url), script);
  const pairs = names.map((name) => {
    const file = name + '.json';
    const paths = [
      join(root, 'desktop/contracts', name.startsWith('material-') ? '' : 'fixtures', file),
      join(root, 'server/contracts/fixtures', file),
    ];
    for (const target of paths) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, JSON.stringify({ name, title: '样例' }));
    }
    return paths;
  });
  function run() {
    const child = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
    if (child.error) throw child.error;
    return child;
  }
  return { run, pairs, root };
}

test('each registered pair rejects byte drift even for equivalent JSON', (t) => {
  const { run, pairs } = sandbox(t);
  assert.equal(run().status, 0);
  for (const [i, [, file]] of pairs.entries()) {
    const value = JSON.stringify({ name: names[i], title: '样例' });
    writeFileSync(file, value + '\n');
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /fixture drift/);
    assert.ok(result.stderr.includes(names[i]));
    writeFileSync(file, value);
  }
  assert.equal(run().status, 0);
});

for (const [reason, content] of [
  ['JSON', '{"example":"SENSITIVE_SENTINEL",}'],
  ['UTF-8', Buffer.from([0x22, 0xff, 0x22])],
]) {
  test('rejects matching invalid ' + reason + ' without printing the input', (t) => {
    const { run, pairs } = sandbox(t);
    for (const file of pairs[0]) writeFileSync(file, content);
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid UTF-8 JSON/);
    assert.doesNotMatch(result.stderr, /SENSITIVE_SENTINEL/);
  });
}

test('a linked parent cannot substitute a fixture tree', (t) => {
  const { run, pairs, root } = sandbox(t);
  const parent = dirname(pairs[0][1]);
  const moved = join(root, 'alternative');
  renameSync(parent, moved);
  symlinkSync(moved, parent, 'junction');
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Symlink forbidden/);
});

test('a directory cannot replace a regular contract file', (t) => {
  const { run, pairs } = sandbox(t);
  const file = pairs[1][0];
  rmSync(file);
  mkdirSync(file);
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Expected regular file/);
});
