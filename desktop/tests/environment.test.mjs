import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { checkPort, prepareCargo } from '../scripts/environment.mjs';

test('occupied port fails without terminating its owner', async () => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(checkPort(server.address().port), /已被占用/);
    assert.equal(server.listening, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('moved workspace refuses stale caches without deleting anything', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starter-cache-'));
  try {
    prepareCargo(dir);
    fs.mkdirSync(path.join(dir, 'target'));
    const marker = path.join(dir, 'artifacts/cargo/.workspace-root');
    fs.writeFileSync(marker, 'X:/old-project');
    assert.throws(() => prepareCargo(dir), /工程位置已变化/);
    assert.equal(fs.readFileSync(marker, 'utf8'), 'X:/old-project');
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
