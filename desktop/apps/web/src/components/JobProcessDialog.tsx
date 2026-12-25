import { CircleAlert, ListChecks } from 'lucide-react';
import type { Job, ProcessDetails } from '../../../../contracts/publisher';
import { ConfirmationDialog } from './ConfirmationDialog';
import { JobProcessDetails, JobTransferMetrics } from './JobProcessDetails';
import { JobStatus } from './JobStatus';

export function JobProcessDialog({
  job,
  process,
  stageLabel,
  percent,
  elapsed,
  active,
  close,
}: {
  job: Job;
  process: ProcessDetails;
  stageLabel: string;
  percent: number | null;
  elapsed: string;
  active: boolean;
  close: () => void;
}) {
  return (
    <ConfirmationDialog
      title="任务处理过程"
      className="job-process-dialog"
      icon={<ListChecks size={20} aria-hidden="true" />}
      busy={false}
      cancel={close}
      cancelLabel="关闭"
    >
      <div className="process-dialog-identity">
        <div>
          <span className="hint">当前任务</span>
          <h3>{job.title || job.name}</h3>
        </div>
        <JobStatus state={job.state} />
      </div>
      <div className="process-dialog-current" aria-label="当前执行状态">
        <div className="process-dialog-stage">
          <strong>
            {stageLabel}
            {percent !== null ? ` · ${active ? '' : '最后进度 '}${percent}%` : ''}
          </strong>
          <span className="hint">{elapsed}</span>
        </div>
        {(active || percent !== null) && (
          <div
            className={`activity-bar${percent === null && active ? ' unknown' : ''}`}
            role="progressbar"
            aria-label={stageLabel}
            aria-valuenow={percent ?? undefined}
            aria-valuemin={percent === null ? undefined : 0}
            aria-valuemax={percent === null ? undefined : 100}
            aria-valuetext={percent === null ? '等待实际结果' : undefined}
          >
            {percent !== null && <span style={{ width: `${percent}%` }} />}
          </div>
        )}
        {job.message && (
          <p
            className={job.state === 'error' ? 'process-dialog-error' : 'process-dialog-message'}
            role={job.state === 'error' ? 'alert' : undefined}
            aria-label={job.state === 'error' ? '任务失败原因' : undefined}
          >
            {job.state === 'error' && <CircleAlert size={16} aria-hidden="true" />}
            <span>{job.message}</span>
          </p>
        )}
      </div>
      {(active || ['error', 'paused'].includes(job.state)) && (
        <JobTransferMetrics process={process} active={active} stage={job.stage} />
      )}
      <JobProcessDetails job={job} process={process} />
    </ConfirmationDialog>
  );
}
