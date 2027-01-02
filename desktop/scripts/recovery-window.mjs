// The WSL shortcut starts Vite first. Use the same Tauri window, IPC and
// default native-station feature as the product, with a private debug workspace.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  renameSync,
  rmSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import path from 'node:path';
import { root } from './environment.mjs';
import base from '../crates/desktop-shell/tauri.conf.json' with { type: 'json' };

const shell = 'videohub-matrix';
const daemon = 'videohub-matrix-daemon';
const binaries = [shell + '.exe', daemon + '.exe'];

function readProfile(input) {
  const invalid = new Error('工作站配置无效。请检查本地服务和矩阵设置。');
  let value;
  try {
    value = JSON.parse(input);
  } catch {
    throw invalid;
  }
  if (
    !value ||
    Object.keys(value).length !== 3 ||
    value.root !== 'http://127.0.0.1:5418' ||
    typeof value.organizationId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,256}$/.test(value.organizationId) ||
    typeof value.deviceName !== 'string' ||
    !value.deviceName.trim() ||
    [...value.deviceName].length > 80 ||
    /[\x00-\x1f\x7f]/.test(value.deviceName)
  )
    throw invalid;
  return { root: value.root, organizationId: value.organizationId, deviceName: value.deviceName };
}

const allowed =
  /^(ProgramData|SystemRoot|WINDIR|COMSPEC|PATHEXT|PATH|USERPROFILE|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|TEMP|TMP|ProgramFiles(?:\(x86\))?|ProgramW6432|CommonProgramFiles(?:\(x86\))?|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|COMPUTERNAME|USERNAME|USERDOMAIN)$/i;
const tools =
  /^(CARGO_HOME|RUSTUP_HOME|RUSTUP_TOOLCHAIN|CARGO_BUILD_JOBS|CARGO_PROFILE_DEV_DEBUG)$/i;

function drivePath(value) {
  return (
    typeof value === 'string' &&
    /^[A-Za-z]:\\[^\\]/.test(value) &&
    value === path.win32.normalize(value) &&
    !/[\"<>|?*\x00-\x1f:]/.test(value.slice(2))
  );
}

export function stationLaunch(input, workspace, inherited, cache) {
  const station = readProfile(input);
  if (!drivePath(workspace)) {
    throw new Error('工作区必须使用独立的 Windows 本地绝对路径。');
  }
  const origin = base.build.devUrl;
  if (origin !== 'http://127.0.0.1:5297') throw new Error('原生开发入口与客户端配置不一致。');
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => allowed.test(key)));
  const cargo = Object.fromEntries(Object.entries(inherited).filter(([key]) => tools.test(key)));
  if (cache !== undefined) {
    if (!drivePath(cache)) throw new Error('离线缓存必须位于 Windows 本地目录。');
    for (const name of Object.keys(cargo))
      if (name.toUpperCase() === 'CARGO_HOME') delete cargo[name];
    cargo.CARGO_HOME = cache;
  }
  return {
    origin,
    organizationId: station.organizationId,
    args: ['scripts/cargo.mjs', 'build', '--locked', '--offline', '-p', shell, '-p', daemon],
    build: { ...env, ...cargo },
    runtime: {
      ...env,
      VIDEOHUB_PAIRING_WORKSPACE: workspace,
      VIDEOHUB_PAIRING_LAB: JSON.stringify(station),
    },
  };
}

function fingerprint(directory) {
  const hash = createHash('sha256');
  for (const file of binaries) {
    const source = path.join(directory, file);
    if (!lstatSync(source).isFile()) throw new Error('原生程序文件无效。');
    hash.update(createHash('sha256').update(readFileSync(source)).digest());
  }
  return hash.digest('hex');
}

// Cargo may replace its outputs. Neither a running daemon nor its window
// uses those paths. Identical builds keep the native single-instance identity.
export function stageNativePair(output, workspace, organizationId) {
  const digest = fingerprint(output);
  const key = createHash('sha256')
    .update(JSON.stringify([digest, workspace.toLowerCase(), organizationId]))
    .digest('hex');
  const dir = path.join(output, 'matrix-' + key);
  if (!existsSync(dir)) {
    // Publish both binaries together; interruption must not leave a half-build
    // at the reusable path.
    const tmp = mkdtempSync(path.join(output, '.matrix-'));
    try {
      for (const file of binaries)
        copyFileSync(path.join(output, file), path.join(tmp, file), constants.COPYFILE_EXCL);
      renameSync(tmp, dir);
    } catch (err) {
      rmSync(tmp, { recursive: true, force: true });
      throw err;
    }
  }
  if (
    !lstatSync(dir).isDirectory() ||
    readdirSync(dir).some((file) => !binaries.includes(file)) ||
    fingerprint(dir) !== digest
  ) {
    throw new Error('原生运行副本不完整或已变更，已停止启动。');
  }
  return dir;
}

// A detached daemon can outlive the window. Only a process owning the exact
// workspace can conflict; other independent runs and release installs are left alone.
export function checkOwner(workspace, expected, processes) {
  for (const entry of processes) {
    const flag = entry.CommandLine?.match(/\s--station-lab\s+(?:"([^"]+)"|(\S+))\s*$/);
    if (!flag || path.win32.relative(workspace, flag[1] || flag[2])) continue;
    if (!entry.ExecutablePath || path.win32.relative(expected, entry.ExecutablePath)) {
      throw Object.assign(
        new Error('旧版后台仍占用本工作区。请保留当前任务，待后台退出后再启动新版。'),
        { code: 'MATRIX_WORKSPACE_BUSY' },
      );
    }
  }
}

function localWorkers() {
  const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8
    $items=Get-CimInstance Win32_Process -Filter "Name='videohub-matrix-daemon.exe'" |
      Select-Object ExecutablePath,CommandLine
    ConvertTo-Json -InputObject @($items) -Compress`;
  try {
    return JSON.parse(
      execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command', script], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 12000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).replace(/^\uFEFF/, ''),
    );
  } catch {
    throw new Error('无法核对本机工作站后台，请稍后重试。');
  }
}

export function isWorkstationPage(content) {
  return (
    content.includes('<title>VideoHub Matrix</title>') &&
    /<script\b[^>]*\ssrc="\/src\/main\.tsx(?:\?t=\d+)?"/.test(content)
  );
}

async function checkHost(origin) {
  const response = await fetch(origin, { redirect: 'error', signal: AbortSignal.timeout(4500) });
  const content = response.ok && (await response.text());
  if (!content || !isWorkstationPage(content)) {
    throw new Error('本机工作台未就绪或端口被其他服务占用。');
  }
}

if (import.meta.main) {
  try {
    if (process.platform !== 'win32') throw new Error('需要 Windows 原生 Node。');
    const config = stationLaunch(
      readFileSync(0, 'utf8'),
      process.argv[2],
      process.env,
      process.argv[3],
    );
    await checkHost(config.origin);
    execFileSync(process.execPath, config.args, { cwd: root, stdio: 'inherit', env: config.build });
    const dir = stageNativePair(
      path.join(root, 'target', 'debug'),
      process.argv[2],
      config.organizationId,
    );
    checkOwner(process.argv[2], path.join(dir, binaries[1]), localWorkers());
    await checkHost(config.origin);
    const child = spawn(path.join(dir, binaries[0]), [], {
      cwd: dir,
      env: config.runtime,
      windowsHide: true,
      detached: true,
      stdio: 'ignore',
    });
    await once(child, 'spawn');
    child.unref();
  } catch (err) {
    console.error(err.message);
    process.exitCode = err.code === 'MATRIX_WORKSPACE_BUSY' ? 73 : 1;
  }
}
