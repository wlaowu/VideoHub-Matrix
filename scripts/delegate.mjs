import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

// Keep the desktop runtime separate from the pnpm workspace pinned by Postiz.
const tools = 'scripts/postiz-tools';
const toolsBin = path.join(repoRoot, tools, 'node_modules', '.bin');
const localPnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const serverEnv = {
  ...process.env,
  PATH: toolsBin + path.delimiter + process.env.PATH,
  NEXT_TELEMETRY_DISABLED: '1',
  CHECKPOINT_DISABLE: '1',
};
const pnpm = (...args) => ({
  cwd: 'server',
  cmd: localPnpm,
  args,
  env: serverEnv,
});
// A workstation shortcut may be reopening a checkout with an older generated client.
const generateClient = {
  ...pnpm(
    'exec',
    'prisma',
    'generate',
    '--schema',
    'libraries/nestjs-libraries/src/database/prisma/schema.prisma',
  ),
  env: { ...serverEnv, PRISMA_GENERATE_SKIP_AUTOINSTALL: 'true' },
};
const installServer = [
  { cwd: tools, cmd: npmCommand, args: ['ci', '--ignore-scripts', '--no-audit', '--no-fund'] },
  pnpm('install', '--frozen-lockfile', '--ignore-scripts'),
  pnpm('rebuild', 'bcrypt'),
  // Generate from the locked CLI, without dlx, db push, or project postinstall hooks.
  generateClient,
];
const buildServer = pnpm('run', 'build');
const checkFormat = pnpm(
  'exec',
  'prettier',
  '--check',
  '--config',
  '../.prettierrc.json',
  'scripts/check-boundaries.mjs',
  'scripts/matrix-*.mjs',
  'libraries/helpers/src/matrix',
  'libraries/nestjs-libraries/src/matrix',
  'libraries/nestjs-libraries/src/temporal/matrix.module.ts',
  'apps/{backend,orchestrator}/src/{main.ts,app.module.ts,matrix}',
  'apps/orchestrator/src/health.controller.ts',
  'apps/frontend/src/matrix',
  'apps/frontend/src/components/matrix/calendar.tsx',
  '../scripts/delegate.mjs',
  '../scripts/postiz.test.mjs',
  '../scripts/check-shared-contracts.mjs',
  '../scripts/shared-contracts.test.mjs',
  '../scripts/data-standards.test.mjs',
  '../scripts/quality/*.mjs',
  '../scripts/workspace.test.mjs',
  'scripts/ui-components.test.mjs',
  'apps/frontend/src/components/matrix/ui',
  ...(existsSync(path.join(repoRoot, 'server/scripts/recovery-console'))
    ? [
        'apps/frontend/src/components/matrix/recovery',
        'scripts/recovery-console/app',
        'scripts/recovery-console/*.mjs',
        'scripts/recovery-console/tsconfig.json',
      ]
    : []),
  '../scripts/ui',
);
const checkBoundaries = {
  cwd: 'server',
  cmd: process.execPath,
  args: ['scripts/check-boundaries.mjs'],
};
const npmRun = (task, cwd = 'desktop') => ({ cwd, cmd: npmCommand, args: ['run', task] });
const cargo = (...args) => ({
  cwd: 'desktop',
  cmd: process.execPath,
  args: ['scripts/cargo.mjs', ...args],
});
const rustPackages = ['-p', 'videohub-matrix-core', '-p', 'videohub-matrix-daemon'];
const checkContracts = {
  cwd: '.',
  cmd: process.execPath,
  args: ['scripts/check-shared-contracts.mjs'],
};
const checkData = [
  checkContracts,
  {
    cwd: '.',
    cmd: process.execPath,
    args: ['--test', 'scripts/shared-contracts.test.mjs', 'scripts/quality/identifiers.test.mjs'],
  },
  pnpm('exec', 'node', '--test', '../scripts/data-standards.test.mjs'),
];

const prepareCollection = [
  checkContracts,
  generateClient,
  pnpm('--filter', './apps/backend', 'run', 'build'),
  cargo('build', '--locked', '-p', 'videohub-matrix-daemon'),
];

const tasks = {
  'dev:admin': [
    {
      cwd: 'server/scripts/recovery-console',
      cmd: process.execPath,
      args: [
        '../../node_modules/next/dist/bin/next',
        'dev',
        '--webpack',
        '-H',
        '127.0.0.1',
        '-p',
        '5397',
      ],
      env: { ...serverEnv, MATRIX_CONSOLE_TEST: '0' },
    },
  ],
  'dev:recovery': [
    ...prepareCollection,
    { cwd: '.', cmd: process.execPath, args: ['scripts/quality/recovery-dev.mjs'] },
  ],
  'test:collection': [
    ...prepareCollection,
    { cwd: '.', cmd: process.execPath, args: ['scripts/quality/collection-a4.mjs'] },
  ],
  'test:recovery-matrix': [
    ...prepareCollection,
    { cwd: '.', cmd: process.execPath, args: ['scripts/quality/recovery-matrix.test.mjs'] },
    { cwd: '.', cmd: process.execPath, args: ['scripts/quality/station-preview.test.mjs'] },
    {
      cwd: '.',
      cmd: process.execPath,
      args: ['--test', 'scripts/quality/recovery-catalog.test.mjs'],
    },
  ],
  'install:all': [{ cwd: 'desktop', cmd: npmCommand, args: ['ci'] }, ...installServer],
  'install:server': installServer,
  'install:desktop': [{ cwd: 'desktop', cmd: npmCommand, args: ['ci'] }],
  'dev:server': [
    pnpm(
      '--filter',
      './apps/backend',
      '--filter',
      './apps/frontend',
      '--filter',
      './apps/orchestrator',
      '--parallel',
      'run',
      'dev',
    ),
  ],
  'build:server': [buildServer],
  'format:check': [checkFormat],
  'boundaries:check': [checkBoundaries],
  'check:data': checkData,
  'test:scenarios': [
    pnpm('--filter', './apps/backend', 'run', 'build'),
    pnpm('exec', 'node', 'scripts/matrix-access.postgres.mjs', '--scenarios'),
  ],
  'check:quality': [
    npmRun('check:workspace', '.'),
    npmRun('check:docs', '.'),
    ...checkData,
    npmRun('check:architecture', '.'),
    checkFormat,
  ],
  'check:architecture': [
    checkBoundaries,
    pnpm('exec', 'node', '--test', 'scripts/matrix-boundaries.test.mjs'),
    { cwd: 'desktop', cmd: process.execPath, args: ['--test', 'tests/architecture.test.mjs'] },
  ],
  'build:desktop:web': [npmRun('build:web')],
  'check:rust': [
    npmRun('format:rust:check'),
    cargo('clippy', '--locked', ...rustPackages, '--all-targets', '--', '-D', 'warnings'),
    cargo('test', '--locked', ...rustPackages),
    cargo('test', '--locked', '--release', ...rustPackages),
  ],
  'check:linux': [
    npmRun('check:workspace', '.'),
    npmRun('check:all', '.'),
    npmRun('check:rust', '.'),
    npmRun('test:ui', '.'),
  ],
  'check:windows': [
    checkContracts,
    npmRun('format:check'),
    npmRun('format:rust:check'),
    npmRun('build:web'),
    npmRun('check:rust'),
    npmRun('lint:rust'),
    npmRun('check:workstation'),
    npmRun('test'),
    npmRun('test:rust'),
    npmRun('check:docs'),
    cargo('test', '--locked', '--release', '-p', 'videohub-matrix-daemon', '--test', 'entry'),
  ],
  'test:server': [
    ...checkData,
    checkBoundaries,
    checkFormat,
    {
      cwd: '.',
      cmd: 'node',
      args: ['--test', 'scripts/ui/web.test.mjs', 'server/scripts/ui-components.test.mjs'],
      env: serverEnv,
    },
    buildServer,
    ...(existsSync(path.join(repoRoot, 'server/scripts/recovery-console'))
      ? [pnpm('exec', 'tsc', '--noEmit', '-p', 'scripts/recovery-console/tsconfig.json')]
      : []),
    {
      cwd: '.',
      cmd: 'node',
      args: ['--test', 'scripts/postiz.test.mjs', 'server/scripts/matrix-*.test.mjs'],
      env: serverEnv,
    },
  ],
  'test:desktop': [npmRun('test'), npmRun('check:docs'), npmRun('format:check')],
};

function runStep({ cwd, cmd, args, env = process.env }) {
  return new Promise((resolve, reject) => {
    // A partial npm install must not silently pick up a system pnpm or the desktop Node.
    if (cmd === localPnpm) {
      const bundledNode = process.platform === 'linux' && process.arch === 'x64';
      if (
        !existsSync(path.join(toolsBin, localPnpm)) ||
        (bundledNode && !existsSync(path.join(toolsBin, 'node')))
      ) {
        throw new Error('缺少 Postiz 工具，请在仓根运行 npm run install:server 并保留可选依赖。');
      }
    }
    // Windows batch files require cmd.exe. Only the fixed task arguments above reach it.
    const batch = process.platform === 'win32' && cmd.endsWith('.cmd');
    const command = batch ? process.env.ComSpec || 'cmd.exe' : cmd;
    const argv = batch ? ['/d', '/c', cmd, ...args] : args;
    const child = spawn(command, argv, {
      cwd: path.join(repoRoot, cwd),
      stdio: 'inherit',
      env,
    });
    const forward = (signal) => {
      if (child.exitCode === null && !child.killed) {
        child.kill(signal);
      }
    };
    process.on('SIGINT', forward);
    process.on('SIGTERM', forward);
    child.once('error', (err) => {
      process.off('SIGINT', forward);
      process.off('SIGTERM', forward);
      reject(err);
    });
    child.once('exit', (code, signal) => {
      process.off('SIGINT', forward);
      process.off('SIGTERM', forward);
      if (signal) {
        process.exitCode = 1;
        reject(new Error(`${cmd} ${args.join(' ')} (${cwd}) terminated by ${signal}`));
      } else if (code !== 0) {
        process.exitCode = code ?? 1;
        reject(new Error(`${cmd} ${args.join(' ')} (${cwd}) exited with code ${code}`));
      } else {
        resolve();
      }
    });
  });
}

const taskName = process.argv[2];
if (taskName === 'check:windows' && process.platform !== 'win32') {
  console.error('请在 Windows 原生工作树运行 npm.cmd run check:windows。');
  process.exit(1);
}
if (taskName === 'check:linux' && (process.platform !== 'linux' || process.arch !== 'x64')) {
  console.error('请在 Linux x64 工作树运行 npm run check:linux。');
  process.exit(1);
}
const steps = Object.hasOwn(tasks, taskName) && tasks[taskName];
if (!steps) {
  console.error(`未知顶层任务: ${taskName ?? '(未指定)'}。可选: ${Object.keys(tasks).join(', ')}`);
  process.exit(1);
}

try {
  for (const step of steps) {
    console.log(`\n==> [${step.cwd}] ${step.cmd} ${step.args.join(' ')}`);
    await runStep(step);
  }
} catch (error) {
  console.error(error.message);
  if (!process.exitCode) process.exitCode = 1;
}
