import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const tasks = {
  'install:all': [
    { cwd: 'desktop', cmd: npmCommand, args: ['ci'] },
    { cwd: 'server', cmd: npmCommand, args: ['ci'] },
  ],
  'install:server': [{ cwd: 'server', cmd: npmCommand, args: ['ci'] }],
  'install:desktop': [{ cwd: 'desktop', cmd: npmCommand, args: ['ci'] }],
  'build:server': [{ cwd: 'server', cmd: npmCommand, args: ['run', 'build'] }],
  'build:desktop:web': [
    { cwd: 'desktop', cmd: npmCommand, args: ['run', 'build:web'] },
    { cwd: 'desktop', cmd: npmCommand, args: ['run', 'build:ai'] },
  ],
  'test:server': [
    { cwd: '.', cmd: process.execPath, args: ['scripts/check-shared-contracts.mjs'] },
    { cwd: 'server', cmd: npmCommand, args: ['run', 'boundaries:check'] },
    { cwd: 'server', cmd: npmCommand, args: ['test'] },
  ],
  'test:desktop': [
    { cwd: 'desktop', cmd: npmCommand, args: ['test'] },
    { cwd: 'desktop', cmd: npmCommand, args: ['run', 'check:docs'] },
    { cwd: 'desktop', cmd: npmCommand, args: ['run', 'format:check'] },
  ],
};

function runStep({ cwd, cmd, args }) {
  return new Promise((resolve, reject) => {
    const targetCwd = path.join(repoRoot, cwd);
    const child = spawn(cmd, args, {
      cwd: targetCwd,
      stdio: 'inherit',
      env: process.env,
      shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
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
const steps = tasks[taskName];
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
