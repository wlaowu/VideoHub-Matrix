import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import { spawn } from 'node:child_process';

export const root = fileURLToPath(new URL('..', import.meta.url));

export function prepareCargo(workspace = root) {
  const canonical = fs.realpathSync(workspace);
  const target = path.join(canonical, 'target');
  const marker = path.join(canonical, 'artifacts', 'cargo', '.workspace-root');
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink())
    throw new Error('构建目录不能是链接，请使用独立 target 目录。');
  if (fs.existsSync(target)) {
    const previous = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '';
    if (!path.isAbsolute(previous) || path.relative(previous, canonical) !== '') {
      throw new Error(
        '工程位置已变化。请移走新工程内的 target 生成目录后重新构建；不要修改权限索引。',
      );
    }
  }
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, canonical);
  return { ...process.env, CARGO_TARGET_DIR: target };
}

export async function checkPort(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', () =>
      reject(
        new Error(
          `开发端口 ${port} 已被占用。请关闭属于本项目的旧开发服务后重试；程序不会结束其他进程。`,
        ),
      ),
    );
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}

export function run(command, args, options = {}) {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', ...options });
  child.on('error', (error) => {
    console.error(`无法启动开发工具：${error.message}`);
    process.exitCode = 1;
  });
  child.on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
  // Ctrl+C is delivered to the foreground process group on Windows. No image-name kill.
  process.on('SIGINT', () => {
    if (process.platform !== 'win32' && !child.killed) child.kill('SIGINT');
  });
  return child;
}
