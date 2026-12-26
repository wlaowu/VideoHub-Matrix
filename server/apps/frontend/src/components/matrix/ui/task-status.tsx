'use client';

import { useT } from '@gitroom/react/translation/get.transation.service.client';
import clsx from 'clsx';

const states = {
  running: {
    key: 'task_running',
    label: 'Running',
    color: 'bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
    icon: <path d="M3 10v4m4-8v12M12 3v18m5-14v10m4-7v4" />,
  },
  queued: {
    key: 'task_queued',
    label: 'Queued',
    color: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
    icon: <path d="M5 3h14M5 21h14M6 3v3q0 3 6 6 6-3 6-6V3M6 21v-3q0-3 6-6 6 3 6 6v3M9 7h6" />,
  },
  paused: {
    key: 'status_paused',
    label: 'Paused',
    color: 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
    icon: (
      <>
        <circle cx="12" cy="12" r="9.5" />
        <path d="M9.5 8.5v7m5-7v7" />
      </>
    ),
  },
  completed: {
    key: 'task_completed',
    label: 'Completed',
    color: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
    icon: (
      <>
        <circle cx="12" cy="12" r="9.5" />
        <path d="m7.5 12 3 3 6-6" />
      </>
    ),
  },
};

export type TaskState = keyof typeof states;

/** The caller supplies the last confirmed phase, never inferred from progress. */
export function TaskStatus({ state, stale = false }: { state: TaskState; stale?: boolean }) {
  const t = useT();
  const item = states[state];
  const label = t(item.key, item.label);
  return (
    <span
      data-state={state}
      data-stale={stale}
      className={clsx(
        'matrix-task-status inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-md border border-transparent px-2 py-0.5 align-middle text-[13px] font-semibold leading-5',
        stale ? states.queued.color : item.color,
      )}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="shrink-0"
      >
        {item.icon}
      </svg>
      {stale ? t('task_status_snapshot', 'Last recorded · {{state}}', { state: label }) : label}
    </span>
  );
}
