import { AudioLines, CircleCheck, CirclePause, Hourglass } from 'lucide-react';
import './task-status.css';

export const taskStateLabels = {
  running: '执行中',
  queued: '排队中',
  paused: '已暂停',
  completed: '已完成',
} as const;
export type TaskState = keyof typeof taskStateLabels;

const statusIcons = {
  running: AudioLines,
  queued: Hourglass,
  paused: CirclePause,
  completed: CircleCheck,
};

type TaskStateProps = { state: TaskState; stale?: boolean };

export function TaskStatus({ state, stale = false }: TaskStateProps) {
  const Icon = statusIcons[state];
  return (
    <span className="task-status" data-state={state} data-stale={stale}>
      <Icon size={16} strokeWidth={2.35} aria-hidden="true" />
      {stale && <span className="sr-only">上次记录，</span>}
      {taskStateLabels[state]}
    </span>
  );
}

export function TaskProgress({
  state,
  stale = false,
  label,
  completed,
  total,
}: TaskStateProps & { label: string; completed: number; total: number }) {
  return (
    <div className="task-progress" data-state={state} data-stale={stale}>
      <progress aria-label={stale ? `上次记录，${label}` : label} value={completed} max={total} />
      <span translate="no">
        {completed} / {total}
      </span>
    </div>
  );
}
