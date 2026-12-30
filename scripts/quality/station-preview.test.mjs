// Verify application wiring without launching the user's persistent development environment.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { withRecoveryFixture } from './recovery-fixture.mjs';

const text = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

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
