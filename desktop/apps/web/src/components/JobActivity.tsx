import type { Job, ProcessDetails } from '../../../../contracts/publisher';
import { useEffect, useId, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ListChecks } from 'lucide-react';
import { Button } from './ui';
import { JobProcessDetails, JobTransferMetrics } from './JobProcessDetails';
import { JobProcessDialog } from './JobProcessDialog';
import { formatTaskDuration as duration, taskStageLabel } from '../domain/task-presentation';
const names: Record<string, string> = {
  download: '下载视频',
  reference: '提取参考画面',
  text: '生成标题和简介',
  cover: '生成封面',
};
export function JobActivity({
  job,
  compact = false,
  retryPending = false,
  busy = false,
  onPause,
  onResume,
  resumeLabel = '继续上次步骤',
  processTrigger,
  presentation = 'standard',
}: {
  job: Job & { process?: ProcessDetails };
  compact?: boolean;
  retryPending?: boolean;
  busy?: boolean;
  onPause?: () => void;
  onResume?: () => void;
  resumeLabel?: string;
  processTrigger?: ReactElement;
  presentation?: 'standard' | 'summary' | 'status';
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const summary = presentation === 'summary';
  const buttonOnly = !!processTrigger;
  const [clock, setClock] = useState(() => Date.now() / 1000);
  const active = ['running', 'waiting'].includes(job.state);
  const stopped = !retryPending && ['error', 'paused'].includes(job.state);
  const hasProcess =
    !!job.process && (job.process.steps.length > 0 || job.process.cleanup !== null);
  useEffect(() => setExpanded(false), [job.id]);
  useEffect(() => {
    if (!active || (buttonOnly && !expanded)) return;
    setClock(Date.now() / 1000);
    const timer = window.setInterval(() => setClock(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, [active, job.id, buttonOnly, expanded]);
  if (buttonOnly && !hasProcess) return processTrigger;
  if (
    (!retryPending && !active && !stopped && job.state !== 'queued' && !hasProcess) ||
    (stopped && compact && !hasProcess)
  )
    return null;
  if ((job.state === 'queued' || retryPending) && !buttonOnly)
    return (
      <p className="hint">
        {retryPending ? '等待重试，将从原检查点继续。' : '排队中，前面的任务完成后开始。'}
      </p>
    );
  // Earlier upload checkpoints set progress only after a server acknowledgement,
  // while progress_known was used exclusively by the downloader.
  const transfer = job.process?.transfer;
  const actualPercent =
    transfer?.direction === 'upload' &&
    job.stage === 'uploading' &&
    transfer.received_bytes !== null &&
    transfer.total_bytes !== null &&
    BigInt(transfer.total_bytes) > 0n
      ? Number((BigInt(transfer.received_bytes) * 100n) / BigInt(transfer.total_bytes))
      : null;
  const measurable =
    actualPercent !== null ||
    (job.stage === 'download' && job.progress_known) ||
    (job.stage === 'uploading' && (job.progress_known || job.progress > 0));
  const percent = Math.max(0, Math.min(100, actualPercent ?? job.progress));
  const completed = job.state === 'ready' && hasProcess;
  const label =
    job.stage === 'uploading' && !job.progress_known && actualPercent === null
      ? '上传和发布'
      : taskStageLabel(job);
  const numbered =
    job.action === 'prepare' &&
    job.stage_count > 0 &&
    job.stage_index > 0 &&
    job.stage_index <= job.stage_count;
  // Older persisted jobs can retain an AI timeout after entering upload.
  const stepTimeout =
    active && ['text', 'cover', 'reference'].includes(job.stage) ? job.stage_timeout : 0;
  const recordedStep = job.process?.steps.at(-1);
  const currentStep =
    recordedStep?.stage === job.stage && (!active || recordedStep.state === 'running')
      ? recordedStep
      : null;
  const startedAt = currentStep?.started_at ?? job.stage_started_at;
  const finishedAt = currentStep?.ended_at ?? job.history.at(-1)?.at;
  const elapsed =
    startedAt && (active || finishedAt)
      ? Math.max(0, (active ? clock : (finishedAt ?? startedAt)) - startedAt)
      : null;
  const slowNetwork =
    active && ['thumbnail', 'publishing'].includes(job.stage) && elapsed !== null && elapsed >= 30;
  const elapsedLabel = currentStep
    ? active
      ? '当前步骤用时'
      : '本次步骤用时'
    : job.action === 'upload' || job.action === 'resource_publish'
      ? '本次处理用时'
      : active
        ? '当前步骤用时'
        : '本次步骤用时';
  const processControl = (
    <>
      {buttonOnly ? (
        <Button
          aria-label="查看执行过程"
          aria-describedby={detailsId}
          title="查看执行过程"
          variant="ghost"
          className="task-process-button"
          aria-haspopup="dialog"
          onClick={() => setExpanded(true)}
        >
          <span id={detailsId}>{processTrigger}</span>
        </Button>
      ) : (
        <Button
          variant="ghost"
          className={compact ? 'process-view-button' : 'process-expand'}
          aria-haspopup={compact ? 'dialog' : undefined}
          aria-expanded={compact ? undefined : expanded}
          aria-controls={compact ? undefined : detailsId}
          onClick={() => setExpanded((value) => !value)}
        >
          {compact ? <ListChecks size={14} aria-hidden="true" /> : null}
          {compact ? '查看过程' : expanded ? '收起全过程' : '查看全过程'}
          {!compact && <ChevronDown size={14} aria-hidden="true" />}
        </Button>
      )}
      {compact &&
        expanded &&
        job.process &&
        // A body portal keeps table-cell typography and width rules out of the dialog.
        createPortal(
          <JobProcessDialog
            job={job}
            process={job.process}
            stageLabel={label}
            percent={measurable ? percent : null}
            elapsed={elapsed === null ? '未记录步骤计时' : `${elapsedLabel} ${duration(elapsed)}`}
            active={active}
            close={() => setExpanded(false)}
          />,
          document.body,
        )}
    </>
  );
  if (buttonOnly) return processControl;
  return (
    <section
      className={`job-activity${stopped ? ' is-stopped' : ''}${summary ? ' is-summary' : ''}`}
      aria-label="任务进度"
    >
      <div className={summary ? 'activity-summary-row' : undefined}>
        <strong>
          {stopped ? (job.state === 'paused' ? '已暂停 · ' : '未完成 · ') : ''}
          {completed ? (
            job.action === 'prepare' ? (
              '素材准备完成'
            ) : (
              '本次操作已完成'
            )
          ) : (
            <>
              {numbered && (
                <span className="activity-step-count">
                  第 {job.stage_index}/{job.stage_count} 步
                </span>
              )}
              {label}
            </>
          )}
          {measurable && (
            <span className="activity-percentage">
              <span className="activity-percentage-prefix"> · {stopped ? '最后进度 ' : ''}</span>
              <span>{percent}%</span>
            </span>
          )}
        </strong>
        {slowNetwork && <span className="activity-elapsed">网络响应较慢，可暂停后继续</span>}
        {summary && (
          <span className="activity-elapsed">
            {completed && job.stage_count > 0
              ? `${job.stage_count} 个步骤已完成`
              : elapsed === null
                ? '正在读取步骤计时'
                : `${elapsedLabel} ${duration(elapsed)}`}
            {stepTimeout ? ` · 最长等待 ${duration(stepTimeout)}` : ''}
          </span>
        )}
        {summary && (
          <div className="activity-actions">
            {active && onPause && (
              <Button disabled={busy} onClick={onPause}>
                暂停当前及排队任务
              </Button>
            )}
            {stopped && onResume && (
              <Button
                disabled={busy || job.archived}
                title={job.archived ? '请先恢复任务，再继续执行' : undefined}
                onClick={onResume}
              >
                {resumeLabel}
              </Button>
            )}
            {compact ? (
              hasProcess ? (
                processControl
              ) : null
            ) : (
              <Button
                className="activity-expand"
                variant="ghost"
                aria-expanded={expanded}
                aria-controls={detailsId}
                onClick={() => setExpanded((value) => !value)}
              >
                {hasProcess
                  ? expanded
                    ? '收起全过程'
                    : '查看全过程'
                  : expanded
                    ? '收起执行详情'
                    : '展开执行详情'}
                <ChevronDown size={14} aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
      </div>
      {(active || measurable) && (
        <div
          className={`activity-bar${!measurable && active ? ' unknown' : ''}`}
          role="progressbar"
          aria-label={label}
          aria-valuenow={measurable ? percent : undefined}
          aria-valuemin={measurable ? 0 : undefined}
          aria-valuemax={measurable ? 100 : undefined}
          aria-valuetext={measurable ? undefined : '等待实际结果'}
        >
          {measurable && <span style={{ width: `${percent}%` }} />}
        </div>
      )}
      {job.process && (active || stopped) && (
        <JobTransferMetrics
          process={job.process}
          active={active}
          stage={job.stage}
          compact={compact && !summary}
          explain={!(summary && compact && hasProcess)}
        />
      )}
      {compact && (!summary || !hasProcess) && job.stage === 'uploading' && job.progress_known && (
        <p className="hint">{job.message}</p>
      )}
      {!summary && (
        <p className="hint">
          {elapsed === null ? '未记录步骤计时' : `${elapsedLabel} ${duration(elapsed)}`}
          {stepTimeout ? ` · 最长等待 ${duration(stepTimeout)}` : ''}
        </p>
      )}
      {compact && !hasProcess && job.stage === 'uploading' && (
        <p className="hint">发布平台确认分块后更新进度，视频传完后上传封面。</p>
      )}
      {!compact && presentation !== 'status' && (!summary || expanded) && (
        <div id={detailsId} hidden={hasProcess ? !expanded : summary && !expanded}>
          {job.stage === 'uploading' && (
            <p className="hint">发布平台确认分块后更新进度，视频传完后上传封面。</p>
          )}
          {!hasProcess &&
            !job.material_mode &&
            job.stage_count === 4 &&
            job.action === 'prepare' &&
            (!summary || expanded) && (
              <ol className="activity-steps">
                {Object.entries(names).map(([step, name], index) => (
                  <li key={step} aria-current={job.stage === step ? 'step' : undefined}>
                    {index < job.stage_index - 1 ? '已完成' : `${index + 1}.`} {name}
                  </li>
                ))}
              </ol>
            )}
          {!compact && active && ['text', 'cover'].includes(job.stage) && (
            <p className="hint">AI 服务不提供生成百分比；最长等待 10 分钟，超时保留请求编号。</p>
          )}
          {stopped && !measurable && (
            <p className="hint">此步骤没有可用的百分比记录；已有素材与处理记录仍保留。</p>
          )}
          {hasProcess && job.process && <JobProcessDetails job={job} process={job.process} />}
        </div>
      )}
      {hasProcess && !summary && presentation !== 'status' && processControl}
      {!compact && !summary && (
        <div className="activity-actions">
          {active && onPause && (
            <Button disabled={busy} onClick={onPause}>
              暂停当前及排队任务
            </Button>
          )}
          {stopped && onResume && (
            <Button
              disabled={busy || job.archived}
              title={job.archived ? '请先恢复任务，再继续执行' : undefined}
              onClick={onResume}
            >
              {resumeLabel}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
