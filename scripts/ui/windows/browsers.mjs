// From WSL after the local builds. Only the disposable runtime generates the
// browser credentials, sent via stdin to a short-lived Windows Node child.
import assert from 'node:assert/strict';
import { fork, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const home = mkdtempSync('/tmp/vhm-win-ui-');
const tools = resolve('scripts/postiz-tools/node_modules/.bin');
const runtime = fork(resolve('scripts/quality/matrix-runtime.mjs'), ['--test'], {
  execPath: join(tools, 'node'),
  env: {
    HOME: home,
    TMPDIR: home,
    PATH: tools + ':/usr/local/bin:/usr/bin:/bin',
    MATRIX_PROFILE_DIR: home,
    MATRIX_VITE_NODE: process.execPath,
    MATRIX_COLLECTION_PROVIDER: 'mock',
    CHECKPOINT_DISABLE: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    MATRIX_TEST_TEMPORAL: resolve('artifacts/postiz-local/temporal'),
  },
});
const end = once(runtime, 'exit');
try {
  const [{ web, api }] = await Promise.race([
    once(runtime, 'message', { signal: AbortSignal.timeout(65000) }),
    end.then(() => {
      throw Error('runtime stopped');
    }),
  ]);
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(web + '/auth/login')).ok) break;
    } catch {
      /* Wait for the disposable Next server. */
    }
    if (i > 80) throw Error('startup');
    await delay(150);
  }
  const script = execFileSync('wslpath', ['-w', resolve('scripts/ui/windows/browsers.cjs')], {
    encoding: 'utf8',
  }).trim();
  const child = spawn('node.exe', [script], {
    stdio: ['pipe', 'inherit', 'inherit'],
    timeout: 360000,
  });
  const exit = once(child, 'exit');
  child.stdin.end(
    JSON.stringify({ web, api, account: JSON.parse(readFileSync(join(home, 'workbench.json'))) }),
  );
  const [code] = await exit;
  assert.equal(code, 0);
} finally {
  if (runtime.connected) runtime.disconnect();
  await end;
  rmSync(home, { recursive: true, force: true });
}
