import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { startService } from '../server/src/service.ts';
import { attachDevWeb } from '../server/scripts/dev-web.mjs';

const withDesktop = process.argv.includes('--with-desktop');
if (withDesktop && process.platform !== 'win32')
  throw new Error('桌面联调请在 Windows 原生工作树启动。');
process.chdir(fileURLToPath(new URL('../server/', import.meta.url)));
const origin = 'http://127.0.0.1:' + (process.env.PORT ?? '8230');
process.env.YOUTUBE_ORIGIN = origin;
const stopServer = await startService(attachDevWeb);
if (withDesktop) {
  const desktop = spawn(process.execPath, ['scripts/desktop.mjs', 'dev'], {
    cwd: new URL('../desktop/', import.meta.url),
    env: { ...process.env, VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN: origin + '/' },
    stdio: 'inherit',
  });
  function stopDesktop() {
    if (desktop.pid && desktop.exitCode === null)
      execFile('taskkill.exe', ['/PID', String(desktop.pid), '/T', '/F'], { windowsHide: true });
  }
  process.once('SIGTERM', stopDesktop);
  process.once('SIGINT', stopDesktop);
  try {
    const [code] = await once(desktop, 'exit');
    process.exitCode = code ?? 1;
  } finally {
    process.off('SIGTERM', stopDesktop);
    process.off('SIGINT', stopDesktop);
    await stopServer();
  }
}
