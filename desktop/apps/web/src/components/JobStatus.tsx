import { CircleCheck, CircleAlert, Clock3, LoaderCircle, Pause, FileVideo } from 'lucide-react';
import type { Job } from '../../../../contracts/publisher';

export const jobStateLabels = {
  draft: '待准备',
  queued: '排队中',
  running: '处理中',
  waiting: '平台处理中',
  ready: '待检查',
  paused: '已暂停',
  error: '需处理',
  done: '已发布',
};

export function JobStatus({ state, label }: { state: Job['state']; label?: string }) {
  const Icon = {
    draft: FileVideo,
    queued: Clock3,
    running: LoaderCircle,
    waiting: Clock3,
    ready: CircleCheck,
    paused: Pause,
    error: CircleAlert,
    done: CircleCheck,
  }[state];
  return (
    <span className={`task-state state-${state}`}>
      <Icon size={13} aria-hidden="true" />
      {label ?? jobStateLabels[state]}
    </span>
  );
}
