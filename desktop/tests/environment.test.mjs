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

function cargoWorkspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'matrix-cargo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '工作 目录');
  fs.mkdirSync(dir);
  return {
    dir,
    target: path.join(dir, 'target'),
    marker: path.join(dir, 'artifacts/cargo/.workspace-root'),
    outside: path.join(root, 'outside'),
  };
}

test('cargo reuses the correct marker without truncating or touching it', (t) => {
  const { dir, target, marker } = cargoWorkspace(t);
  const canonical = fs.realpathSync(dir);
  assert.equal(prepareCargo(dir).CARGO_TARGET_DIR, path.join(canonical, 'target'));
  assert.equal(fs.readFileSync(marker, 'utf8'), canonical);
  fs.utimesSync(marker, 1000000000, 1000000000);
  const before = fs.statSync(marker).mtimeMs;
  prepareCargo(dir);
  fs.mkdirSync(target);
  prepareCargo(dir);
  assert.equal(fs.statSync(marker).mtimeMs, before);
});

test('moving a workspace is recoverable after moving the previous target aside', (t) => {
  const { dir, target, marker, outside } = cargoWorkspace(t);
  prepareCargo(dir);
  fs.mkdirSync(target);
  fs.writeFileSync(marker, outside);
  assert.throws(() => prepareCargo(dir), /工程位置已变化/);
  fs.renameSync(target, outside);
  prepareCargo(dir);
  assert.equal(fs.readFileSync(marker, 'utf8'), fs.realpathSync(dir));
});

test('a failed marker write preserves the original and removes the partial file', (t) => {
  const { dir, marker, outside } = cargoWorkspace(t);
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, outside);
  const failure = new Error('disk full');
  const write = fs.writeFileSync;
  const fault = t.mock.method(fs, 'writeFileSync', (file, data, options) => {
    write(file, data.slice(0, 2), options);
    throw failure;
  });
  assert.throws(
    () => prepareCargo(dir),
    (error) => error === failure,
  );
  fault.mock.restore();
  assert.equal(fs.readFileSync(marker, 'utf8'), outside);
  assert.deepEqual(fs.readdirSync(path.dirname(marker)), ['.workspace-root']);
  prepareCargo(dir);
  assert.equal(fs.readFileSync(marker, 'utf8'), fs.realpathSync(dir));
});

test('a conflicting temporary marker belongs to the original creator', (t) => {
  const { dir, marker } = cargoWorkspace(t);
  const open = fs.openSync;
  const fault = t.mock.method(fs, 'openSync', (file, flags, mode) => {
    if (flags === 'wx') fs.writeFileSync(file, 'preserve');
    return open(file, flags, mode);
  });
  assert.throws(() => prepareCargo(dir), { code: 'EEXIST' });
  fault.mock.restore();
  const directory = path.dirname(marker);
  const entries = fs.readdirSync(directory);
  assert.equal(entries.length, 1);
  assert.equal(fs.readFileSync(path.join(directory, entries[0]), 'utf8'), 'preserve');
  assert.equal(fs.existsSync(marker), false);
});

test('a missing temporary file during cleanup does not mask the rename failure', (t) => {
  const { dir, marker } = cargoWorkspace(t);
  const failure = new Error('rename failed');
  t.mock.method(fs, 'renameSync', (temporary) => {
    fs.unlinkSync(temporary);
    throw failure;
  });
  assert.throws(
    () => prepareCargo(dir),
    (error) => error === failure,
  );
  assert.deepEqual(fs.readdirSync(path.dirname(marker)), []);
});

test('cargo refuses a regular file at target even with a matching marker', (t) => {
  const { dir, target } = cargoWorkspace(t);
  prepareCargo(dir);
  fs.writeFileSync(target, 'preserve');
  assert.throws(() => prepareCargo(dir), /构建目录/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'preserve');
});

for (const name of ['target', 'artifacts', 'artifacts/cargo']) {
  test(`cargo refuses redirected ${name} without creating files elsewhere`, (t) => {
    const { dir, outside } = cargoWorkspace(t);
    const link = path.join(dir, name);
    fs.mkdirSync(outside);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(outside, link, 'junction');
    assert.throws(() => prepareCargo(dir), /目录/);
    assert.deepEqual(fs.readdirSync(outside), []);
    fs.rmdirSync(outside);
    assert.throws(() => prepareCargo(dir), /目录/);
    assert.equal(fs.existsSync(outside), false);
  });
}

for (const kind of ['hardlink', 'symlink']) {
  test(`cargo refuses a marker ${kind} without overwriting the linked path`, (t) => {
    const { dir, marker, outside } = cargoWorkspace(t);
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    if (kind === 'symlink' && process.platform === 'win32') {
      // Junctions exercise reparse points without the file symlink privilege.
      fs.mkdirSync(outside);
      fs.symlinkSync(outside, marker, 'junction');
      assert.throws(() => prepareCargo(dir), /标记/);
      assert.deepEqual(fs.readdirSync(outside), []);
      return;
    }
    fs.writeFileSync(outside, 'preserve');
    if (kind === 'hardlink') fs.linkSync(outside, marker);
    else fs.symlinkSync(outside, marker);
    assert.throws(() => prepareCargo(dir), /标记/);
    assert.equal(fs.readFileSync(outside, 'utf8'), 'preserve');
  });
}
