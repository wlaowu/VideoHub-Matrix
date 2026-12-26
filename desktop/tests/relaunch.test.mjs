import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { tauriArgs } from '../scripts/desktop.mjs';
import { checkPort, root } from '../scripts/environment.mjs';
import { debugIdentity, prepareDevelopment } from '../scripts/development.mjs';
import desktop from '../crates/desktop-shell/tauri.conf.json' with { type: 'json' };

const lab = ['dev', '--features', 'workstation-lab', '--no-watch'];

test('Tauri passes --locked to Cargo in both development and debug builds', () => {
  assert.deepEqual(tauriArgs(['dev']), ['dev', '--no-watch', '--', '--locked']);
  assert.deepEqual(tauriArgs(lab), [...lab, '--', '--locked']);
  const build = ['build', '--debug', '--no-bundle'];
  assert.deepEqual(tauriArgs(build), [...build, '--', '--locked']);
  const locked = [...build, '--', '--offline', '--locked'];
  assert.deepEqual(tauriArgs(locked), locked);
});

test('Tauri, Cargo and application options stay in their own argument groups', () => {
  const app = ['--', '--no-watch', '--locked'];
  const config = ['--config', 'a path/config.json'];
  assert.deepEqual(tauriArgs(['dev', ...config, '--', '--offline', ...app]), [
    'dev',
    ...config,
    '--no-watch',
    '--',
    '--locked',
    '--offline',
    ...app,
  ]);
});

test('the launcher uses the same debug build identity as the Windows shell', () => {
  const expected = 1818512472634247837n;
  assert.equal(debugIdentity('F:/Apps/videohub-matrix.exe', '3.0.0-dev.1'), expected);
  assert.equal(debugIdentity('f:\\apps\\VIDEOHUB-MATRIX.exe', '3.0.0-dev.1'), expected);
  assert.notEqual(debugIdentity('F:/Apps/videohub-matrix.exe', '3.0.0-dev.2'), expected);
  assert.notEqual(debugIdentity('F:/Other/videohub-matrix.exe', '3.0.0-dev.1'), expected);
});

test('the launcher probes the Tauri port and targets only the Matrix development window', async () => {
  const ports = [];
  const targets = [];
  const probe = async (port) => {
    ports.push(port);
    throw new Error('occupied', { cause: { code: 'EADDRINUSE' } });
  };
  const restore = (target) => {
    targets.push(target);
    return true;
  };
  assert.equal(await prepareDevelopment(lab, { probe, restore }), false);
  assert.deepEqual(ports, [Number(new URL(desktop.build.devUrl).port)]);
  const executable = path.join(realpathSync(root), 'target/debug/videohub-matrix.exe');
  assert.deepEqual(targets, [
    {
      MATRIX_EXE: executable,
      MATRIX_BUILD: String(debugIdentity(executable, desktop.version)),
      MATRIX_INSTANCE: 'app.videohub.matrix.dev.Instance.v1',
    },
  ]);
});

test('an occupied port can only restore the verified workstation, without contacting its listener', async () => {
  const server = net.createServer((socket) => {
    socket.destroy();
    assert.fail('a relaunch must not send traffic to the port owner');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const probe = () => checkPort(server.address().port);
    const build = () => assert.fail('never rebuild while another instance owns the port');
    const noRestore = () => assert.fail('only the explicit lab may restore a workstation');
    assert.equal(await prepareDevelopment(lab, { probe, build, restore: () => true }), false);
    await assert.rejects(
      prepareDevelopment(lab, { probe, build, restore: () => false }),
      /已被占用/,
    );
    await assert.rejects(
      prepareDevelopment(['dev'], { probe, build, restore: noRestore }),
      /已被占用/,
    );
    assert.equal(server.listening, true);
  } finally {
    server.close();
  }
});

test('first launch builds the locked worker before Tauri, and build failure stops startup', async () => {
  const probe = async () => {};
  const restore = () => assert.fail('a free port never activates another application');
  const builds = [];
  const build = (args) => builds.push(args);
  assert.equal(await prepareDevelopment(['dev'], { probe, build, restore }), true);
  assert.deepEqual(builds, []);
  assert.equal(await prepareDevelopment(lab, { probe, build, restore }), true);
  assert.deepEqual(builds, [
    ['scripts/cargo.mjs', 'build', '--locked', '-p', 'videohub-matrix-daemon'],
  ]);
  const fail = () => {
    throw new Error('build failed');
  };
  await assert.rejects(prepareDevelopment(lab, { probe, restore, build: fail }), /build failed/);
  await assert.rejects(prepareDevelopment(lab, { probe: fail, restore, build }), /build failed/);
});

test('a port claimed during the worker build prevents Tauri startup', async () => {
  let occupied = false;
  const probe = async () => {
    if (occupied) throw new Error('port occupied after build');
  };
  const build = () => {
    occupied = true;
  };
  await assert.rejects(prepareDevelopment(lab, { probe, build }), /port occupied after build/);
});
