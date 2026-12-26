import { execFileSync } from 'node:child_process';

const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const task = /^task\/PM-\d{8}-\d{3}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const permanent = ['main', 'develop'];

function checkBranch() {
  const current = git('branch', '--show-current');
  if (current !== 'develop' && !task.test(current)) {
    throw new Error('当前分支不允许日常自动提交或推送');
  }
  const origin = git('remote', 'get-url', '--all', 'origin');
  if (
    !origin ||
    origin.includes('\n') ||
    git('remote', 'get-url', '--push', '--all', 'origin') !== origin
  ) {
    throw new Error('origin 读取与推送地址不一致或存在多个目标');
  }
  const local = git('for-each-ref', '--format=%(refname:strip=2)', 'refs/heads').split('\n');
  const remote = new Map();
  for (const line of git('ls-remote', '--heads', 'origin').split('\n')) {
    const [sha, ref] = line.split('\t');
    if (ref?.startsWith('refs/heads/')) remote.set(ref.slice(11), sha);
  }
  if (!permanent.every((name) => remote.has(name))) {
    throw new Error('远端缺少 main 或 develop，请复核仓库');
  }
  const extra = [...new Set([...local, ...remote.keys()])].filter((b) => !permanent.includes(b));
  console.log(`当前分支 ${current}，临时分支 ${extra.length}/2`);
  for (const name of extra) console.log('  ' + name);
  if (extra.length > 2 || extra.some((b) => !task.test(b))) {
    throw new Error('临时分支数量或命名不符合约定，请核对任务归属');
  }
  const head = git('rev-parse', 'HEAD');
  const upstream = git('for-each-ref', '--format=%(upstream)', 'refs/heads/' + current);
  if (upstream && upstream !== 'refs/remotes/origin/' + current) {
    throw new Error('跟踪分支与 origin 同名分支不一致');
  }
  const tip = remote.get(current);
  if (!tip) {
    if (upstream) throw new Error('远端跟踪目标已不存在，请核实后再处理');
    console.log('临时分支尚未推送，首次推送前核对任务和起点');
  } else if (tip === head) {
    console.log('当前提交已与远端同步');
  } else {
    try {
      git('merge-base', '--is-ancestor', tip, head);
    } catch {
      throw new Error('远端有新提交、历史分叉或本地历史不足，需先同步核对');
    }
    console.log(`本地领先 ${git('rev-list', '--count', tip + '..HEAD')} 个提交，推送前逐项核对`);
  }
}

try {
  checkBranch();
} catch (error) {
  console.error(
    'status' in error || error.code
      ? '无法读取本地或 origin 分支，请检查 Git、网络与登录状态'
      : error.message,
  );
  process.exitCode = 1;
}
