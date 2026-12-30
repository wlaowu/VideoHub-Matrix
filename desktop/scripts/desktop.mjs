import path from 'node:path';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { root, prepareCargo, run } from './environment.mjs';
import { prepareDevelopment } from './development.mjs';

// Tauri dev -- <Cargo options> -- <application options>.
export function tauriArgs(argv) {
  if (argv[0] !== 'dev' && argv[0] !== 'build') return argv;
  const split = argv.indexOf('--');
  const args = split < 0 ? [...argv] : argv.slice(0, split);
  const runner = split < 0 ? [] : argv.slice(split + 1);
  if (args[0] === 'dev' && !args.includes('--no-watch')) args.push('--no-watch');
  const app = runner.indexOf('--');
  const cargo = app < 0 ? runner : runner.slice(0, app);
  if (!cargo.includes('--locked')) runner.unshift('--locked');
  return [...args, '--', ...runner];
}

export function deviceBuild(args, configured) {
  if (args[0] !== 'build' && (args[0] !== 'dev' || !configured || args.includes('workstation-lab')))
    return null;
  const build = ['scripts/cargo.mjs', 'build', '--locked', '-p', 'videohub-matrix-daemon'];
  if (args[0] === 'build' && !args.includes('--debug')) build.push('--release');
  return build;
}

if (import.meta.main) {
  try {
    if (process.platform !== 'win32') throw new Error('此工程仅支持 Windows。');
    const args = tauriArgs(process.argv.slice(2));
    if (args[0] !== 'dev' || (await prepareDevelopment(args))) {
      const env = prepareCargo();
      const worker = deviceBuild(
        args,
        Boolean(process.env.VIDEOHUB_PAIRING_WORKSPACE) ||
          existsSync(path.join(env.CARGO_TARGET_DIR, 'debug', 'matrix-install.json')),
      );
      if (worker) execFileSync(process.execPath, worker, { cwd: root, stdio: 'inherit', env });
      const cli = path.join(root, 'node_modules/@tauri-apps/cli/tauri.js');
      run(process.execPath, [cli, ...args], { cwd: path.join(root, 'crates/desktop-shell'), env });
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
