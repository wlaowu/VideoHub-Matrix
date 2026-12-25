import type {
  AutomationBatch,
  AutomationSnapshot,
} from '../../../../contracts/resource-automation';
import type { JobView } from '../../../../contracts/publisher';
type AutomationMember = AutomationBatch['members'][number];
type AutomationMemberState = AutomationMember['state'] | 'queued' | 'paused';

export function automationIssueLabel(job?: JobView) {
  if (job?.state !== 'error') return '需要核对';
  switch (job.error_code) {
    case 'youtube_video_pending':
      return job.youtube_id ? '已上传待核验' : '需要核对';
    case 'ai_result_unknown':
    case 'ai_request_pending':
      return 'AI 结果待核对';
    case 'ai_local_rule_rejected':
      return job.message.includes('封面短句') ? '封面短句不合规' : '素材未通过校验';
    default:
      return '需要核对';
  }
}

export function batchContainsJob(batch: AutomationBatch | null | undefined, jobId: string) {
  return (
    !!batch &&
    (batch.members.some((member) => member.job_id === jobId) ||
      !!batch.pipeline?.attempts.some((attempt) => attempt.job === jobId))
  );
}

export function ownsAutomationJob(batch: AutomationBatch | null | undefined, job: JobView) {
  return (
    job.batch_owned === true ||
    job.automation_member !== undefined ||
    batchContainsJob(batch, job.id)
  );
}

export function stableBatch(batch: AutomationBatch, executionBusy: boolean) {
  return (
    ['paused', 'attention', 'ended'].includes(batch.state) && !executionBusy && !batch.manual_retry
  );
}

export function automationMemberState(
  member: AutomationMember,
  job?: JobView,
): AutomationMemberState {
  if (job?.state === 'done' || member.state === 'done') return 'done';
  if (job?.state === 'error') return 'attention';
  if (job?.state === 'running' || job?.state === 'waiting') return 'running';
  if (job?.state === 'queued') return 'queued';
  if (job?.state === 'paused') return 'paused';
  return member.state;
}

// 批次成员保存执行归属；暂停期间任务快照仍会继续更新，所有展示使用同一份合并结果。
export function automationBatchProgress(
  batch: AutomationBatch,
  jobs: JobView[],
  executionBusy: boolean,
  verifySource = false,
) {
  const jobsById = new Map(jobs.map((job) => [job.id, job]));
  const members = batch.members.map((member, index) => {
    const job = member.job_id ? jobsById.get(member.job_id) : undefined;
    const actualExecution = !!job && ['queued', 'running', 'waiting', 'done'].includes(job.state);
    const retryPending =
      member.state === 'pending' &&
      !actualExecution &&
      !!batch.manual_retry?.members.includes(member.id);
    const retryQueued =
      member.state === 'pending' &&
      !actualExecution &&
      (retryPending || (!!member.job_id && !!batch.pipeline?.retry_not_before[member.job_id]));
    const skipped = batch.pipeline?.version === 3 && member.state === 'released';
    const state = skipped
      ? 'released'
      : retryQueued
        ? 'pending'
        : automationMemberState(member, job);
    const message =
      !skipped &&
      !retryQueued &&
      job &&
      (state === 'done'
        ? job.state === 'done'
        : ['error', 'paused', 'running', 'waiting', 'queued'].includes(job.state))
        ? job.message
        : member.message;
    return { member, job, state, message, retryPending, position: index + 1 };
  });
  const counts = {
    total: members.length,
    done: 0,
    attention: 0,
    pending: 0,
    processing: 0,
    released: 0,
  };
  for (const { state } of members) {
    if (state === 'running' || state === 'queued') counts.processing++;
    else if (state === 'attention' || state === 'deferred' || state === 'paused')
      counts.attention++;
    else counts[state]++;
  }
  const active =
    members.find(({ state }) => state === 'running') ??
    members.find(({ state }) => state === 'queued') ??
    members.find(
      ({ member, state }) =>
        batch.state === 'paused' &&
        executionBusy &&
        member.state === 'running' &&
        state === 'paused',
    );
  const channelMembers = active
    ? members.filter(
        ({ member }) =>
          member.target.channel_id === active.member.target.channel_id &&
          member.target.account_id === active.member.target.account_id,
      )
    : [];
  const current = active
    ? {
        ...active,
        channelPosition:
          channelMembers.findIndex(({ member }) => member.id === active.member.id) + 1,
        channelTotal: channelMembers.length,
      }
    : undefined;
  const pausing = batch.state === 'paused' && executionBusy && !!current;
  let message = batch.message;
  if (batch.state === 'paused' && message === '选中任务的重试已处理，其余任务保持暂停。') {
    message += '点击“继续原批次”接续所有剩余任务。';
  }
  if (batch.state === 'paused' && message === '正在安全暂停，任务与文件会保留。' && !pausing) {
    message = executionBusy
      ? '本批已暂停，等待当前任务停止后可继续原批次。'
      : '已暂停，任务与文件已保留。点击“继续原批次”恢复处理。';
  }
  // Persisted batches can still name the generic resume button.
  if (verifySource) message = message.replace('点击“继续原批次”', '点击“验证来源访问”');
  return { members, counts, current, pausing, message };
}

export function canRetryAutomationMember(
  batch: AutomationBatch,
  member: AutomationMember,
  job?: JobView,
) {
  if (batch.state === 'completed' || ['done', 'released'].includes(member.state)) return false;
  if (job && (job.archived || ['done', 'queued', 'running', 'waiting'].includes(job.state)))
    return false;
  if (member.upload_recovery && job && ['paused', 'attention', 'ended'].includes(batch.state))
    return true;
  if (batch.state === 'ended') {
    if (!job || job.id !== member.job_id) return false;
    // The user already reapproved this upload in its original batch before interruption.
    return (
      job.state === 'error' ||
      (job.action === 'upload' && job.reviewed && job.automation_member === member.id)
    );
  }
  return (
    ['attention', 'deferred'].includes(member.state) &&
    (!!member.job_id ||
      batch.publication_version !== 1 ||
      (member.publication_confirmed && member.publication?.state === 'ready'))
  );
}

export function recoveryWaitText(wait: NonNullable<AutomationSnapshot['recovery_wait']>) {
  const stage = {
    platform: '平台连接',
    channel: '频道连接',
    service: '服务连接',
    upload: '上传连接',
  }[wait.stage];
  const next = wait.seconds_left > 0 ? `约 ${wait.seconds_left} 秒后` : '即将';
  return `${stage}中断 · ${wait.affected} 项等待中 · ${next}${wait.stage === 'upload' ? '核对原上传断点' : '自动重试'}，可暂停任务`;
}
