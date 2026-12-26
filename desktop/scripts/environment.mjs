import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const root = fileURLToPath(new URL('..', import.meta.url));

function checkBuildDirectory(directory) {
  // lstat also sees dangling links and Windows junctions.
  const entry = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (entry && !entry.isDirectory()) {
    throw new Error('构建目录必须是独立目录，不能使用链接或普通文件。');
  }
  return !!entry;
}

function publishMarker(marker, workspace) {
  const temporary = path.join(path.dirname(marker), `${randomUUID()}.tmp`);
  // Only a successful exclusive open gives this invocation a file to clean up.
  const fd = fs.openSync(temporary, 'wx');
  let writeError;
  try {
    fs.writeFileSync(fd, workspace);
  } catch (error) {
    writeError = error;
  }
  try {
    fs.closeSync(fd);
    if (writeError) throw writeError;
    fs.renameSync(temporary, marker);
  } catch (error) {
    try {
      fs.unlinkSync(temporary);
    } catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') console.warn('未能清理构建目录的临时标记。');
    }
    throw writeError ?? error;
  }
}

export function prepareCargo(workspace = root) {
  const canonical = fs.realpathSync(workspace);
  const target = path.join(canonical, 'target');
  const artifacts = path.join(canonical, 'artifacts');
  const cargo = path.join(artifacts, 'cargo');
  const marker = path.join(cargo, '.workspace-root');
  const cached = checkBuildDirectory(target);
  checkBuildDirectory(artifacts);
  checkBuildDirectory(cargo);
  const entry = fs.lstatSync(marker, { throwIfNoEntry: false });
  if (entry && (!entry.isFile() || entry.nlink !== 1)) {
    throw new Error('构建目录标记必须是独立的普通文件。');
  }
  const previous = entry ? fs.readFileSync(marker, 'utf8') : '';
  if (!path.isAbsolute(previous) || path.relative(previous, canonical) !== '') {
    if (cached) {
      throw new Error(
        '工程位置已变化。请移走新工程内的 target 生成目录后重新构建；不要修改权限索引。',
      );
    }
    // Concurrent Cargo invocations must never see a partially written marker.
    fs.mkdirSync(cargo, { recursive: true });
    publishMarker(marker, canonical);
  }
  return { ...process.env, CARGO_TARGET_DIR: target };
}

export async function checkPort(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', (cause) =>
      reject(
        new Error(
          `开发端口 ${port} 已被占用。请关闭属于本项目的旧开发服务后重试；程序不会结束其他进程。`,
          { cause },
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
