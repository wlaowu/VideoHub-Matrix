// Verify application wiring without launching the user's persistent development environment.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { withRecoveryFixture } from './recovery-fixture.mjs';

const text = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

test('Windows shortcut gives a scoped failure reason without exposing logs or replacing the owner', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'matrix-shortcut-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, 'scripts/quality');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, 'start-recovery.sh'), text('./start-recovery.sh'));
  writeFileSync(join(scripts, 'matrix-dev.sh'), 'exit "$SERVICE_STATUS"');
  for (const mode of ['admin', 'client']) {
    writeFileSync(
      join(scripts, 'open-' + mode + '.sh'),
      'echo private-diagnostic; exit "$OPEN_STATUS"',
    );
  }
  const message = join(root, 'popup.txt');
  writeFileSync(
    join(root, 'powershell.exe'),
    '#!/bin/sh\nprintf "%s" "$*" >> "$HOME/popup.txt"\n',
    { mode: 0o700 },
  );
  function launch(mode, service, open, status) {
    writeFileSync(message, '');
    const result = spawnSync('bash', ['scripts/quality/start-recovery.sh', mode], {
      cwd: root,
      env: {
        HOME: root,
        WSL_DISTRO_NAME: 'Test',
        PATH: root + ':/usr/bin:/bin',
        SERVICE_STATUS: String(service),
        OPEN_STATUS: String(open),
      },
    });
    assert.equal(result.status, status);
    const command = readFileSync(message, 'utf8');
    assert.doesNotMatch(command, /private-diagnostic/);
    return command;
  }
  assert.equal(launch('client', 0, 0, 0), '');
  assert.match(launch('client', 0, 73, 73), /旧版后台.*无需重启 WSL/);
  assert.match(launch('client', 0, 1, 1), /客户端未能启动/);
  assert.match(launch('admin', 0, 1, 1), /5417\/overview/);
  assert.match(launch('client', 2, 0, 2), /服务未能启动/);
  assert.match(launch('admin', 69, 0, 69), /无法连接本机 Docker/);
});

test('Docker 未就绪时不重建、不打断已运行的联调服务', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'matrix-preflight-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, 'scripts/quality');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, 'matrix-dev.sh'), text('./matrix-dev.sh'));
  const stub = (file, script) =>
    writeFileSync(join(root, file), '#!/bin/sh\n' + script, { mode: 0o700 });
  stub('docker', 'echo "$*" > "$PWD/probe"; exit 1');
  stub(
    'systemctl',
    'case "$2" in is-active) exit "$ACTIVE";; show) echo "$PWD";; stop) touch stopped;; esac',
  );
  for (const [mode, active] of [
    ['start', '1'],
    ['restart', '0'],
  ]) {
    const result = spawnSync('bash', ['scripts/quality/matrix-dev.sh', mode], {
      cwd: root,
      env: { HOME: root, PATH: root + ':/usr/bin:/bin', ACTIVE: active },
      encoding: 'utf8',
    });
    assert.equal(result.status, 69);
    assert.match(result.stderr, /无法连接本机 Docker/);
    assert.match(
      readFileSync(join(root, 'probe'), 'utf8'),
      /--host unix:\/\/\/var\/run\/docker.sock version/,
    );
    assert.equal(existsSync(join(root, 'stopped')), false);
  }
});

test('Matrix development and Windows shortcut use one launcher, without the test bridge', () => {
  const { scripts } = JSON.parse(text('../../package.json'));
  for (const mode of ['start', 'stop', 'status']) {
    const name = mode === 'start' ? 'dev:matrix' : 'dev:matrix:' + mode;
    assert.equal(scripts[name], 'bash scripts/quality/matrix-dev.sh ' + mode);
  }
  assert(!scripts['dev:admin'] && !scripts['dev:recovery']);
  assert.ok(scripts['dev:server']);
  assert.doesNotMatch(text('../delegate.mjs'), /dev:(admin|recovery)|recovery-dev\.mjs/);
  const launcher = text('./matrix-dev.sh');
  const shortcut = text('./start-recovery.sh');
  assert.match(launcher, /matrix-runtime\.mjs/);
  assert.match(shortcut, /matrix-dev\.sh/);
  assert(!existsSync(new URL('./recovery-dev.mjs', import.meta.url)));
  const entries = Object.entries(scripts)
    .filter(([name]) => name.startsWith('dev:'))
    .map(([, cmd]) => cmd);
  for (const source of [...entries, launcher, shortcut, text('./matrix-runtime.mjs')]) {
    assert.doesNotMatch(
      source,
      /recovery-(?:dev|fixture|workspace)\.mjs|collection-lab\.mjs|recovery-console|__recovery|admin-[0-9]+\.sock/,
    );
  }
});

test('the disposable HTTP fixture separates origins, stations and management actions', async () => {
  await withRecoveryFixture(async ({ origin, desktop, admin }) => {
    const write = (source, action = 'settings', station = 'WS-01') =>
      fetch(origin + '/' + action + '?station=' + station, {
        method: 'POST',
        headers: { origin: source, 'x-matrix-lab': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ autoCollect: true }),
        redirect: 'error',
      });
    assert.equal((await fetch(origin + '/')).status, 403);
    for (const station of ['WS-01', 'WS-02']) {
      const path = origin + '/state?station=' + station;
      const state = await desktop(station);
      assert.equal(state.lab, 'matrix-recovery-v1');
      assert.equal(state.station, station);
      assert(!state.orders && !state.finance);
      assert.equal(
        (await fetch(path, { headers: { Origin: 'https://example.invalid' } })).status,
        403,
      );
      assert.equal(
        (
          await fetch(origin + '/settings?station=' + station, {
            method: 'POST',
            headers: { Origin: origin },
          })
        ).status,
        403,
      );
      assert.equal(
        (await write('http://localhost:' + new URL(origin).port, 'settings', station)).status,
        403,
      );
      assert.equal((await desktop(station)).settings.autoCollect, false);
    }
    for (const action of [
      'balance',
      'restore',
      'policy',
      'charge',
      'disable',
      'enable',
      'transfer',
    ]) {
      assert.equal((await write(origin, action)).status, 403, action);
    }
    assert.equal((await fetch(origin + '/state?station=WS-01&admin=1')).status, 403);
    assert.equal((await write(origin)).status, 200);
    assert.equal((await desktop('WS-01')).settings.autoCollect, true);
    assert.equal((await desktop('WS-02')).settings.autoCollect, false);
    const managed = await admin();
    assert.ok(managed.finance && Array.isArray(managed.orders));
    assert.equal(managed.settings.autoCollect, true);
    assert.equal(managed.packets, 0);
  });
});
