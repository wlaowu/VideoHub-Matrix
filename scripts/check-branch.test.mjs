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
  function check(status, message, args = [], directory = cwd) {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: directory,
      env,
      encoding: 'utf8',
    });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, output);
    assert.match(output, message);
  }
  return { git, remote, check, cwd };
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
  check(0, /2\/5/);
  git('branch', task(3));
  check(0, /3\/5/);
  git('-C', remote, 'branch', task(4));
  check(0, /4\/5/);
  git('branch', task(5));
  check(0, /5\/5/);
  assert.equal(git('branch', '--list', task(3)).trim(), task(3));
  assert.equal(git('branch', '--list', task(5)).trim(), task(5));
  assert.equal(git('-C', remote, 'branch', '--list', task(4)).trim(), task(4));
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

test('control owns the primary develop checkout and task roles require their assigned worktree', (t) => {
  const { git, check, cwd } = fixture(t);
  const base = git('rev-parse', 'HEAD').trim();
  const work = join(cwd, 'task workspace');
  const args = ['--task', task(1), base];
  check(0, /远端同步/, ['--control']);
  check(1, /任务分支/, args);
  git('worktree', 'add', '-q', '-b', task(1), work, base);
  check(0, /尚未推送/, args, work);
  check(1, /总控/, ['--control'], work);
  check(1, /任务分支/, ['--task', task(2), base], work);
  git('commit', '-q', '--allow-empty', '-m', 'new control commit');
  check(1, /基线/, ['--task', task(1), git('rev-parse', 'HEAD').trim()], work);
  git('-C', work, 'commit', '-q', '--allow-empty', '-m', 'task commit');
  check(0, /尚未推送/, args, work);
  check(1, /基线/, ['--task', task(1), git('-C', work, 'rev-parse', 'HEAD').trim()], work);
});

test('role checks reject a task in primary checkout and develop in a linked checkout', (t) => {
  const { git, check, cwd } = fixture(t);
  const base = git('rev-parse', 'HEAD').trim();
  git('switch', '-q', '-c', task(1));
  check(1, /独立工作树/, ['--task', task(1), base]);
  const linked = join(cwd, 'linked');
  git('worktree', 'add', '-q', linked, 'develop');
  check(1, /总控/, ['--control'], linked);
});

test('malformed role arguments never fall back to a general inspection', (t) => {
  const { check } = fixture(t);
  for (const args of [
    ['--task'],
    ['--task', task(1), 'HEAD'],
    ['--control', 'extra'],
    ['--typo'],
  ]) {
    check(1, /参数/, args);
  }
});

test('control checks capacity, name conflicts and synchronization before creating a worktree', (t) => {
  const { git, remote, check } = fixture(t);
  const prepare = ['--prepare', task(1)];
  check(0, /远端同步/, prepare);
  assert.equal(git('branch', '--list', task(1)), '');
  git('-C', remote, 'branch', task(2));
  check(1, /已占用/, ['--prepare', task(2)]);
  git('branch', task(3));
  git('-C', remote, 'branch', task(4));
  check(0, /3\/5/, prepare);
  assert.equal(git('branch', '--list', task(1)), '');
  git('branch', task(5));
  check(0, /4\/5/, ['--control']);
  git('branch', task(6));
  check(0, /5\/5/, ['--control']);
  check(1, /已满/, prepare);
  check(1, /参数/, ['--prepare', 'main']);
  assert.equal(git('branch', '--list', task(1)), '');
});

test('a free slot does not allow preparing a task from unpublished develop', (t) => {
  const { git, check } = fixture(t);
  git('commit', '-q', '--allow-empty', '-m', 'unpublished');
  check(1, /先同步/, ['--prepare', task(1)]);
  assert.equal(git('branch', '--list', task(1)), '');
});
