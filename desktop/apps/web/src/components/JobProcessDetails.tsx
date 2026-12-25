import { Check, CircleAlert, LoaderCircle, Pause } from 'lucide-react';
import type { Job, ProcessDetails } from '../../../../contracts/publisher';
import { formatTaskDuration as elapsed, taskStageLabel } from '../domain/task-presentation';
const dateTime = (at: number) => new Date(at * 1000).toLocaleString('zh-CN', { hour12: false });
const byteSize = (bytes: string | null) => {
  if (bytes === null) return '未知';
  const value = BigInt(bytes);
  if (value < 1048576n) return `${value.toLocaleString()} 字节`;
  return `${(Number((value * 10n) / 1048576n) / 10).toLocaleString()} MiB`;
};
const rate = (speed: number | null) =>
  speed === null
    ? '采样中'
    : speed >= 1048576
      ? `${(speed / 1048576).toFixed(2)} MiB/s`
      : `${(speed / 1024).toFixed(1)} KiB/s`;

export function JobTransferMetrics({
  process,
  active,
  stage,
  compact = false,
  explain = true,
}: {
  process: ProcessDetails;
  active: boolean;
  stage: Job['stage'];
  compact?: boolean;
  explain?: boolean;
}) {
  const transfer = process.transfer;
  if (!transfer || !['download', 'uploading'].includes(stage)) return null;
  const upload = transfer.direction === 'upload';
  const confirmedRate = !upload || transfer.measurement_version === 2;
  const sampling =
    !active || !transfer.transfer_active || transfer.warning || transfer.retry_at !== null;
  const submissionRate =
    upload && transfer.speed_bps === 0 ? '暂无新增提交' : rate(transfer.speed_bps);
  return (
    <div
      className={`process-transfer${compact ? ' is-compact' : ''}`}
      data-direction={transfer.direction}
      aria-label="传输指标"
    >
      <dl className="process-metrics">
        <div>
          <dt>{upload ? '发布平台已确认' : '当前媒体流已接收'}</dt>
          <dd>
            {byteSize(transfer.received_bytes)}
            <span>
              {' '}
              / {transfer.total_estimated ? '约 ' : ''}
              {byteSize(transfer.total_bytes)}
            </span>
          </dd>
        </div>
        {upload && !compact && (
          <div>
            <dt>本机已提交</dt>
            <dd>{byteSize(transfer.local_bytes)}</dd>
          </div>
        )}
        <div>
          <dt>{upload ? '本机提交速度' : '当前速度'}</dt>
          <dd>{sampling ? '等待传输' : submissionRate}</dd>
        </div>
        {!compact && (
          <>
            <div>
              <dt>{upload ? '平均确认速度' : '本次平均速度'}</dt>
              <dd>{sampling ? '等待传输' : rate(confirmedRate ? transfer.average_bps : null)}</dd>
            </div>
            <div>
              <dt>预计剩余传输</dt>
              <dd>
                {sampling || !confirmedRate || transfer.eta_seconds === null
                  ? '估算中'
                  : `约 ${elapsed(transfer.eta_seconds)}`}
              </dd>
            </div>
          </>
        )}
      </dl>
      {upload && !compact && explain && (
        <p className="hint">
          本机提交量包含等待确认的数据，上传完成以 发布平台回执为准。
          提交速度按近期增量采样，平均确认速度包含回执等待时间。
          {transfer.confirmed_at ? ` 最近确认 ${dateTime(transfer.confirmed_at)}` : ''}
        </p>
      )}
      {transfer.warning && active && (
        <p className="process-warning" role="status">
          60 秒没有数据增长，正在等待原连接；持续 3 分钟将核对断点并尝试恢复。
        </p>
      )}
      {transfer.retry > 0 && (
        <p className="hint">
          已尝试连接恢复 {transfer.retry} 次
          {transfer.retry_at ? `，预计 ${dateTime(transfer.retry_at)} 核对原断点` : ''}。
        </p>
      )}
    </div>
  );
}

export function JobProcessDetails({ job, process }: { job: Job; process: ProcessDetails }) {
  const states = { complete: '已完成', running: '进行中', paused: '已暂停', failed: '待处理' };
  return (
    <section className="process-panel" aria-label="完整处理过程">
      <header>
        <h3>完整处理过程</h3>
        <span className="hint">保留每次执行与恢复记录</span>
      </header>
      {job.history.some(
        (entry) => entry.stage !== '' && entry.at < (process.steps[0]?.started_at ?? 0),
      ) && <p className="hint">较早的过程记录可在“处理记录”中查看。</p>}
      {process.steps.length === 0 ? (
        <p className="hint">尚无新版本过程记录，已有处理记录仍可在“处理记录”中查看。</p>
      ) : (
        <ol className="process-timeline">
          {process.steps.map((step, index) => {
            const Icon =
              step.state === 'complete'
                ? Check
                : step.state === 'paused'
                  ? Pause
                  : step.state === 'failed'
                    ? CircleAlert
                    : LoaderCircle;
            return (
              <li key={`${step.started_at}-${index}`} data-state={step.state}>
                <span className="process-step-icon">
                  <Icon
                    size={14}
                    className={step.state === 'running' ? 'ui-spin' : undefined}
                    aria-hidden="true"
                  />
                </span>
                <div className="process-step-content">
                  <div className="process-step-title">
                    <strong>{taskStageLabel(job, step.stage)}</strong>
                    <span className="process-step-state">{states[step.state]}</span>
                  </div>
                  <p className="hint">
                    {dateTime(step.started_at)}
                    {step.ended_at !== null
                      ? ` · 用时 ${elapsed(step.ended_at - step.started_at)}`
                      : ''}
                  </p>
                  {step.state !== 'complete' && <p>{step.message}</p>}
                  {step.transfer && (
                    <p className="hint">
                      {step.transfer.direction === 'upload' ? '服务端确认' : '媒体流接收'}{' '}
                      {byteSize(step.transfer.received_bytes)} /{' '}
                      {step.transfer.total_estimated ? '约 ' : ''}
                      {byteSize(step.transfer.total_bytes)}
                      {step.transfer.average_bps !== null &&
                      (step.transfer.direction !== 'upload' ||
                        step.transfer.measurement_version === 2)
                        ? ` · ${step.transfer.direction === 'upload' ? '平均确认速度' : '本次平均'} ${rate(step.transfer.average_bps)}`
                        : ''}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {process.cleanup && (
        <div className="process-cleanup" aria-label="本地文件保留状态">
          <strong>
            {process.cleanup.state === 'cleaned'
              ? '视频已清理'
              : process.cleanup.state === 'scheduled'
                ? '已安排清理'
                : '文件继续保留'}
          </strong>
          <p>{process.cleanup.message}</p>
          {process.cleanup.due_at && process.cleanup.state === 'scheduled' && (
            <p className="hint">预计清理时间 {dateTime(process.cleanup.due_at)}</p>
          )}
        </div>
      )}
      {job.state === 'done' && <p className="hint">任务、发布结果和去重记录持续保留。</p>}
    </section>
  );
}
