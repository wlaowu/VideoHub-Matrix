import { History } from 'lucide-react';
import { useState } from 'react';
import type { JobView } from '../../../../contracts/publisher';
import { ConfirmationDialog, Button, Pagination } from './ui';
import { JobActivity } from './JobActivity';
import { JobProcessDetails } from './JobProcessDetails';

const pageSize = 50;

export function TaskExecutionHistoryDialog({
  job,
  close,
  trigger,
}: {
  job: JobView;
  close: () => void;
  trigger: HTMLElement;
}) {
  const [page, setPage] = useState(1);
  const [end, setEnd] = useState(job.history.length);
  const count = Math.min(end, job.history.length);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(count / pageSize)));
  const start = Math.max(0, count - currentPage * pageSize);
  const rows = job.history
    .slice(start, count - (currentPage - 1) * pageSize)
    .map((entry, index) => ({ entry, index: start + index }))
    .reverse();
  const unread = job.history.length - count;
  const process =
    job.process && (job.process.steps.length > 0 || job.process.cleanup) ? job.process : null;
  return (
    <ConfirmationDialog
      title="执行记录"
      className="task-history-dialog dialog-wide"
      icon={<History size={20} aria-hidden="true" />}
      busy={false}
      cancel={close}
      cancelLabel="关闭"
      returnFocus={trigger}
    >
      {process && <JobProcessDetails job={job} process={process} />}
      {!process && job.action === 'prepare' && job.stage_count === 4 && <JobActivity job={job} />}
      <section aria-label="任务历史" className="editor-history">
        <div className="history-toolbar">
          <h3>任务历史</h3>
          {unread > 0 && (
            <Button
              onClick={() => {
                setEnd(job.history.length);
                setPage(1);
              }}
            >
              查看最新记录（{unread}）
            </Button>
          )}
        </div>
        {rows.length ? (
          <ol className="history" start={(currentPage - 1) * pageSize + 1}>
            {rows.map(({ entry, index }) => (
              <li key={`${entry.at}-${index}`}>
                <time>{new Date(entry.at * 1000).toLocaleString('zh-CN')}</time>
                <span>{entry.message || entry.state}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="hint">执行任务后会在这里显示记录。</p>
        )}
        <Pagination
          label="执行记录"
          page={currentPage}
          pageSize={pageSize}
          total={count}
          onChange={setPage}
        />
      </section>
    </ConfirmationDialog>
  );
}
