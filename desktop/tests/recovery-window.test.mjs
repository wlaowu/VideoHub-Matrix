import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import * as launcher from '../scripts/recovery-window.mjs';
import base from '../crates/desktop-shell/tauri.conf.json' with { type: 'json' };

const profile = {
  root: 'http://127.0.0.1:5418',
  organizationId: 'matrix-a',
  deviceName: '制作机 2',
};
const workspace = 'D:\\工作区\\已登记设备';

test('the native launcher keeps the standard Tauri origin, window, CSP and capabilities', () => {
  assert.equal(typeof launcher.stationLaunch, 'function');
  const result = launcher.stationLaunch(JSON.stringify(profile), workspace, {
    TAURI_CONFIG: 'untrusted',
    VIDEOHUB_COLLECTION_LAB: 'untrusted',
    VIDEOHUB_PAIRING_LAB: 'untrusted',
    VIDEOHUB_PAIRING_WORKSPACE: 'untrusted',
    VITE_MATRIX_COLLECTION_PREVIEW: '1',
    OPENAI_API_KEY: 'untrusted',
    LOCALAPPDATA: 'D:\\local',
  });
  assert.equal(base.app.windows[0].label, 'main');
  assert.equal(base.app.windows[0].url, undefined);
  assert.equal(base.build.devUrl, 'http://127.0.0.1:5297');
  assert.equal(result.origin, base.build.devUrl);
  assert.ok(base.app.security.devCsp.includes(result.origin));
  assert.ok(!base.app.security.csp.includes(result.origin));
  assert.deepEqual(result.args, [
    'scripts/cargo.mjs',
    'build',
    '--locked',
    '--offline',
    '-p',
    'videohub-matrix',
    '-p',
    'videohub-matrix-daemon',
  ]);
  assert.deepEqual(result.runtime, {
    LOCALAPPDATA: 'D:\\local',
    VIDEOHUB_PAIRING_WORKSPACE: workspace,
    VIDEOHUB_PAIRING_LAB: JSON.stringify(profile),
  });
  assert.equal(result.build.VIDEOHUB_PAIRING_LAB, undefined);
  assert.equal(result.build.TAURI_CONFIG, undefined);
  assert.doesNotMatch(JSON.stringify(result), /untrusted/);
});

test('the desktop accepts only the local station fields and a Windows drive path', () => {
  assert.equal(typeof launcher.stationLaunch, 'function');
  for (const change of [
    { root: 'https://example.test' },
    { root: 'http://localhost:5418' },
    { root: 'http://127.0.0.1:5418/' },
    { root: 'http://127.0.0.1:5418?debug' },
    { root: 'http://127.0.0.1:5417' },
    { organizationId: 'other\norg' },
    { deviceName: ' ' },
    { vaultKey: 'test-only' },
    { password: 'test-only' },
  ]) {
    assert.throws(
      () => launcher.stationLaunch(JSON.stringify({ ...profile, ...change }), workspace, {}),
      /工作站配置/,
    );
  }
  assert.throws(
    () => launcher.stationLaunch('{"test-only":', workspace, {}),
    (err) => /工作站配置/.test(err.message) && !err.message.includes('test-only'),
  );
  for (const path of [
    'relative',
    '\\\\host\\share\\data',
    '\\data',
    'C:\\',
    'C:\\root\\..\\data',
  ]) {
    assert.throws(() => launcher.stationLaunch(JSON.stringify(profile), path, {}), /工作区/);
  }
});

test('a rebuild leaves running files untouched and a repeated launch uses the same native pair', (t) => {
  assert.equal(typeof launcher.stageNativePair, 'function');
  const out = mkdtempSync(join(tmpdir(), 'vhm-stage-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const window = 'videohub-matrix.exe';
  const daemon = 'videohub-matrix-daemon.exe';
  writeFileSync(join(out, window), 'shell-a');
  writeFileSync(join(out, daemon), 'worker-a');
  const v1 = launcher.stageNativePair(out, workspace, profile.organizationId);
  assert.notEqual(v1, out);
  assert.equal(launcher.stageNativePair(out, workspace, profile.organizationId), v1);
  writeFileSync(join(out, daemon), 'worker-b');
  const v2 = launcher.stageNativePair(out, workspace, profile.organizationId);
  assert.notEqual(v1, v2);
  assert.equal(readFileSync(join(v1, daemon), 'utf8'), 'worker-a');
  assert.equal(readFileSync(join(v2, daemon), 'utf8'), 'worker-b');
  assert.equal(readFileSync(join(v2, window), 'utf8'), 'shell-a');
  writeFileSync(join(v2, window), 'changed');
  assert.throws(() => launcher.stageNativePair(out, workspace, profile.organizationId), /运行副本/);
  assert.equal(readFileSync(join(v2, window), 'utf8'), 'changed');
});

test('the selected workspace belongs to its own executable pair; only compilation receives the offline cache', (t) => {
  const cfg = launcher.stationLaunch(
    JSON.stringify(profile),
    workspace,
    { CARGO_HOME: 'D:\\old' },
    'F:\\cargo-cache',
  );
  assert.equal(cfg.build.CARGO_HOME, 'F:\\cargo-cache');
  assert.equal(cfg.runtime.CARGO_HOME, undefined);
  assert.throws(
    () => launcher.stationLaunch(JSON.stringify(profile), workspace, {}, '\\\\host\\cache'),
    /缓存/,
  );
  const out = mkdtempSync(join(tmpdir(), 'vhm-stage-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  for (const name of ['videohub-matrix.exe', 'videohub-matrix-daemon.exe'])
    writeFileSync(join(out, name), name);
  const first = launcher.stageNativePair(out, workspace, profile.organizationId);
  assert.equal(launcher.stageNativePair(out, workspace, profile.organizationId), first);
  assert.notEqual(launcher.stageNativePair(out, workspace + '-2', profile.organizationId), first);
  assert.notEqual(launcher.stageNativePair(out, workspace, 'matrix-b'), first);
});

test('a worker for another workspace cannot affect startup and an old owner is never replaced', () => {
  assert.equal(typeof launcher.checkOwner, 'function');
  const current = 'D:\\build\\videohub-matrix-daemon.exe';
  const old = 'D:\\older\\videohub-matrix-daemon.exe';
  const args = { CommandLine: 'program --station-lab "' + workspace + '"' };
  launcher.checkOwner(workspace, current, []);
  launcher.checkOwner(workspace, current, [{ ...args, ExecutablePath: current.toUpperCase() }]);
  launcher.checkOwner(workspace, current, [
    { CommandLine: args.CommandLine.replace(workspace, workspace + '-other'), ExecutablePath: old },
  ]);
  assert.throws(
    () => launcher.checkOwner(workspace, current, [{ ...args, ExecutablePath: old }]),
    /旧版/,
  );
  assert.throws(() => launcher.checkOwner(workspace, current, [{ ...args, ExecutablePath: old }]), {
    code: 'MATRIX_WORKSPACE_BUSY',
  });
});

test('readiness requires the Matrix title and local main entry from Vite', () => {
  assert.equal(typeof launcher.isWorkstationPage, 'function');
  const index = readFileSync(new URL('../apps/web/index.html', import.meta.url), 'utf8');
  assert.ok(launcher.isWorkstationPage(index));
  assert.ok(
    launcher.isWorkstationPage(index.replace('/src/main.tsx', '/src/main.tsx?t=1768100012345')),
  );
  assert.equal(
    launcher.isWorkstationPage(index.replace('VideoHub Matrix', 'Other Project')),
    false,
  );
  assert.equal(launcher.isWorkstationPage(index.replace('/src/main.tsx', '/other.tsx')), false);
  assert.equal(
    launcher.isWorkstationPage(index.replace('/src/main.tsx', 'https://example.test/src/main.tsx')),
    false,
  );
});
