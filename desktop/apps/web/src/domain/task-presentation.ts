import type { BatchAction, Job, JobView, ServiceSettings } from '../../../../contracts/publisher';

export const processStageNames: Record<string, string> = {
  download: '下载视频',
  reference: '提取参考画面',
  text: '生成标题和简介',
  cover: '生成封面',
  creating: '创建上传会话',
  uploading: '上传视频',
  uploaded: '核对视频上传结果',
  thumbnail: '上传封面',
  processing: '等待发布平台处理',
  publishing: '核验发布设置',
  complete: '发布核验完成',
};

export function hasGeneratedAiCopy(job: Job, youtubeMode: boolean) {
  const title = job.title.trim();
  const description = job.description.trim();
  if (!youtubeMode && job.material_mode !== 'ai_regenerate') {
    return Boolean(title && description);
  }
  const sourceTitle = (job.resource?.title || job.source_title || job.name).trim();
  return Boolean(description || job.hashtags.length || (title && title !== sourceTitle));
}

export function taskStageLabel(job: Job, stage = job.stage): string {
  if (job.material_mode) {
    if (stage === 'download') return '下载原视频';
    if (stage === 'text')
      return job.material_mode === 'reuse_source' ? '整理视频简介' : '生成新标题与简介';
    if (stage === 'cover') return '生成新海报';
  }
  return processStageNames[stage] ?? '处理任务';
}

export function formatTaskDuration(seconds: number): string {
  const value = Math.floor(Math.max(0, seconds));
  if (value < 60) return `${value} 秒`;
  if (value < 3600) return `${Math.floor(value / 60)} 分 ${value % 60} 秒`;
  return `${Math.floor(value / 3600)} 小时 ${Math.floor((value % 3600) / 60)} 分`;
}

export const taskBuckets = {
  all: '全部',
  draft: '待准备',
  active: '进行中',
  publishable: '待发布',
  attention: '需处理',
  done: '已发布',
} as const;
export type TaskBucket = keyof typeof taskBuckets;
export type TaskStage = Exclude<TaskBucket, 'all'>;

export function classifyTaskBucket(job: JobView): TaskStage {
  if (job.state === 'done') return 'done';
  if (['queued', 'running', 'waiting'].includes(job.state)) return 'active';
  if (job.state === 'error' || job.state === 'paused') return 'attention';
  if (!job.demo && job.video_available === true && job.cover_available === true && job.title.trim())
    return 'publishable';
  return 'draft';
}

export function taskChannel(job: Job, channels: ServiceSettings['channels']) {
  const matches = channels.filter((channel) => channel.id === job.channel_id);
  return job.google_account_id
    ? matches.find((channel) => channel.account_id === job.google_account_id)
    : matches.length === 1
      ? matches[0]
      : undefined;
}

export function needsUploadRetry(job: JobView) {
  return (
    classifyTaskBucket(job) === 'attention' &&
    (job.upload_locked ||
      !!job.youtube_id ||
      job.action === 'upload' ||
      job.action === 'resource_publish')
  );
}

export function taskBatchOptions(jobs: JobView[], channels: ServiceSettings['channels']) {
  const options: Record<BatchAction, JobView[]> = { prepare: [], upload: [], resume: [] };
  for (const job of jobs) {
    if (job.demo) continue;
    const stage = classifyTaskBucket(job);
    if ((stage === 'draft' || stage === 'attention') && !job.upload_locked)
      options.prepare.push(job);
    if (stage === 'publishable' && taskChannel(job, channels)) options.upload.push(job);
    if (stage === 'attention' && job.action && !needsUploadRetry(job)) options.resume.push(job);
  }
  return options;
}

export function manualPublishNeedsRecovery(job: JobView) {
  return (
    !!job.upload_locked &&
    !job.youtube_id &&
    (job.stage === 'creating' || job.error_code === 'upload_recovery_required')
  );
}

export function canImportRemoteCover(job: JobView) {
  return (
    /^[A-Za-z0-9_-]{11}$/.test(job.youtube_id) &&
    !job.cover_uploaded &&
    job.stage !== 'complete' &&
    !job.archived &&
    !job.demo &&
    !['active', 'done'].includes(classifyTaskBucket(job))
  );
}

export function taskPrimaryAction(job: JobView, youtube = false) {
  const stage = classifyTaskBucket(job);
  if (stage === 'done') return { label: 'Studio', action: 'studio' } as const;
  if (stage === 'active') return { label: '暂停', action: 'pause' } as const;
  if (youtube) {
    if (manualPublishNeedsRecovery(job)) return { label: '核对上传', action: 'recovery' } as const;
    return {
      label: stage === 'attention' ? '继续处理' : stage === 'publishable' ? '发布' : '一键处理',
      action: 'manual_publish',
    } as const;
  }
  if (stage === 'publishable') return { label: '发布', action: 'upload' } as const;
  if (stage === 'attention')
    return {
      label: needsUploadRetry(job) ? '核对后继续发布' : '重试',
      action: needsUploadRetry(job) ? 'upload' : (job.action ?? 'prepare'),
    } as const;
  return { label: '准备素材', action: 'prepare' } as const;
}

export const taskVisibility = { private: '私享', public: '公开', unlisted: '不公开' };

export function taskSource(job: Job) {
  if (job.resource) return 'resource';
  return job.source_url ? 'link' : 'local';
}

export const taskSourceLabels = { resource: '资源库', link: '视频链接', local: '本地视频' };

export function taskPublicationConfig(job: Job, batchOwned: boolean) {
  const theater =
    job.resource || batchOwned || job.theater === 'en'
      ? (job.theater ?? job.resource?.theater ?? 'zh')
      : null;
  return {
    theater,
    visibility: job.actual_visibility ?? job.visibility,
    source: batchOwned ? '自动批次' : job.resource ? '手动' : taskSourceLabels[taskSource(job)],
  };
}

function taskTimestamp(seconds: number | null | undefined): number {
  return seconds && seconds > 0 && seconds <= 8.64e12 ? seconds : 0;
}

export function taskTimes(job: JobView) {
  const created = taskTimestamp(job.created);
  let latest = Math.max(
    created,
    taskTimestamp(job.run_started_at),
    taskTimestamp(job.stage_started_at),
  );
  let published = 0;
  for (const event of job.history) {
    const at = taskTimestamp(event.at);
    if (event.state !== 'draft' || event.stage) latest = Math.max(latest, at);
    if (event.state === 'done' || event.stage === 'complete') published = Math.max(published, at);
  }
  if (job.state === 'done') {
    for (const step of job.process?.steps ?? []) {
      if (step.stage === 'complete' && step.state === 'complete') {
        published = Math.max(published, taskTimestamp(step.ended_at));
      }
    }
  }
  return {
    created,
    activity: Math.max(latest, published),
    published: job.state === 'done' && published >= created ? published : 0,
    updated: job.state !== 'done' && latest > created ? latest : 0,
  };
}
