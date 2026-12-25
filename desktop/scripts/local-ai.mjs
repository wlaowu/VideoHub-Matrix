import path from 'node:path';
import { root, run } from './environment.mjs';
import { prepareCodex } from './prepare-codex.mjs';

function wait(command, args) {
  return new Promise((resolve, reject) => {
    const child = run(command, args);
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error('本机 AI 构建未完成。')),
    );
  });
}
try {
  if (process.platform !== 'win32') throw new Error('本机 AI 仅支持 Windows。');
  if (process.argv.slice(2).includes('--codex-images')) await prepareCodex();
  await wait(process.execPath, [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    '--noEmit',
    '-p',
    'apps/local-ai/tsconfig.json',
  ]);
  await wait(process.execPath, [
    path.join(root, 'node_modules/vite/bin/vite.js'),
    'build',
    '--config',
    'apps/local-ai/vite.config.ts',
  ]);
  run(process.execPath, [
    'scripts/cargo.mjs',
    'run',
    '--locked',
    '-p',
    'VideoBuddy-YouTube',
    '--',
    '--local-ai',
    ...process.argv.slice(2),
  ]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
