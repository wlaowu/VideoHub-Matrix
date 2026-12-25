import { useSourceVerification } from './SourceVerification';
import { AiServiceStatus } from './AiServiceStatus';
import { publisherApi } from '../api/publisher';
import { PublicationBatchCopy } from './PublicationBatchCopy';
import { publicationCopy } from '../api/publication-copy';
import { useEffect, useRef } from 'react';
import type { JobView } from '../../../../contracts/publisher';
import { BatchPaidDecision } from './BatchPaidDecision';
import { AutomationRetryDialog } from './AutomationRetryDialog';
import type { PublisherState } from '../hooks/usePublisher';
import { useDraftRequest } from '../hooks/useDraftNavigation';
import { useTaskPaidStatus } from '../hooks/useTaskPaidStatus';
import { useState } from 'react';
import { Check, ChevronRight, Film } from 'lucide-react';
import type {
  AutomationCommand,
  AutomationSnapshot,
} from '../../../../contracts/resource-automation';
import {
  Button,
  CheckboxInput,
  ConfirmationDialog,
  NumberField,
  Pagination,
  Select,
  StatusLabel,
} from './ui';
import { BrandLoadingMark } from './BrandLockup';
import { AutomationThumbnail } from './AutomationThumbnail';
import { JobActivity } from './JobActivity';
import { sourceModeLabels, materialModeLabels } from '../../../../contracts/source-metadata';
import {
  automationBatchProgress,
  canRetryAutomationMember,
  stableBatch,
} from '../domain/automation-member';
import { taskStageLabel } from '../domain/task-presentation';
import { GenerationFee } from './PublisherBillingPrices';
import { batchSelectionConfig, selectionFor, selectionLabel } from '../domain/automation-selection';
import { channelBadgeLabel } from '../domain/channel-strategy';
import { ChannelBadgeText } from './ChannelBadgeText';
import { resourceDuration } from './ResourcePresentation';

type ProgressFilter = 'all' | 'attention' | 'done' | 'processing' | 'unexecuted';
const progressFilterStates = {
  attention: ['attention', 'deferred', 'paused'],
  done: ['done'],
  processing: ['running', 'queued'],
  unexecuted: ['pending', 'released'],
};

export function AutomationWorkflowSteps({ current }: { current: 'prepare' | 'confirm' }) {
  const active = current === 'prepare' ? 0 : 1;
  return (
    <ol className="automation-workflow-steps" aria-label="自动处理步骤">
      {['筛选资源', '核对设置', '处理并发布'].map((label, index) => (
        <li
          key={label}
          aria-current={index === active ? 'step' : undefined}
          data-complete={index < active || undefined}
        >
          <span aria-hidden="true">{index < active ? <Check size={13} /> : index + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

function BatchPaidButton({ job, busy, open }: { job: JobView; busy: boolean; open: () => void }) {
  const paid = useTaskPaidStatus(job, true, busy, false);
  return paid.loaded && !paid.error && paid.requests.length > 0 ? (
    <Button variant="ghost" disabled={busy} onClick={open}>
      核对付费请求
    </Button>
  ) : null;
}

export function AutomationBatchDialog({
  automation,
  state,
  busy,
  error,
  execute,
  close,
  jobs = [],
  retrySupported = false,
  endedRetrySupported = false,
  executionBusy = false,
  openJob,
  initialJob,
  returnFocus,
}: {
  automation: AutomationSnapshot;
  state?: PublisherState;
  busy: boolean;
  error: string;
  execute: (command: AutomationCommand) => Promise<boolean>;
  close: () => void;
  jobs?: JobView[];
  retrySupported?: boolean;
  endedRetrySupported?: boolean;
  executionBusy?: boolean;
  openJob?: (id: string) => void;
  initialJob?: string;
  returnFocus?: HTMLElement | null;
}) {
  const batch = automation.batch;
  const verification = useSourceVerification();
  const verify = verification({ batch: batch?.id });
  const request = useDraftRequest();
  const [copyDirty, setCopyDirty] = useState(false);
  useEffect(() => {
    setReviewed(false);
  }, [batch?.digest]);
  const [rights, setRights] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [baselines, setBaselines] = useState<Record<string, string>>({});
  const [page, setPage] = useState(
    () =>
      1 +
      Math.floor(Math.max(0, batch?.members.findIndex((m) => m.job_id === initialJob) ?? 0) / 20),
  );
  const [filter, setFilter] = useState<ProgressFilter>('all');
  const [detail, setDetail] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [attemptPage, setAttemptPage] = useState(1);
  const [retryIds, setRetryIds] = useState<string[] | null>(null);
  const retryRevision = useRef(0);
  const [paidMember, setPaidMember] = useState<string>();
  const retryTrigger = useRef<HTMLElement | null>(null);
  const retryFallback = useRef<HTMLElement | null>(null);
  useEffect(() => {
    setSelected((previous) => {
      const valid = previous.filter((id) =>
        batch?.members.some(
          (member) =>
            member.id === id &&
            canRetryAutomationMember(
              batch,
              member,
              jobs.find((job) => job.id === member.job_id),
            ),
        ),
      );
      return valid.length === previous.length ? previous : valid;
    });
  }, [batch?.id, batch?.revision, jobs]);
  useEffect(() => {
    if (retryIds !== null || !retryTrigger.current) return;
    const trigger = retryTrigger.current;
    const target =
      trigger.isConnected && !trigger.matches(':disabled') ? trigger : retryFallback.current;
    target?.focus();
    retryTrigger.current = null;
  }, [retryIds]);
  if (!batch) return null;
  const shownError = error || state?.error;
  const automatic = !!batch.pipeline;
  const continuous = batch.pipeline?.version === 3;
  const countdown = batch.state === 'countdown';
  const readOnly = !['preview', 'countdown'].includes(batch.state);
  const control =
    batch.state === 'running'
      ? 'pause'
      : batch.state === 'paused' || batch.state === 'attention'
        ? 'resume'
        : undefined;
  const youtube = state?.snapshot?.account.workspace_provider === 'youtube';
  const youtubePreview = youtube && batch.state === 'preview';
  const retryable =
    readOnly && !automation.source_access?.pinned && (retrySupported || batch.state === 'ended')
      ? batch.members.filter((member) =>
          canRetryAutomationMember(
            batch,
            member,
            jobs.find((job) => job.id === member.job_id),
          ),
        )
      : [];
  const retryUnavailable =
    !retrySupported || (batch.state === 'ended' && !endedRetrySupported)
      ? '当前版本需在任务安全停止并重开应用后，才能在这里重试失败任务。'
      : batch.state === 'ended' && executionBusy
        ? '请等待当前任务安全停止后，再重试本批失败任务。'
        : '';
  const retryBusy = busy || !!batch.manual_retry || !!retryUnavailable;
  const progress = automationBatchProgress(batch, jobs, executionBusy, !!verify);
  const filtered = progress.members.filter(
    ({ state }) => !readOnly || filter === 'all' || progressFilterStates[filter].includes(state),
  );
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 20)));
  const openRetry = (ids: string[], trigger: HTMLElement) => {
    retryRevision.current = batch.revision;
    retryTrigger.current = trigger;
    retryFallback.current =
      trigger.closest('dialog')?.querySelector<HTMLElement>('button[aria-label="关闭弹窗"]') ??
      null;
    request(() => setRetryIds(ids));
  };
  const frozenConfig = batchSelectionConfig(batch);
  const channels = frozenConfig.channels;
  const dailyByChannel = new Map(automation.daily.map((record) => [record.channel_id, record]));
  const cancel = () =>
    void execute({
      kind: 'control',
      id: batch.id,
      revision: batch.revision,
      action: 'cancel',
    }).then((ok) => {
      if (ok) close();
    });
  return (
    <>
      <ConfirmationDialog
        title={
          countdown
            ? '即将开始自动处理'
            : readOnly
              ? '本批处理进度'
              : automatic
                ? '确认自动处理与发布设置'
                : '确认本批资源与发布设置'
        }
        initialFocus={countdown || readOnly || youtubePreview ? 'button' : 'input'}
        returnFocus={returnFocus}
        className={
          countdown
            ? 'automation-countdown-dialog'
            : `automation-dialog${readOnly ? ' automation-progress-dialog' : ' automation-confirm-dialog'}${youtubePreview ? ' youtube-automation-preview' : ''}`
        }
        icon={readOnly ? <Film size={20} aria-hidden="true" /> : undefined}
        busy={busy || retryIds !== null}
        cancel={() => request(readOnly ? close : cancel)}
        cancelLabel={
          readOnly
            ? youtube && !initialJob
              ? '关闭'
              : '返回'
            : countdown
              ? '取消启动'
              : '取消本批'
        }
        confirm={
          control === 'resume' && verify
            ? verify
            : control && readOnly
              ? () =>
                  void execute({
                    kind: 'control',
                    id: batch.id,
                    revision: batch.revision,
                    action: control,
                  })
              : countdown || readOnly
                ? undefined
                : () =>
                    void execute({
                      kind: 'confirm',
                      id: batch.id,
                      revision: batch.revision,
                      digest: batch.digest,
                      rights: youtubePreview || rights,
                      reviewed: youtubePreview || reviewed,
                      baselines: channels.map((channel) => ({
                        channel_id: channel.channel_id,
                        count: youtubePreview
                          ? (dailyByChannel.get(channel.channel_id)?.external ?? 0)
                          : Number(
                              baselines[channel.channel_id] ??
                                dailyByChannel.get(channel.channel_id)?.external ??
                                0,
                            ),
                        acknowledge_unknown: youtubePreview || acknowledged,
                      })),
                    })
        }
        confirmLabel={
          control === 'pause'
            ? '暂停本批'
            : control === 'resume'
              ? verify
                ? '验证来源访问'
                : '继续原批次'
              : youtubePreview
                ? '立即开始自动处理'
                : '确认并进入10秒倒计时'
        }
        confirmDisabled={
          control
            ? busy || (control === 'resume' && executionBusy)
            : youtubePreview
              ? busy || batch.members.length === 0
              : copyDirty ||
                (!automatic &&
                  batch.publication_version === 1 &&
                  !batch.members.some((m) => m.job_id || m.publication?.state === 'ready')) ||
                !rights ||
                !reviewed ||
                !acknowledged ||
                !batch.members.length ||
                channels.some(
                  (c) =>
                    !Number.isInteger(Number(baselines[c.channel_id] ?? 0)) ||
                    Number(baselines[c.channel_id] ?? 0) < 0 ||
                    Number(baselines[c.channel_id] ?? 0) > 10000,
                )
        }
      >
        {shownError && retryIds === null && (
          <p role="alert" className="error">
            {shownError}
          </p>
        )}
        {countdown ? (
          <div className="automation-countdown" role="status" aria-live="polite" aria-atomic="true">
            <BrandLoadingMark />
            <strong className="automation-countdown-number">
              {automation.seconds_left || '正在启动'}
            </strong>
            <h3>
              {channels.length}个频道 · {batch.members.length}条任务
            </h3>
            <p>将按已确认清单，逐条下载并上传到对应频道。</p>
          </div>
        ) : (
          <>
            {!readOnly && automatic && <AutomationWorkflowSteps current="confirm" />}
            <div
              className={`automation-review-summary${readOnly ? ' automation-progress-summary' : ''}`}
            >
              {!readOnly && !automatic && <Film size={24} aria-hidden="true" />}
              <div>
                <strong>
                  {channels.length}个频道 · {batch.members.length}条任务
                </strong>
                <p>
                  {readOnly
                    ? progress.message
                    : `本轮目标${batch.requested}条 · 待补足${Math.max(0, batch.requested - batch.members.length)}条`}
                  {readOnly && progress.counts.released > 0 && (
                    <span>
                      {continuous
                        ? ' 来源尝试已归档，缺额可在下批补足。'
                        : ' 未执行资源的预留已解除。'}
                    </span>
                  )}
                </p>
              </div>
              {readOnly && (
                <StatusLabel
                  tone={
                    batch.state === 'completed'
                      ? 'success'
                      : batch.state === 'attention'
                        ? 'warning'
                        : 'neutral'
                  }
                  pending={batch.state === 'running' || batch.state === 'countdown'}
                >
                  {
                    {
                      preview: '待确认',
                      countdown: '准备启动',
                      running: '正在处理',
                      paused: progress.pausing ? '正在暂停' : '已暂停',
                      attention: '待处理',
                      completed: '已完成',
                      ended: '已结束',
                    }[batch.state]
                  }
                </StatusLabel>
              )}
            </div>
            {readOnly && state && (
              <AiServiceStatus
                health={state.snapshot?.settings?.ai_health ?? null}
                busy={busy || state.busy}
                check={() => void state.perform(publisherApi.checkAi)}
              />
            )}
            {readOnly && (
              <dl className="automation-progress-counts" aria-label="本批任务统计">
                <div>
                  <dt>全部任务</dt>
                  <dd>{progress.counts.total}</dd>
                </div>
                <div>
                  <dt>已完成</dt>
                  <dd>{progress.counts.done}</dd>
                </div>
                <div>
                  <dt>处理中</dt>
                  <dd>{progress.counts.processing}</dd>
                </div>
                <div>
                  <dt>需处理</dt>
                  <dd>{progress.counts.attention}</dd>
                </div>
                <div>
                  <dt>{continuous ? '待开始／未补足' : '未执行'}</dt>
                  <dd>{progress.counts.pending + progress.counts.released}</dd>
                </div>
              </dl>
            )}
            {readOnly && progress.current && (
              <section className="automation-progress-current" aria-label="当前处理进度">
                <header>
                  <span className="hint">
                    当前处理 · 本批第 {progress.current.position} / {progress.counts.total} 条
                  </span>
                  <span className="hint">{progress.current.member.target.channel_name}</span>
                </header>
                <strong>
                  {progress.current.job?.title || progress.current.member.resource.title}
                </strong>
                {progress.current.job ? (
                  <JobActivity job={progress.current.job} compact presentation="summary" />
                ) : (
                  <p className="hint">正在读取当前任务进度…</p>
                )}
              </section>
            )}
            {!readOnly && automatic && batch.warnings.length > 0 ? (
              <details
                className="automation-selection-notes"
                open={batch.members.length < batch.requested}
              >
                <summary>选片说明（{batch.warnings.length}）</summary>
                {batch.warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </details>
            ) : (
              batch.warnings.map((warning) => (
                <p className="notice" key={warning}>
                  {warning}
                </p>
              ))
            )}
            <div
              className={`automation-review-channels${readOnly ? ' automation-progress-channels' : ''}`}
            >
              {channels.map((channel) => {
                const counts = dailyByChannel.get(channel.channel_id);
                const profile = batch.members.find(
                  (member) => member.target.channel_id === channel.channel_id,
                )?.publication?.profile;
                const theater = channel.theater ?? batch.theater ?? 'zh';
                const planned = batch.members.filter(
                  (m) => m.target.channel_id === channel.channel_id,
                ).length;
                if (youtubePreview) {
                  return (
                    <section
                      key={channel.channel_id}
                      className="automation-review-channel youtube-batch-policy"
                      aria-label="本批冻结频道策略"
                    >
                      <header className="youtube-batch-policy-heading">
                        <h3>{channel.channel_name}</h3>
                        <span>{theater === 'en' ? '英文剧场' : '中文剧场（繁體）'}</span>
                        <span>
                          {
                            { private: '私享', public: '公开', unlisted: '不公开列出' }[
                              channel.visibility
                            ]
                          }
                        </span>
                        <span>
                          {channel.audience === 'kids'
                            ? '为儿童制作'
                            : channel.audience === 'general'
                              ? '非儿童制作'
                              : '儿童内容待核对'}
                        </span>
                      </header>
                      <dl className="youtube-batch-quota">
                        <div>
                          <dt>每日目标</dt>
                          <dd translate="no">{channel.target} 条</dd>
                        </div>
                        <div>
                          <dt>今日已完成</dt>
                          <dd translate="no">{counts?.uploaded ?? '—'} 条</dd>
                        </div>
                        <div>
                          <dt>本批安排</dt>
                          <dd translate="no">{planned} 条</dd>
                        </div>
                        <div>
                          <dt>剩余名额</dt>
                          <dd translate="no">{counts?.remaining ?? '—'} 条</dd>
                        </div>
                      </dl>
                      <div className="youtube-batch-rules">
                        <span>
                          标题前缀 ·{' '}
                          <strong translate="no">{profile?.title_prefix || '无固定前缀'}</strong>
                        </span>
                        <span>
                          封面左上角标 ·{' '}
                          <ChannelBadgeText
                            label={channelBadgeLabel(
                              theater,
                              profile?.cover_badge_policy ?? 'AUTO',
                            )}
                          />
                        </span>
                        <span>四层结构化简介 · 1920×1080 满幅海报</span>
                        <span>选片 · {selectionLabel(selectionFor(frozenConfig, channel))}</span>
                      </div>
                    </section>
                  );
                }
                return (
                  <section key={channel.channel_id} className="automation-review-channel">
                    <div className="automation-review-channel-heading">
                      <h3>{channel.channel_name}</h3>
                      <StatusLabel tone="neutral">
                        本批{' '}
                        {
                          batch.members.filter((m) => m.target.channel_id === channel.channel_id)
                            .length
                        }{' '}
                        条
                      </StatusLabel>
                    </div>
                    <p>
                      {channel.account_label !== channel.channel_name && (
                        <>{channel.account_label} · </>
                      )}
                      {{ private: '私享', public: '公开', unlisted: '不公开' }[channel.visibility]}
                      {' · '}
                      {channel.audience === 'kids' ? '为儿童制作' : '非儿童制作'}
                    </p>
                    <p className="hint automation-channel-daily">
                      每日目标{channel.target} · 已上传{counts?.uploaded ?? 0} · 待核对
                      {counts?.unknown ?? 0}
                    </p>
                    {batch.selection_config && (
                      <p className="hint">
                        本批选片 · {selectionLabel(selectionFor(frozenConfig, channel))}
                      </p>
                    )}
                    {automatic && !readOnly && profile && (
                      <details className="automation-policy-snapshot">
                        <summary>本批素材规则</summary>
                        <dl>
                          <div>
                            <dt>素材模式</dt>
                            <dd>
                              {profile.material_mode
                                ? materialModeLabels[profile.material_mode]
                                : '接续原上传记录'}
                            </dd>
                          </div>
                          <div>
                            <dt>标题开头</dt>
                            <dd>{profile.title_prefix || '保留标题正文'}</dd>
                          </div>
                          <div>
                            <dt>标签规则</dt>
                            <dd>
                              目标{profile.tag_target}个 · 固定{profile.fixed_tags.length}个
                            </dd>
                          </div>
                        </dl>
                        {profile.append_template !== false && (
                          <p className="resource-description-full">
                            {profile.template || '未设置频道说明'}
                          </p>
                        )}
                        <GenerationFee
                          operations={
                            profile.material_mode === 'ai_regenerate'
                              ? ['title', 'cover']
                              : ['title']
                          }
                          compact
                        />
                      </details>
                    )}
                    {!readOnly && (
                      <NumberField
                        label="今日额外上传数量"
                        aria-label={channel.channel_name + '今日额外上传数量'}
                        hint="计入软件外上传及属于今日的历史记录。"
                        min="0"
                        max="10000"
                        step="1"
                        value={baselines[channel.channel_id] ?? String(counts?.external ?? 0)}
                        onValueChange={(value) =>
                          setBaselines((previous) => ({ ...previous, [channel.channel_id]: value }))
                        }
                      />
                    )}
                  </section>
                );
              })}
            </div>
            {!readOnly && !automatic && batch.publication_version === 1 && (
              <p className="notice" role="status">
                文案就绪{' '}
                {batch.members.filter((m) => m.job_id || m.publication?.state === 'ready').length} /{' '}
                {batch.members.length} 条。 确认后仅执行就绪成员，待处理项保留供补充和重试。
              </p>
            )}
            {!automatic &&
              state &&
              ['paused', 'attention'].includes(batch.state) &&
              batch.members.some((m) => m.publication && !m.publication_confirmed && !m.job_id) && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void state.perform(() =>
                      publicationCopy({
                        kind: 'batch_review',
                        batch: batch.id,
                        revision: batch.revision,
                      }),
                    )
                  }
                >
                  处理未准备资源
                </Button>
              )}
            {automatic && !readOnly && (
              <p className="hint automation-pipeline-summary" role="status">
                启动后逐条检查、下载、准备素材并发布。
                {continuous
                  ? youtube
                    ? '下载时遇到受限片源，从本批资源库备选中补选。'
                    : '不可用来源自动跳过并继续补选，每频道最多检查100条候选、累计预检10分钟。'
                  : '不可用资源按原选取范围补选，每个名额最多补选2次。'}
                {automation.source_access && ' 执行中连续 3 条片源访问受限时暂停，保留当前原片。'}
                {batch.pipeline &&
                  !automation.source_access &&
                  batch.pipeline.attempts.length > 0 &&
                  ` 已替换${batch.pipeline.attempts.length}个不可用候选。`}
              </p>
            )}
            {automatic && batch.pipeline && batch.pipeline.attempts.length > 0 && (
              <details className="automation-attempt-history">
                <summary>
                  {automation.source_access
                    ? `已过滤 ${batch.pipeline.attempts.length} 条 · 自动补选 ${automation.source_access.replacements} 次 · 缺额 ${progress.counts.released} 条 · 查看记录`
                    : `已跳过的资源 · ${batch.pipeline.attempts.length}次`}
                </summary>
                <ol start={(attemptPage - 1) * 20 + 1}>
                  {batch.pipeline.attempts
                    .slice((attemptPage - 1) * 20, attemptPage * 20)
                    .map(({ slot, resource, message, job }, index) => (
                      <li key={`${slot}:${resource}`}>
                        <span>
                          {(attemptPage - 1) * 20 + index + 1}. {message}
                        </span>
                        {job && openJob && (
                          <Button
                            variant="ghost"
                            onClick={() =>
                              request(() => {
                                close();
                                openJob(job);
                              })
                            }
                          >
                            查看失败任务
                          </Button>
                        )}
                      </li>
                    ))}
                </ol>
                <Pagination
                  label="资源补选记录"
                  page={attemptPage}
                  pageSize={20}
                  total={batch.pipeline.attempts.length}
                  onChange={setAttemptPage}
                />
              </details>
            )}
            <div className="automation-list-heading">
              <h3>{readOnly ? '任务清单' : '本批资源'}</h3>
              {readOnly ? (
                <div className="automation-progress-controls">
                  <Select
                    label="任务状态"
                    value={filter}
                    onValueChange={(value) => {
                      if (
                        value === 'all' ||
                        value === 'attention' ||
                        value === 'done' ||
                        value === 'processing' ||
                        value === 'unexecuted'
                      ) {
                        setFilter(value);
                        setPage(1);
                      }
                    }}
                  >
                    <option value="all">全部任务</option>
                    <option value="attention">需处理</option>
                    <option value="processing">处理中</option>
                    <option value="done">已完成</option>
                    <option value="unexecuted">{continuous ? '待开始及未补足' : '未执行'}</option>
                  </Select>
                  {retryable.length > 0 && (
                    <div className="automation-retry-toolbar" aria-label="失败任务重试">
                      <Button
                        disabled={retryBusy || !selected.length}
                        onClick={(event) => openRetry(selected, event.currentTarget)}
                      >
                        重试所选（{selected.length}）
                      </Button>
                      <Button
                        disabled={retryBusy}
                        onClick={(event) =>
                          openRetry(
                            retryable.map((member) => member.id),
                            event.currentTarget,
                          )
                        }
                      >
                        重试全部失败（{retryable.length}）
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <span className="hint">资料与目标频道已冻结 · 缩略图为资源预览</span>
              )}
            </div>
            {retryable.length > 0 && retryUnavailable && (
              <p className="notice" role="status">
                {retryUnavailable}
              </p>
            )}
            {batch.manual_retry && (
              <p className="notice" role="status">
                已安排 {batch.manual_retry.members.length} 条手动重试，按原队列串行执行。
              </p>
            )}
            <ol
              className={`automation-review-list${readOnly ? ' automation-progress-list' : ''}${readOnly && retryable.length > 0 ? ' automation-has-selection' : ''}`}
            >
              {filtered
                .slice((currentPage - 1) * 20, currentPage * 20)
                .map(({ member, job, state: memberState, message, retryPending, position }) => {
                  const eligible = retryable.some((candidate) => candidate.id === member.id);
                  const title = youtubePreview
                    ? member.resource.title
                    : job?.title || member.publication?.content.title || member.resource.title;
                  return (
                    <li key={member.id} data-state={memberState}>
                      {readOnly &&
                        retryable.length > 0 &&
                        (eligible ? (
                          <label className="automation-progress-choice">
                            <CheckboxInput
                              disabled={retryBusy}
                              checked={selected.includes(member.id)}
                              aria-label={`选择重试 ${member.resource.title}`}
                              onChange={(event) =>
                                setSelected((previous) =>
                                  event.target.checked
                                    ? [...previous, member.id]
                                    : previous.filter((id) => id !== member.id),
                                )
                              }
                            />
                          </label>
                        ) : (
                          <span aria-hidden="true" />
                        ))}
                      <AutomationThumbnail
                        job={job}
                        title={title}
                        primary={member.publication?.input.source_metadata?.thumbnail}
                        fallback={member.resource.thumbnail}
                      />
                      <div className="automation-member-content">
                        <strong>{title}</strong>
                        {!readOnly &&
                          !automatic &&
                          member.publication &&
                          (member.publication.profile.material_mode ||
                            member.publication.profile.resource_mode !== 'channel_rules') && (
                            <p className="hint">
                              {member.publication.profile.material_mode
                                ? materialModeLabels[member.publication.profile.material_mode]
                                : member.publication.input.text_policy
                                  ? '统一 AI 文字清理'
                                  : sourceModeLabels[
                                      member.publication.profile.resource_mode ?? 'channel_rules'
                                    ]}{' '}
                              ·{' '}
                              {member.publication.input.source_metadata
                                ? '原资料已读取'
                                : '原资料待读取'}
                            </p>
                          )}
                        {!readOnly && eligible && (
                          <label className="automation-retry-choice">
                            <CheckboxInput
                              disabled={retryBusy}
                              checked={selected.includes(member.id)}
                              aria-label={`选择重试 ${member.resource.title}`}
                              onChange={(event) =>
                                setSelected((previous) =>
                                  event.target.checked
                                    ? [...previous, member.id]
                                    : previous.filter((id) => id !== member.id),
                                )
                              }
                            />
                            选择重试
                          </label>
                        )}
                        <p className={readOnly ? 'automation-member-meta' : undefined}>
                          {readOnly ? (
                            <>
                              第 {position} 条 · {member.target.channel_name}
                            </>
                          ) : (
                            <>
                              {youtubePreview ? '第 ' + position + ' 条 · ' : ''}
                              {member.target.channel_name} ·{' '}
                              {automatic &&
                              !youtubePreview &&
                              member.publication?.profile.material_mode
                                ? materialModeLabels[member.publication.profile.material_mode]
                                : member.reason}
                            </>
                          )}
                          {readOnly && job?.stage && memberState !== 'done' && (
                            <span className="automation-member-step">
                              {retryPending ? '恢复步骤 · ' : ''}
                              {taskStageLabel(job)}
                            </span>
                          )}
                        </p>
                        {!readOnly && member.selection && (
                          <p className="hint">
                            目录时长 {resourceDuration(member.selection.duration_seconds)} ·{' '}
                            {!member.selection.catalog_published_at &&
                              member.selection.first_ingested_at &&
                              '上架未知，按首次入库 · '}
                            {member.selection.inherited ? '沿用全局' : '频道独立规则'}
                            {member.selection.source_lane !== member.lane &&
                              ' · 新片不足，热度补足'}
                          </p>
                        )}
                        {readOnly && memberState === 'running' && message && (
                          <p className="automation-member-running-note" role="status">
                            {message}
                          </p>
                        )}
                        {!readOnly && message && (
                          <p
                            className={
                              ['attention', 'deferred'].includes(memberState) ? 'error' : 'hint'
                            }
                            role="status"
                          >
                            {message}
                          </p>
                        )}
                        {!readOnly &&
                          (automatic ? (
                            job && openJob ? (
                              <Button
                                variant="ghost"
                                className="automation-progress-detail"
                                onClick={() =>
                                  request(() => {
                                    close();
                                    openJob(job.id);
                                  })
                                }
                              >
                                查看任务详情
                              </Button>
                            ) : null
                          ) : member.publication ? (
                            <>
                              <Button
                                disabled={busy}
                                aria-expanded={detail === member.id}
                                aria-controls={`batch-member-${member.id}`}
                                onClick={() =>
                                  request(() => setDetail(detail === member.id ? null : member.id))
                                }
                              >
                                查看本条发布文案
                              </Button>
                            </>
                          ) : (
                            <details
                              open={detail === member.id}
                              onToggle={(event) => {
                                if (event.currentTarget.open) setDetail(member.id);
                              }}
                            >
                              <summary>查看本条资料</summary>
                              <p className="resource-description-full">
                                {member.resource.description || '暂无简介'}
                              </p>
                            </details>
                          ))}
                      </div>
                      <div className="automation-member-actions">
                        {!automatic && !readOnly && member.publication && (
                          <StatusLabel
                            tone={member.publication.state === 'ready' ? 'success' : 'warning'}
                            pending={member.publication.state === 'generating'}
                          >
                            {member.publication.state === 'ready'
                              ? '文案已就绪'
                              : member.publication.state === 'unknown'
                                ? '原请求待核对'
                                : member.publication.state === 'generating'
                                  ? '正在生成'
                                  : '资料待处理'}
                          </StatusLabel>
                        )}
                        {readOnly && (
                          <StatusLabel
                            tone={
                              memberState === 'done'
                                ? 'success'
                                : ['attention', 'deferred'].includes(memberState)
                                  ? 'warning'
                                  : 'neutral'
                            }
                            pending={memberState === 'running'}
                          >
                            {
                              {
                                pending: retryPending
                                  ? '等待重试'
                                  : batch.state === 'ended'
                                    ? '未执行'
                                    : '待开始',
                                running: '正在处理',
                                queued: '已排队',
                                paused: '已暂停',
                                done: '已完成',
                                attention: job?.state === 'error' ? '失败待处理' : '待处理',
                                deferred: '等待名额或授权',
                                released: continuous ? '未补足' : '未执行',
                              }[memberState]
                            }
                          </StatusLabel>
                        )}
                        {readOnly && job && openJob && (
                          <Button
                            variant="ghost"
                            className="automation-progress-detail"
                            aria-label="查看任务详情"
                            onClick={() =>
                              request(() => {
                                close();
                                openJob(job.id);
                              })
                            }
                          >
                            任务详情 <ChevronRight size={14} aria-hidden="true" />
                          </Button>
                        )}
                        {state &&
                          job &&
                          !job.archived &&
                          !['done', 'released'].includes(member.state) &&
                          stableBatch(batch, executionBusy) &&
                          (job.state === 'error' ||
                            member.state === 'attention' ||
                            member.publication?.state === 'unknown' ||
                            !!job.publication ||
                            Object.values(job.ai_requests).some((r) => r.state === 'pending')) && (
                            <BatchPaidButton
                              job={job}
                              busy={busy}
                              open={() => setPaidMember(member.id)}
                            />
                          )}
                        {member.upload_recovery && (
                          <p className="hint">
                            {member.upload_recovery === 'bound_video'
                              ? '已绑定原视频，仅补做剩余发布步骤。'
                              : '旧上传关联已解除，需在原批次重新批准上传。'}
                          </p>
                        )}
                        {eligible && (
                          <Button
                            disabled={retryBusy}
                            aria-label={`重试 ${member.resource.title}`}
                            onClick={(event) => openRetry([member.id], event.currentTarget)}
                          >
                            重试此任务
                          </Button>
                        )}
                      </div>
                      {readOnly && memberState !== 'running' && message && (
                        <p
                          className={`automation-progress-reason${['attention', 'deferred'].includes(memberState) ? ' error' : ' hint'}`}
                          role="status"
                        >
                          {memberState === 'attention' && job?.state === 'error'
                            ? '上次执行失败 · '
                            : ''}
                          {message}
                        </p>
                      )}
                      {!readOnly &&
                        !automatic &&
                        detail === member.id &&
                        state &&
                        member.publication && (
                          <div
                            className="automation-member-editor"
                            id={`batch-member-${member.id}`}
                          >
                            <PublicationBatchCopy
                              batch={batch}
                              member={member.id}
                              value={member.publication}
                              state={state}
                              readOnly={
                                readOnly ||
                                countdown ||
                                !!member.publication_confirmed ||
                                !!member.job_id
                              }
                              reportDirty={setCopyDirty}
                            />
                          </div>
                        )}
                    </li>
                  );
                })}
            </ol>
            {filtered.length === 0 && (
              <p className="hint automation-progress-empty">当前没有符合条件的任务。</p>
            )}
            <Pagination
              label="批次资源"
              page={currentPage}
              pageSize={20}
              total={filtered.length}
              onChange={(value) =>
                request(() => {
                  setDetail(null);
                  setPage(value);
                })
              }
            />
            {!readOnly && !youtubePreview && (
              <fieldset className="automation-confirmations">
                <legend>启动前确认</legend>
                <div className="automation-confirmation-options">
                  <label>
                    <CheckboxInput
                      checked={acknowledged}
                      onChange={(event) => setAcknowledged(event.target.checked)}
                    />
                    已核对各频道今日额外上传数量及历史待核对记录
                  </label>
                  <label>
                    <CheckboxInput
                      checked={rights}
                      onChange={(event) => setRights(event.target.checked)}
                    />
                    确认具备本批内容的发布授权
                  </label>
                  <label>
                    <CheckboxInput
                      checked={reviewed}
                      onChange={(event) => setReviewed(event.target.checked)}
                    />
                    {automatic
                      ? '已核对以上规则与设置，确认自动处理并发布'
                      : '已核对本批剧名、简介、海报及目标频道和发布设置'}
                  </label>
                </div>
              </fieldset>
            )}
          </>
        )}
      </ConfirmationDialog>
      {state &&
        paidMember &&
        stableBatch(batch, executionBusy) &&
        (() => {
          const member = batch.members.find((m) => m.id === paidMember);
          const job = jobs.find((j) => j.id === member?.job_id);
          return (
            member &&
            job &&
            !job.archived &&
            !['done', 'released'].includes(member.state) && (
              <BatchPaidDecision
                key={member.id}
                batch={batch}
                member={member}
                job={job}
                state={state}
                close={() => setPaidMember(undefined)}
              />
            )
          );
        })()}
      {retryIds && (
        <AutomationRetryDialog
          batch={batch}
          revision={retryRevision.current}
          members={retryIds}
          jobs={jobs}
          busy={busy}
          error={shownError || ''}
          returnFocus={retryTrigger.current}
          cancel={() => setRetryIds(null)}
          confirm={() =>
            void execute({
              kind: 'retry',
              id: batch.id,
              revision: retryRevision.current,
              members: retryIds,
            }).then((ok) => {
              if (ok) {
                setSelected((previous) => previous.filter((id) => !retryIds.includes(id)));
                setRetryIds(null);
              }
            })
          }
        />
      )}
    </>
  );
}
