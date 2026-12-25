import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import { root, prepareCargo } from './environment.mjs';
import {
  digest,
  fileManifest,
  stageResources,
  copyFile,
  safeRelative,
  prepareNode,
  frontendDirectory,
} from './package-resources.mjs';
import { prepareTools } from './prepare-tools.mjs';
import { prepareCodex } from './prepare-codex.mjs';
import { identifier, installerMode, stageRelease, takeReleaseOptions } from './package-release.mjs';
const productName = 'VideoHub';

function run(args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      stdio: 'inherit',
      windowsHide: true,
      ...options,
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`打包步骤未完成（退出码${code}）。`)),
    );
  });
}

async function sourceIdentity() {
  const frozen = await frozenInputs();
  if (frozen) {
    const files = [];
    for (const file of frozen.files)
      files.push({
        path: safeRelative(file.path),
        sha256: digest(await fs.readFile(path.join(root, safeRelative(file.path)))),
      });
    return { head: frozen.head, files };
  }
  const git = promisify(execFile);
  const { stdout } = await git(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.'],
    { cwd: root, encoding: 'utf8' },
  );
  const files = [];
  for (const name of [...new Set(stdout.split('\0'))].sort()) {
    if (
      !/^(?:apps\/|crates\/|contracts\/|scripts\/|tools\/|packaging\/|Cargo\.|package(?:-lock)?\.json$)/u.test(
        name,
      )
    )
      continue;
    const bytes = await fs.readFile(path.join(root, name));
    files.push({ path: name, sha256: digest(bytes) });
  }
  return {
    head: (await git('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })).stdout.trim(),
    files,
  };
}

async function frozenInputs() {
  try {
    return JSON.parse(await fs.readFile(path.join(root, '.package-source.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function freezeSource(stage) {
  await prepareTools();
  await prepareCodex();
  const node = await prepareNode();
  const inputs = await sourceIdentity();
  // MSVC's CMake file tracker still has short-path limits. Keep the independent
  // source/target close to the project root, separate from the descriptive output path.
  const source = path.join(root, 'artifacts/pkg', crypto.randomUUID().slice(0, 8));
  for (const file of inputs.files)
    await copyFile(
      path.join(root, safeRelative(file.path)),
      path.join(source, file.path),
      file.sha256,
    );
  await fs.writeFile(
    path.join(source, '.package-source.json'),
    JSON.stringify({ ...inputs, output: stage }, null, 2) + '\n',
    { flag: 'wx' },
  );
  // Build-only dependencies are shared; native target and runtime resources remain independent.
  await fs.symlink(
    await fs.realpath(path.join(root, 'node_modules')),
    path.join(source, 'node_modules'),
    'junction',
  );
  const media = JSON.parse(await fs.readFile(path.join(source, 'tools/manifest.json'), 'utf8'));
  const codex = JSON.parse(
    await fs.readFile(path.join(source, 'tools/codex-manifest.json'), 'utf8'),
  );
  for (const tool of [media.ytDlp, media.ffmpeg, node])
    await copyFile(
      path.join(root, 'tools/cache', tool.file),
      path.join(source, 'tools/cache', tool.file),
      tool.sha256,
    );
  for (const file of codex.files)
    await copyFile(
      path.join(root, 'tools/cache', codex.directory, safeRelative(file.path)),
      path.join(source, 'tools/cache', codex.directory, file.path),
      file.sha256,
    );
  return source;
}

async function buildPackage(args, frozen, release) {
  const mode = installerMode(args);
  const channel = !release
    ? 'qa'
    : release.authenticode === null
      ? 'release-updater-only'
      : 'release';
  const stage = frozen
    ? frozen.output
    : path.join(
        root,
        'artifacts/packages',
        `${new Date().toISOString().replace(/[:.]/gu, '-')}-${channel}-${mode}-${crypto.randomUUID().slice(0, 8)}`,
      );
  await fs.mkdir(stage, { recursive: true });
  if (frozen && path.dirname(stage) !== path.resolve(root, '../../packages'))
    throw new Error('冻结构建输出目录不在本工程打包边界内。');
  console.log(`本轮打包记录：${stage}`);
  if (!frozen) {
    const source = await freezeSource(stage);
    await run([path.join(source, 'scripts/package-windows.mjs'), ...args], {
      cwd: source,
      env: { ...process.env, ...release?.frozenEnv },
    });
    return;
  }
  const inputs = await sourceIdentity();
  if (JSON.stringify(inputs) !== JSON.stringify({ head: frozen.head, files: frozen.files }))
    throw new Error('冻结源码身份不一致，未开始构建。');
  const workspaceSource = await fs.readFile(
    path.join(root, 'crates/app-core/src/publisher/store.rs'),
    'utf8',
  );
  const workspaceSchema = Number(
    workspaceSource.match(/^const SCHEMA_VERSION: u32 = (\d+);/mu)?.[1],
  );
  if (!Number.isSafeInteger(workspaceSchema) || workspaceSchema < 1)
    throw new Error('无法核对冻结源码的工作区版本，未开始构建。');
  await fs.writeFile(
    path.join(stage, 'source-inputs.json'),
    JSON.stringify(inputs, null, 2) + '\n',
  );

  await run([
    path.join(root, 'node_modules/typescript/bin/tsc'),
    '--noEmit',
    '-p',
    'apps/web/tsconfig.json',
  ]);
  await run([
    path.join(root, 'node_modules/vite/bin/vite.js'),
    'build',
    '--config',
    'apps/web/vite.config.ts',
  ]);
  await run([
    path.join(root, 'node_modules/typescript/bin/tsc'),
    '--noEmit',
    '-p',
    'apps/local-ai/tsconfig.json',
  ]);
  await run([
    path.join(root, 'node_modules/vite/bin/vite.js'),
    'build',
    '--config',
    'apps/local-ai/vite.config.ts',
  ]);
  const payload = await stageResources(stage);
  const cliVersion = JSON.parse(
    await fs.readFile(path.join(root, 'node_modules/@tauri-apps/cli/package.json'), 'utf8'),
  ).version;
  const nsis = JSON.parse(
    await fs.readFile(path.join(root, 'packaging/nsis/upstream.json'), 'utf8'),
  );
  if (cliVersion !== nsis.version)
    throw new Error('Tauri安装模板版本不匹配，请先重新核对模板兼容。');
  const cargo = await fs.readFile(path.join(root, 'crates/desktop-shell/Cargo.toml'), 'utf8');
  const base = JSON.parse(
    await fs.readFile(path.join(root, 'crates/desktop-shell/tauri.conf.json'), 'utf8'),
  );
  if (
    base.productName !== productName ||
    base.identifier !== `${identifier}.dev` ||
    cargo.match(/^version\s*=\s*"([^"\n]+)"/mu)?.[1] !== payload.version
  )
    throw new Error('package、Cargo 版本或 Tauri 产品身份不一致。');
  const config = {
    identifier,
    version: payload.version,
    mainBinaryName: productName,
    build: { beforeBuildCommand: '', frontendDist: frontendDirectory(stage) },
    bundle: {
      active: true,
      targets: ['nsis'],
      createUpdaterArtifacts: false,
      publisher: productName,
      resources: { [payload.resources + path.sep]: 'resources/' },
      windows: {
        allowDowngrades: false,
        bundleVCRuntime: true,
        webviewInstallMode: {
          type: mode === 'offline' ? 'offlineInstaller' : 'embedBootstrapper',
          silent: true,
        },
        nsis: {
          installMode: 'currentUser',
          languages: ['SimpChinese', 'English'],
          displayLanguageSelector: false,
          compression: 'zlib',
          startMenuFolder: productName,
          installerIcon: path.join(root, 'crates/desktop-shell/icons/icon.ico'),
          uninstallerIcon: path.join(root, 'crates/desktop-shell/icons/icon.ico'),
          installerHooks: path.join(root, 'packaging/nsis/publisher.nsh'),
          template: path.join(root, 'packaging/nsis/installer.nsi'),
        },
      },
    },
  };
  const configFile = path.join(stage, 'tauri.package.json');
  await fs.writeFile(configFile, JSON.stringify(config, null, 2));
  // Cargo and target ownership still go through the project's mandatory wrapper.
  const buildEnv = { ...prepareCargo(), ...release?.buildEnv };
  // Both installed channels share product data and process locks.
  const features = 'custom-protocol,qa-installation';
  await run(
    [
      'scripts/desktop.mjs',
      'build',
      '--features',
      features,
      '--config',
      configFile,
      '--',
      '--locked',
    ],
    {
      env: buildEnv,
    },
  );
  const frontend = await fileManifest(path.join(stage, 'web-dist'));
  const { stdout } = await promisify(execFile)(
    path.join(root, 'target/release', productName + '.exe'),
    ['--verify-frontend'],
    { cwd: stage, encoding: 'utf8', windowsHide: true, timeout: 30000 },
  );
  const embeddedFrontend = JSON.parse(stdout);
  if (embeddedFrontend.ok !== true || embeddedFrontend.files !== frontend.length)
    throw new Error('实际程序的内嵌界面资源不完整，本轮安装包不交付。');
  if (
    embeddedFrontend.identifier !== identifier ||
    embeddedFrontend.updateEnabled !== Boolean(release)
  )
    throw new Error('实际程序的安装身份或更新状态与打包配置不一致。');
  const after = await sourceIdentity();
  if (JSON.stringify(after) !== JSON.stringify(inputs)) {
    await fs.writeFile(
      path.join(stage, 'source-after.json'),
      JSON.stringify(after, null, 2) + '\n',
    );
    throw new Error('构建期间源码发生变化，本轮候选不交付，请按最新源码重新打包。');
  }
  const bundle = path.join(root, 'target/release/bundle/nsis');
  const builtInstaller = `${productName}_${payload.version}_x64-setup.exe`;
  if (release) {
    if (release.authenticode === null)
      console.log('仅使用 Tauri 更新签名，Windows 安装器未做 Authenticode 签名。');
    const manifest = await stageRelease({
      source: path.join(bundle, builtInstaller),
      stage,
      version: payload.version,
      workspaceSchema,
      release,
    });
    console.log(
      `正式候选已验签，请配对交付 EXE 和 JSON：${path.join(stage, 'upload')}\nSHA256 ${manifest.sha256}`,
    );
    return;
  }
  const installer = `${productName}-QA_${payload.version}_x64_${mode}.exe`;
  const bytes = await fs.readFile(path.join(bundle, builtInstaller));
  await fs.writeFile(path.join(stage, installer), bytes, { flag: 'wx' });
  const report = {
    schemaVersion: 1,
    status: 'local_qa_candidate',
    version: payload.version,
    workspaceSchema,
    identifier,
    mode,
    installer,
    bytes: bytes.length,
    sha256: digest(bytes),
    resources: payload.files,
    frontend,
    embeddedFrontend,
    updater: 'disabled',
    windowsSignature: 'unsigned_local_qa',
    nativeInstallation: 'pending_user_test',
    sourceInputsSha256: digest(await fs.readFile(path.join(stage, 'source-inputs.json'))),
    sourceDirectory: root,
  };
  await fs.writeFile(path.join(stage, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
  await fs.writeFile(path.join(stage, 'SHA256SUMS.txt'), `${report.sha256}  ${installer}\n`);
  console.log(`已构建本地 QA 安装包：${path.join(stage, installer)}\nSHA256 ${report.sha256}`);
}

const lockPath = path.join(root, 'artifacts', 'windows-package.lock');
let lock;
try {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('打包仅支持Windows x64。');
  const args = process.argv.slice(2);
  const release = takeReleaseOptions(args, process.env);
  await fs.mkdir(path.dirname(lockPath), { recursive: true });
  lock = await fs.open(lockPath, 'wx');
  await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  await buildPackage(args, await frozenInputs(), release);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (lock) {
    await lock.close();
    await fs.unlink(lockPath);
  }
}
