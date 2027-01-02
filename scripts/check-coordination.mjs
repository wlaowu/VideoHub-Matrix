import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const coordinationDir = path.join(root, 'docs/07-开发任务/协调');
const manifestsFile = path.join(coordinationDir, 'task-manifests.json');
const queueFile = path.join(coordinationDir, 'merge-queue.json');
const shaPattern = /^[0-9a-f]{40}$/;
const pmPattern = /^PM-[0-9]{8}-[0-9]{3}$/;
const branchPattern = /^task\/PM-[0-9]{8}-[0-9]{3}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const activeStatuses = new Set(['ready', 'active', 'blocked', 'testing', 'acceptance', 'remediation']);

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const normalize = (value) => value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
const pathOverlaps = (left, right) => {
  const a = normalize(left);
  const b = normalize(right);
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
};

function validateManifests(data) {
  const errors = [];
  if (data?.version !== 1 || !Array.isArray(data.tasks)) errors.push('task-manifests.json 必须包含 version=1 和 tasks 数组');
  const seenPm = new Set();
  const seenBranch = new Set();
  const active = [];
  for (const task of data.tasks ?? []) {
    const label = task.pm ?? '<missing-pm>';
    if (!pmPattern.test(task.pm ?? '')) errors.push(`${label}: PM 编号无效`);
    if (seenPm.has(task.pm)) errors.push(`${label}: PM 重复登记`);
    seenPm.add(task.pm);
    if (task.kind === 'acceptance' && task.branch === null) {
      // Acceptance control uses a detached Worktree pinned to candidateSha.
    } else {
      if (!branchPattern.test(task.branch ?? '')) errors.push(`${label}: 分支必须是 PM 级 task 分支`);
      if (task.branch && !task.branch.includes(task.pm)) errors.push(`${label}: 分支没有包含自身 PM 编号`);
      if (seenBranch.has(task.branch)) errors.push(`${label}: 分支重复登记`);
      seenBranch.add(task.branch);
    }
    if (!shaPattern.test(task.baseSha ?? '')) errors.push(`${label}: baseSha 无效`);
    if (task.candidateSha !== null && task.candidateSha !== undefined && !shaPattern.test(task.candidateSha)) errors.push(`${label}: candidateSha 无效`);
    if (task.parentCandidateSha !== null && task.parentCandidateSha !== undefined && !shaPattern.test(task.parentCandidateSha)) errors.push(`${label}: parentCandidateSha 无效`);
    if (!Array.isArray(task.allowedPaths) || task.allowedPaths.length === 0) errors.push(`${label}: allowedPaths 不能为空`);
    if (!Array.isArray(task.exclusivePaths) || task.exclusivePaths.length === 0) errors.push(`${label}: exclusivePaths 不能为空`);
    if (activeStatuses.has(task.status)) active.push(task);
    if (['testing', 'acceptance', 'tested', 'accepted', 'queued', 'merged'].includes(task.status) && !task.candidateSha) errors.push(`${label}: ${task.status} 状态必须锁定 candidateSha`);
    if (task.kind === 'acceptance' && !task.candidateSha) errors.push(`${label}: acceptance 必须锁定 candidateSha`);
    if (task.kind === 'remediation' && !task.parentCandidateSha) errors.push(`${label}: remediation 必须填写 parentCandidateSha`);
  }
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      for (const left of active[i].exclusivePaths ?? []) {
        for (const right of active[j].exclusivePaths ?? []) {
          if (pathOverlaps(left, right)) errors.push(`路径冲突: ${active[i].pm} ${left} ↔ ${active[j].pm} ${right}`);
        }
      }
    }
  }
  return errors;
}

function validateQueue(queue, manifests) {
  const errors = [];
  if (queue?.version !== 1 || !Array.isArray(queue.entries)) errors.push('merge-queue.json 必须包含 version=1 和 entries 数组');
  const manifestByPm = new Map((manifests.tasks ?? []).map((task) => [task.pm, task]));
  const seenOrder = new Set();
  const seenPm = new Set();
  for (const entry of queue.entries ?? []) {
    if (seenOrder.has(entry.order)) errors.push(`合流顺序重复: ${entry.order}`);
    seenOrder.add(entry.order);
    if (seenPm.has(entry.pm)) errors.push(`合流 PM 重复: ${entry.pm}`);
    seenPm.add(entry.pm);
    if (!pmPattern.test(entry.pm ?? '')) errors.push(`合流 PM 无效: ${entry.pm}`);
    if (!branchPattern.test(entry.branch ?? '') || !entry.branch.includes(entry.pm)) errors.push(`合流分支无效: ${entry.pm}`);
    if (!shaPattern.test(entry.submittedSha ?? '')) errors.push(`合流 SHA 无效: ${entry.pm}`);
    const task = manifestByPm.get(entry.pm);
    if (!task) errors.push(`合流 PM 未在任务清单登记: ${entry.pm}`);
    else if (task.branch !== entry.branch) errors.push(`合流分支与任务清单不一致: ${entry.pm}`);
    for (const dependency of entry.dependsOn ?? []) {
      const dependencyEntry = (queue.entries ?? []).find((candidate) => candidate.pm === dependency);
      if (!dependencyEntry) errors.push(`合流依赖不存在: ${entry.pm} -> ${dependency}`);
      else if (dependencyEntry.order >= entry.order) errors.push(`合流依赖顺序错误: ${entry.pm} -> ${dependency}`);
    }
  }
  return errors;
}

function validateGit(manifests) {
  const errors = [];
  for (const task of manifests.tasks ?? []) {
    let head;
    if (task.kind === 'acceptance' && task.branch === null) {
      try {
        git('cat-file', '-e', `${task.candidateSha}^{commit}`);
      } catch {
        errors.push(`${task.pm}: candidateSha 不存在`);
      }
      continue;
    }
    try {
      head = git('rev-parse', task.branch);
    } catch {
      if (activeStatuses.has(task.status)) errors.push(`${task.pm}: 活动分支不存在 ${task.branch}`);
      continue;
    }
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', task.baseSha, head], { cwd: root, stdio: 'ignore' });
    } catch {
      errors.push(`${task.pm}: baseSha 不是任务分支 HEAD 的祖先`);
    }
    const changed = git('diff', '--name-only', `${task.baseSha}..${task.branch}`).split('\n').filter(Boolean);
    for (const file of changed) {
      if (!(task.allowedPaths ?? []).some((allowed) => pathOverlaps(file, allowed))) {
        errors.push(`${task.pm}: 实际改动超出 allowedPaths: ${file}`);
      }
    }
    if (task.worktree && fs.existsSync(task.worktree)) {
      const status = execFileSync('git', ['-C', task.worktree, 'status', '--porcelain=v1', '-z'], { cwd: root, encoding: 'utf8' });
      for (const line of status.split('\0').filter(Boolean)) {
        const file = line.slice(3).split(' -> ').at(-1);
        if (!(task.allowedPaths ?? []).some((allowed) => pathOverlaps(file, allowed))) {
          errors.push(`${task.pm}: Worktree 未提交改动超出 allowedPaths: ${file}`);
        }
      }
    } else if (activeStatuses.has(task.status)) {
      errors.push(`${task.pm}: 活动任务 Worktree 不存在: ${task.worktree}`);
    }
    if (task.candidateSha && !shaPattern.test(task.candidateSha)) errors.push(`${task.pm}: candidateSha 无效`);
  }
  return errors;
}

function validateQueueGit(queue) {
  const errors = [];
  const develop = git('rev-parse', 'develop');
  for (const entry of queue.entries ?? []) {
    try {
      git('cat-file', '-e', `${entry.submittedSha}^{commit}`);
    } catch {
      errors.push(`合流提交不存在: ${entry.pm} ${entry.submittedSha}`);
      continue;
    }
    if (entry.status === 'merged') {
      try {
        execFileSync('git', ['merge-base', '--is-ancestor', entry.submittedSha, develop], { cwd: root, stdio: 'ignore' });
      } catch {
        errors.push(`合流队列标记 merged 但提交未进入 develop: ${entry.pm}`);
      }
    }
  }
  return errors;
}

export { pathOverlaps, validateManifests, validateQueue, validateGit, validateQueueGit };

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const manifests = readJson(manifestsFile);
  const queue = readJson(queueFile);
  const errors = [...validateManifests(manifests), ...validateQueue(queue, manifests)];
  if (process.argv.includes('--git')) errors.push(...validateGit(manifests), ...validateQueueGit(queue));
  if (errors.length) {
    console.error(errors.map((error) => `✗ ${error}`).join('\n'));
    process.exitCode = 1;
  } else {
    console.log(`协调检查通过：${manifests.tasks.length} 个任务登记，${queue.entries.length} 个合流队列项`);
  }
}
