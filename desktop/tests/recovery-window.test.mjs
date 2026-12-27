import assert from 'node:assert/strict';
import test from 'node:test';
import { recoveryConfig } from '../scripts/recovery-window.mjs';
import base from '../crates/desktop-shell/tauri.conf.json' with { type: 'json' };

test('only the debug recovery shell points to the dedicated local Vite server', () => {
  const config = recoveryConfig();
  const [window] = config.app.windows;
  assert.equal(window.label, 'main');
  assert.equal(window.url, 'http://127.0.0.1:5398/#recovery');
  assert.equal(config.build.devUrl, 'http://127.0.0.1:5398');
  assert.equal(config.app.security.devCsp, base.app.security.devCsp.replaceAll(':5297', ':5398'));
  assert.equal(config.app.security.csp, undefined);
  assert.equal(config.identifier, undefined);
  assert.equal(config.app.security.capabilities, undefined);
  assert.equal(base.build.devUrl, 'http://127.0.0.1:5297');
  assert.equal(base.app.windows[0].url, undefined);
});
