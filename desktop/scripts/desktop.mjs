import path from 'node:path';
import { root, prepareCargo, checkPort, run } from './environment.mjs';
import { prepareTools } from './prepare-tools.mjs';

try {
  if (process.platform !== 'win32') throw new Error('此工程仅支持 Windows。');
  const args = process.argv.slice(2);
  if (args[0] === 'dev' && !args.includes('--no-watch')) args.push('--no-watch');
  if (args[0] === 'dev') await checkPort(5197);
  await prepareTools();
  const env = prepareCargo();
  const cli = path.join(root, 'node_modules/@tauri-apps/cli/tauri.js');
  run(process.execPath, [cli, ...args], { cwd: path.join(root, 'crates/desktop-shell'), env });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
