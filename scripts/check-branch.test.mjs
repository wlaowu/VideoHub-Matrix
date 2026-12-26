import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-branch.mjs', import.meta.url));
const task = (n) => 'task/PM-20261226-00' + n + '-demo';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'matrix-branch-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(cwd, 'empty') };
  for (const name of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  ])
    delete env[name];
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
      { cwd, env, encoding: 'utf8' },
    );
  git('init', '-q', '-b', 'develop');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  git('branch', 'main');
  const remote = join(cwd, 'origin.git');
  git('clone', '-q', '--bare', '.', remote);
  git('remote', 'add', 'origin', remote);
  function check(status, message) {
    const result = spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8' });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, output);
    assert.match(output, message);
  }
  return { git, remote, check };
}

test('develop reports sync and local commits, rejects a remote advance', (t) => {
  const { git, remote, check } = fixture(t);
  check(0, /远端同步/);
  git('commit', '-q', '--allow-empty', '-m', 'local');
  check(0, /领先 1/);
  git('switch', '-q', '-c', task(1), 'HEAD');
  git('commit', '-q', '--allow-empty', '-m', 'remote');
  git('-C', remote, 'fetch', '-q', '..', task(1) + ':develop');
  git('switch', '-q', 'develop');
  check(1, /远端有新提交/);
  git('commit', '-q', '--allow-empty', '-m', 'diverged');
  check(1, /历史分叉/);
});

test('main, detached HEAD and unrelated branches cannot be daily targets', (t) => {
  const { git, check } = fixture(t);
  git('switch', '-q', 'main');
  check(1, /不允许/);
  git('switch', '-q', '--detach');
  check(1, /不允许/);
  git('switch', '-q', '-c', 'feature/demo');
  check(1, /不允许/);
});

test('counts local and remote task names once and reports excess without deleting', (t) => {
  const { git, remote, check } = fixture(t);
  git('switch', '-q', '-c', task(1));
  check(0, /尚未推送/);
  git('-C', remote, 'branch', task(1));
  git('-C', remote, 'branch', task(2));
  check(0, /2\/2/);
  git('branch', task(3));
  check(1, /3\/2/);
  assert.equal(git('branch', '--list', task(3)).trim(), task(3));
});

test('rejects mismatched upstream and unavailable origin', (t) => {
  const { git, check } = fixture(t);
  git('branch', '--set-upstream-to=main');
  check(1, /跟踪分支/);
  git('remote', 'remove', 'origin');
  check(1, /无法读取/);
});

test('rejects a separate push destination before contacting it', (t) => {
  const { git, check } = fixture(t);
  git('remote', 'set-url', '--push', 'origin', 'other.git');
  check(1, /地址不一致/);
});

test('does not suggest recreating an upstream removed from origin', (t) => {
  const { git, remote, check } = fixture(t);
  git('-C', remote, 'branch', task(1));
  git('fetch', '-q', 'origin');
  git('switch', '-q', '--track', 'origin/' + task(1));
  git('-C', remote, 'branch', '-d', task(1));
  check(1, /目标已不存在/);
});
