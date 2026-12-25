import { useState, type ReactNode, type Ref } from 'react';
import { X } from 'lucide-react';
import type { JobView } from '../../../../contracts/publisher';
import { JobActivity } from './JobActivity';
import { TaskStageBadge } from './TaskStageBadge';
import { TaskComparison } from './TaskComparison';
import { TaskExecutionHistoryDialog } from './TaskExecutionHistoryDialog';
import { Button, IconButton } from './ui';

export function AutomationTaskDetail({
  job,
  heading,
  navigation,
  onBack,
  onBatch,
  onRecovery,
  onImportCover,
  onArchive,
  onDelete,
  busy,
  message,
  retryPending,
  compactSheet = false,
}: {
  job: JobView;
  heading: Ref<HTMLHeadingElement>;
  navigation: ReactNode;
  onBack: () => void;
  onBatch: () => void;
  onRecovery?: () => void;
  onImportCover?: () => Promise<void>;
  onArchive?: () => void;
  onDelete?: (trigger: HTMLElement) => void;
  busy: boolean;
  message?: string;
  retryPending: boolean;
  compactSheet?: boolean;
}) {
  const [history, setHistory] = useState<HTMLElement | null>(null);
  return (
    <section
      className={`job-editor${compactSheet ? ' quick-sheet-card is-automation-sheet' : ''}`}
      aria-label="自动批次任务详情"
    >
      {compactSheet ? (
        <header className="quick-sheet-header">
          <div className="quick-sheet-top-bar">
            <div className="quick-sheet-badges">
              <TaskStageBadge job={job} />
              <span className="quick-sheet-channel">自动批次成员</span>
            </div>
            <div className="quick-sheet-top-tools">
              {navigation}
              <IconButton variant="ghost" label="返回任务列表" disabled={busy} onClick={onBack}>
                <X size={17} aria-hidden="true" />
              </IconButton>
            </div>
          </div>
          <h1 ref={heading} tabIndex={-1}>
            {job.title || job.name}
          </h1>
        </header>
      ) : (
        <>
          <Button variant="ghost" onClick={onBack}>
            返回任务列表
          </Button>
          <header className="editor-heading">
            <div className="editor-identity">
              <h1 ref={heading} tabIndex={-1}>
                {job.title || job.name}
              </h1>
              <TaskStageBadge job={job} />
            </div>
            {navigation}
          </header>
        </>
      )}
      <p className="hint">此任务由资源库自动批次管理。继续执行和重试请前往原批次。</p>
      {job.message && <p role="status">{job.message}</p>}
      <JobActivity job={job} retryPending={retryPending} presentation="status" />
      {compactSheet ? (
        <TaskComparison
          job={job}
          youtube
          coverActions={
            onImportCover && (
              <div className="task-compare-tools">
                <Button variant="ghost" disabled={busy} onClick={() => void onImportCover()}>
                  导入补传封面
                </Button>
              </div>
            )
          }
        />
      ) : (
        job.description && <p>{job.description}</p>
      )}
      <div className="editor-banner-actions">
        <Button variant="primary" disabled={busy} onClick={onBatch}>
          去资源库自动批次处理
        </Button>
        <Button onClick={(event) => setHistory(event.currentTarget)}>执行记录</Button>
        {onRecovery && (
          <Button disabled={busy} onClick={onRecovery}>
            核对上传结果
          </Button>
        )}
        {onArchive && (
          <Button disabled={busy} onClick={onArchive}>
            归档任务
          </Button>
        )}
        {onDelete && (
          <Button disabled={busy} onClick={(event) => onDelete(event.currentTarget)}>
            删除任务
          </Button>
        )}
      </div>
      {message && <p role="alert">{message}</p>}
      {history && (
        <TaskExecutionHistoryDialog job={job} trigger={history} close={() => setHistory(null)} />
      )}
    </section>
  );
}
