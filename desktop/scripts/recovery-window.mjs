import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { root } from './environment.mjs';
import base from '../crates/desktop-shell/tauri.conf.json' with { type: 'json' };

const origin = 'http://127.0.0.1:5398';

// Applied only to this locked debug build. Keep native commands disabled.
export function recoveryConfig() {
  return {
    build: { devUrl: origin },
    app: {
      windows: [
        {
          ...base.app.windows[0],
          title: 'VideoHub Matrix 3.0 · 工作站',
          width: 1200,
          height: 800,
          url: origin + '/#recovery',
        },
      ],
      security: { devCsp: base.app.security.devCsp.replaceAll(':5297', ':5398') },
    },
  };
}

async function checkHost() {
  const response = await fetch(origin + '/__recovery/state', {
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok || (await response.json()).lab !== 'matrix-recovery-v1')
    throw Error('本机调试服务未就绪。');
}

if (import.meta.main) {
  if (process.platform !== 'win32') throw Error('需要 Windows 原生 Node。');
  await checkHost();
  execFileSync(
    process.execPath,
    ['scripts/cargo.mjs', 'build', '--locked', '-p', 'videohub-matrix'],
    {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, TAURI_CONFIG: JSON.stringify(recoveryConfig()) },
    },
  );
  await checkHost();
  const child = spawn(path.join(root, 'target/debug/videohub-matrix.exe'), [], {
    cwd: root,
    windowsHide: true,
    detached: true,
    stdio: 'ignore',
  });
  await once(child, 'spawn');
  child.unref();
}
