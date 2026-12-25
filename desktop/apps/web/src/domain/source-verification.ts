import type { JobView, PublisherSnapshot } from '../../../../contracts/publisher';
import { ownsAutomationJob } from './automation-member';

export function needsSourceVerification(job: JobView) {
  return (
    job.state === 'error' &&
    !job.archived &&
    !job.demo &&
    !job.upload_locked &&
    !job.youtube_id &&
    ['source_metadata_bot_challenge', 'download_bot_challenge', 'source_recheck_failed'].includes(
      job.error_code,
    )
  );
}

export function sourceChecks(snapshot: PublisherSnapshot) {
  const batch = snapshot.automation?.batch;
  const jobs = snapshot.jobs.filter(needsSourceVerification);
  const access = snapshot.automation?.source_access;
  const automatic =
    batch?.state === 'paused' && !batch.manual_retry && batch.pipeline
      ? batch.members.find(
          (member) =>
            (!access?.pinned || access.pinned === member.job_id) &&
            member.state === 'attention' &&
            jobs.some((job) => job.id === member.job_id),
        )?.job_id
      : null;
  return jobs.flatMap((job) => {
    const original = job.id === automatic ? batch : null;
    const skip = snapshot.automation?.source_skip;
    const skipMode =
      original &&
      skip?.job === job.id &&
      (!access || (access.streak === 3 && access.pinned === job.id))
        ? skip.mode
        : undefined;
    if (
      !original &&
      (ownsAutomationJob(batch, job) ||
        !['resource_publish', 'prepare', 'download'].includes(job.action ?? ''))
    )
      return [];
    // A revision invalidates a confirmation but does not signal a new failure.
    const occurrence = JSON.stringify([
      snapshot.account.session_scope,
      job.id,
      job.run_started_at,
      job.error_code,
      original?.id,
    ]);
    return [
      {
        job,
        batch: original,
        access: original && access?.pinned === job.id ? access : undefined,
        skipMode,
        occurrence,
        key: JSON.stringify([occurrence, original?.revision, job.action, skipMode]),
      },
    ];
  });
}
export type SourceCheck = ReturnType<typeof sourceChecks>[number];

export function sourceAccessSummary(job: JobView) {
  const stage =
    job.error_code === 'download_bot_challenge'
      ? '下载视频'
      : job.error_code === 'source_metadata_bot_challenge'
        ? '读取资料'
        : '复核原片';
  const route = job.message.includes('已指定应用代理')
    ? '应用代理'
    : job.message.includes('检测到系统代理')
      ? '系统代理配置'
      : job.message.includes('检测到环境代理')
        ? '环境代理配置'
        : job.message.includes('沿用系统网络')
          ? '系统网络'
          : '';
  const at = job.source_metadata?.fetched_at;
  const date = at ? new Date(at * 1000) : null;
  const saved =
    date && Number.isFinite(date.getTime())
      ? date.toLocaleString('zh-CN', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      : '';
  return [stage, route, saved && `资料快照 ${saved}`].filter(Boolean).join(' · ');
}
