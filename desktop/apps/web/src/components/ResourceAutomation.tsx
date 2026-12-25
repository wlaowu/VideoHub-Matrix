import { SourceNetworkButton } from './SourceNetwork';
import { useSourceVerification } from './SourceVerification';
import { activeBoundChannel } from '../domain/channel-binding';
import {
  channelAudience,
  channelBadgeLabel,
  channelGenre,
  channelPublicationPolicy,
  channelStrategy,
  channelVisibility,
} from '../domain/channel-strategy';
import { useTaskPublicationConfiguration } from '../hooks/useTaskPublicationConfiguration';
import { ChannelBadgeText } from './ChannelBadgeText';
import { useEffect, useRef, useState } from 'react';
import {
  Clock3,
  History,
  Hand,
  Play,
  Settings2,
  Pause,
  RotateCcw,
  Sparkles,
  CircleAlert,
  Radio,
  ChevronDown,
} from 'lucide-react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import type {
  AutomationCommand,
  AutomationPreparation,
  AutomationSelectionPolicy,
} from '../../../../contracts/resource-automation';
import type { PublisherState } from '../hooks/usePublisher';
import { resourceAutomation } from '../api/resource-automation';
import { publisherApi, publisherError } from '../api/publisher';
import {
  automationBatchProgress,
  automationIssueLabel,
  recoveryWaitText,
} from '../domain/automation-member';
import { Button, ConfirmationDialog, StatusLabel, type StatusTone } from './ui';
import { SelectionArtwork } from './SelectionArtwork';
import { JobActivity } from './JobActivity';
import {
  defaultSelectionPolicy,
  batchSelectionConfig,
  selectionFor,
  selectionSummary,
  selectionLabel,
  selectionParts,
} from '../domain/automation-selection';
import { AutomationBatchDialog, AutomationWorkflowSteps } from './AutomationBatchDialog';
import '../styles/automation.css';

const names = {
  preview: '待确认',
  countdown: '准备启动',
  running: '正在处理',
  paused: '已暂停',
  attention: '待处理',
  completed: '已完成',
  ended: '已结束',
};

function SelectionMix({ policy }: { policy: AutomationSelectionPolicy }) {
  const { hot, fresh, duration } = selectionParts(policy);
  return (
    <span className="automation-strategy-rule selection-mix">
      <span>
        热度 <b>{hot}%</b>
      </span>
      <span className="sr-only"> / </span>
      <span className="selection-mix-bar" aria-hidden="true">
        <span style={{ flexGrow: hot }} />
        <span style={{ flexGrow: fresh }} />
      </span>
      <span>
        新片 <b>{fresh}%</b>
      </span>
      <span className="sr-only"> · </span>
      <span className="selection-duration">
        <Clock3 size={13} aria-hidden="true" />
        {duration}
      </span>
    </span>
  );
}

export function ResourceAutomation({
  snapshot,
  state,
  workspace = false,
  hideReview = false,
  openChannels,
  initialAutomatic = false,
  openJob,
}: {
  snapshot: PublisherSnapshot;
  state: PublisherState;
  workspace?: boolean;
  hideReview?: boolean;
  openChannels?: () => void;
  initialAutomatic?: boolean;
  openJob?: (id: string) => void;
}) {
  const automation = snapshot.automation;
  const verification = useSourceVerification();
  const verify = verification({ batch: automation?.batch?.id });
  const youtube = snapshot.account.workspace_provider === 'youtube';
  const bound = activeBoundChannel(snapshot.settings);
  const strategy = channelStrategy(snapshot);
  const channelPublication = useTaskPublicationConfiguration(
    JSON.stringify([snapshot.account.session_scope, bound?.id, strategy.theater]),
    youtube && !!bound && !workspace,
  );
  const [mode, setMode] = useState<'manual' | 'automatic'>(
    automation?.batch || initialAutomatic ? 'automatic' : 'manual',
  );
  useEffect(() => {
    if (automation?.batch?.id) setMode('automatic');
  }, [automation?.batch?.id]);
  const [reviewOpen, setReviewOpen] = useState(false);
  useEffect(() => {
    if (!youtube || !initialAutomatic || hideReview || automation?.batch?.state !== 'preview')
      return;
    setMode('automatic');
    setReviewOpen(true);
  }, [youtube, initialAutomatic, hideReview, automation?.batch?.id, automation?.batch?.state]);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const prepareButton = useRef<HTMLButtonElement>(null);
  const restorePrepareFocus = useRef(false);
  useEffect(() => {
    const button = prepareButton.current;
    if (restorePrepareFocus.current && !reviewOpen && button && !button.disabled) {
      restorePrepareFocus.current = false;
      button.focus({ preventScroll: true });
    }
  }, [automation?.batch?.state, reviewOpen, state.busy]);
  const [endOpen, setEndOpen] = useState(false);
  const [error, setError] = useState('');
  const [preparationFailed, setPreparationFailed] = useState(false);
  const [request, setRequest] = useState<string | null>(null);
  const [copyProgress, setCopyProgress] = useState<{
    ready: number;
    total: number;
    attention: number;
  } | null>(null);
  const [progressError, setProgressError] = useState('');
  const [preparationProgress, setPreparationProgress] = useState<AutomationPreparation | null>(
    null,
  );
  const [cancelling, setCancelling] = useState(false);
  const preparationRequest = request ?? automation?.preparation_request ?? null;
  const progressCapable = snapshot.workspace_features.includes(
    'automation_preparation_progress_v1',
  );
  const pipelineCapable =
    snapshot.workspace_features.includes('automation_pipeline_v2') ||
    snapshot.workspace_features.includes('automation_pipeline_v3');
  const mounted = useRef(true);
  const cancelledRequest = useRef<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setCopyProgress(null);
    setProgressError('');
    setPreparationProgress(null);
    setCancelling(false);
    if (!preparationRequest) return;
    let active = true;
    let reading = false;
    const read = async () => {
      if (reading || document.visibilityState !== 'visible') return;
      reading = true;
      try {
        let batch;
        if (progressCapable && snapshot.account.session_scope) {
          const value = await resourceAutomation({
            kind: 'preparation_progress',
            request: preparationRequest,
            scope: snapshot.account.session_scope,
          });
          if (!active) return;
          if (
            value.preparation_progress &&
            value.preparation_progress.request !== preparationRequest
          )
            return;
          setProgressError('');
          setPreparationProgress(value.preparation_progress ?? null);
          batch = value.automation.batch;
        } else {
          const value = await publisherApi.snapshot();
          if (value.account.session_scope !== snapshot.account.session_scope) return;
          batch = value.automation?.batch;
        }
        if (active && batch?.request_id === preparationRequest && batch.publication_version === 1) {
          setProgressError('');
          setCopyProgress({
            ready: batch.members.filter((m) => m.job_id || m.publication?.state === 'ready').length,
            total: batch.members.length,
            attention: batch.members.filter((m) =>
              ['attention', 'unknown'].includes(m.publication?.state ?? ''),
            ).length,
          });
        }
      } catch (cause) {
        if (active) setProgressError(publisherError(cause));
      } finally {
        reading = false;
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [preparationRequest, progressCapable, snapshot.account.session_scope]);
  const batch = automation?.batch;
  const execute = async (command: AutomationCommand) => {
    setPreparationFailed(false);
    if (
      state.readError &&
      command.kind !== 'cancel_preparation' &&
      !(command.kind === 'control' && command.action === 'pause')
    ) {
      setError('请先重新读取批次状态。');
      return false;
    }
    setError('');
    const result = await state.perform(async () => {
      try {
        return await resourceAutomation(command);
      } catch (cause) {
        if (mounted.current) {
          setError(publisherError(cause));
          setPreparationFailed(command.kind === 'prepare');
        }
        throw cause;
      }
    });
    return result.ok;
  };
  if (!automation || !snapshot.workspace_features.includes('resource_automation_v1')) return null;
  const prerequisite = !bound ? '请先绑定 YouTube 频道' : '';
  const active = !!batch && !['completed', 'ended'].includes(batch.state);
  const isExpanded = workspace || mode === 'automatic' || active;
  const isManualIdle = !isExpanded;
  const shownConfig = active && batch ? batchSelectionConfig(batch) : automation.config;
  const frozen = active ? shownConfig.channels[0] : undefined;
  const shownChannel = frozen?.channel_name || bound?.name;
  const shownTheater = frozen?.theater ?? (active ? batch?.theater : undefined) ?? strategy.theater;
  const frozenProfile =
    frozen &&
    batch?.members.find(
      (member) => member.target.channel_id === frozen.channel_id && member.publication,
    )?.publication?.profile;
  const liveProfile =
    channelPublication.settings && bound
      ? channelPublicationPolicy(channelPublication.settings, shownTheater, bound.id)
      : null;
  const shownBadge = active ? (frozenProfile?.cover_badge_policy ?? 'AUTO') : liveProfile?.badge;
  const shownPrefix = active ? frozenProfile?.title_prefix : liveProfile?.prefix;
  const copyPolicy = (
    <>
      {shownPrefix ? (
        <span className="automation-rule-item is-prefix" translate="no">
          <span className="automation-rule-key">前缀：</span>
          <strong className="automation-rule-value is-mono" title={shownPrefix}>
            {shownPrefix}
          </strong>
        </span>
      ) : (
        !isManualIdle &&
        (active ? frozenProfile : liveProfile) && (
          <span className="automation-rule-item">
            <span className="automation-rule-key">前缀：</span>
            <span className="automation-rule-value is-muted">无</span>
          </span>
        )
      )}
      {shownBadge ? (
        <span className="automation-rule-item">
          <span className="automation-rule-key">角标：</span>
          <strong className="automation-rule-value">
            <ChannelBadgeText label={channelBadgeLabel(shownTheater, shownBadge, true)} />
          </strong>
        </span>
      ) : (
        <span className="automation-rule-item">
          <span className="automation-rule-key">角标：</span>
          <span className="automation-rule-value is-muted">
            {channelPublication.error ? '读取失败' : '读取中…'}
          </span>
        </span>
      )}
    </>
  );
  const shownAudience = frozen?.audience || strategy.audience;
  const shownSelection = frozen ? selectionFor(shownConfig, frozen) : strategy.selection;
  if (workspace && !active) return null;
  const preparing = !!request || automation.preparing;
  const progress = batch
    ? automationBatchProgress(batch, snapshot.jobs, snapshot.background_work.tasks, !!verify)
    : null;
  const currentTask = progress?.current;
  const currentJob = currentTask?.job;
  const pausing = progress?.pausing;
  const attentionMembers =
    progress?.members.filter(({ state }) => ['attention', 'deferred', 'paused'].includes(state)) ??
    [];
  const issueGroups = new Map<
    string,
    { message: string; label: string; tone: StatusTone; members: typeof attentionMembers }
  >();
  for (const view of attentionMembers) {
    const message = view.message || '本条资料需要核对，请打开本批清单查看。';
    const tone =
      view.state === 'paused' ? 'neutral' : view.state === 'deferred' ? 'warning' : 'error';
    const label =
      tone === 'neutral'
        ? '已暂停'
        : tone === 'warning'
          ? '等待名额或授权'
          : automationIssueLabel(view.job);
    const key = `${tone}:${label}:${message}`;
    const group = issueGroups.get(key) ?? { message, label, tone, members: [] };
    group.members.push(view);
    issueGroups.set(key, group);
  }
  const preparationLabels = {
    checking: '核对频道与发布配置',
    catalog: '筛选本批资源',
    source_check: '检查片源访问',
    metadata: pipelineCapable ? '整理本批资源' : '读取原视频资料',
    materials: pipelineCapable ? '保存本批处理规则' : '准备发布素材',
    finalizing: '保存本批清单',
  };
  const preparationStage = preparationProgress
    ? preparationLabels[preparationProgress.stage]
    : '读取资源与核对发布条件';
  const preparationDescriptions = {
    checking: '核对参与频道、每日目标及已保存的选片规则。',
    catalog:
      youtube && snapshot.workspace_features.includes('automation_pipeline_v3')
        ? '先按频道规则选片，再检查来源是否要求人机验证。'
        : '正在按频道类型、时长和选片规则筛选。',
    source_check: preparationProgress?.screening?.high_restriction
      ? '上一轮受限比例达到 90%，已保留通过项，继续补选。'
      : '跳过受限片源，继续补选。已通过的片源会保留。',
    metadata: pipelineCapable
      ? '整理候选资源及对应频道，生成本批清单。'
      : '读取当前视频的原始资料，核对所需素材。',
    materials: pipelineCapable
      ? '为本批资源保存素材模式与发布设置。'
      : '按频道配置准备发布素材，保留每条处理结果。',
    finalizing: '保存本批清单，完成后进入发布设置确认。',
  };
  const prepare = async (trigger: HTMLButtonElement) => {
    if (youtube && prerequisite) {
      setPreparationFailed(false);
      setError(prerequisite);
      return;
    }
    const pipelineVersion = snapshot.workspace_features.includes('automation_pipeline_v3')
      ? 3
      : snapshot.workspace_features.includes('automation_pipeline_v2')
        ? 2
        : undefined;
    const id = crypto.randomUUID();
    reviewTrigger.current = trigger;
    setCancelling(false);
    setRequest(id);
    const ok = await execute({
      kind: 'prepare',
      ...(pipelineVersion ? { pipeline_version: pipelineVersion } : {}),
      request: id,
      scope: snapshot.account.session_scope ?? '',
    });
    if (mounted.current) {
      setRequest(null);
      if (ok && cancelledRequest.current !== id) setReviewOpen(true);
    }
  };
  const control = (action: 'pause' | 'resume' | 'end') => {
    if (batch) return execute({ kind: 'control', id: batch.id, revision: batch.revision, action });
    return Promise.resolve(false);
  };
  const previousBatch = youtube && !workspace && batch && !active;
  return (
    <section
      className={`resource-automation${isExpanded ? ' is-expanded' : ' is-compact'}`}
      aria-label="资源自动处理"
    >
      <div className={`automation-work-surface${isManualIdle ? ' is-compact' : ''}`}>
        {!workspace && (
          <div
            className={`automation-mode-row${isManualIdle ? ' is-manual-idle' : ' is-automatic'}`}
          >
            {youtube ? (
              (isManualIdle ? bound : shownChannel) ? (
                <div
                  className="automation-strategy-summary is-channel-policy"
                  role="group"
                  aria-label={active ? '本批冻结规则' : '当前频道生效规则'}
                  aria-live="polite"
                >
                  <span className="automation-rule-set is-identity">
                    <span className="automation-channel-lead">
                      <span className="automation-channel-anchor" translate="no">
                        <i className="automation-live-dot" aria-hidden="true" />
                        <span className="automation-channel-name" title={shownChannel}>
                          {isManualIdle ? bound!.name : shownChannel}
                        </span>
                      </span>
                      <span className="automation-theater-tag">
                        {shownTheater === 'en' ? '英文剧场' : '中文剧场（繁體）'}
                      </span>
                    </span>
                    <span className="automation-rule-item is-quota">
                      <span className="automation-rule-key">每日</span>{' '}
                      <strong className="automation-rule-value">
                        {isManualIdle ? strategy.target : (frozen?.target ?? strategy.target)}
                      </strong>{' '}
                      <span className="automation-rule-key">条</span>
                    </span>
                  </span>
                  <span className="automation-rule-set is-branding">{copyPolicy}</span>
                  <span className="automation-rule-set is-extended">
                    <span className="automation-rule-item">
                      <span className="automation-rule-key">权限：</span>
                      <strong className="automation-rule-value">
                        {channelVisibility[frozen?.visibility ?? strategy.visibility]} ·{' '}
                        {channelAudience[shownAudience]}
                      </strong>
                    </span>
                    <span className="automation-rule-item">
                      <span className="automation-rule-key">类型：</span>
                      <strong className="automation-rule-value">
                        {channelGenre[(frozen ? frozen.genre : strategy.genre) ?? 'all']}
                      </strong>
                    </span>
                  </span>
                  <span className="automation-rule-set is-extended is-selection">
                    <span className={isManualIdle ? 'automation-rule-key' : 'sr-only'}>选片：</span>
                    <SelectionMix policy={shownSelection} />
                  </span>
                </div>
              ) : (
                <div
                  className="automation-strategy-summary"
                  role="group"
                  aria-label="当前频道生效规则"
                  aria-live="polite"
                >
                  <span className="automation-unbound-note">
                    <i className="automation-live-dot is-warn" aria-hidden="true" />
                    请先绑定 YouTube 频道
                  </span>
                </div>
              )
            ) : (
              <div className="automation-strategy-summary">
                <span className="automation-rule-item">
                  <strong className="automation-rule-value">{shownConfig.channels.length}</strong>{' '}
                  <span className="automation-rule-key">个参与频道</span>
                </span>
                {isExpanded && (
                  <span className="automation-rule-item is-selection">
                    <span className="automation-rule-key">选片：</span>
                    <strong className="automation-rule-value automation-strategy-rule">
                      {selectionSummary(
                        shownConfig.channels.length
                          ? shownConfig.channels.map((channel) =>
                              selectionFor(shownConfig, channel),
                            )
                          : [shownConfig.selection_defaults ?? defaultSelectionPolicy],
                      )}
                    </strong>
                  </span>
                )}
              </div>
            )}
            <div className="automation-mode-trailing">
              {openChannels &&
                (youtube && !bound && isManualIdle ? (
                  <Button variant="ghost" className="automation-bind-btn" onClick={openChannels}>
                    去绑定
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    className="automation-rule-shortcut"
                    title="修改频道规则"
                    disabled={state.busy || (youtube && active)}
                    onClick={openChannels}
                  >
                    <Settings2 size={13.5} aria-hidden="true" />
                    <span className="automation-rule-shortcut-label">修改频道规则</span>
                  </Button>
                ))}
              <div className="automation-mode" role="group" aria-label="资源处理模式">
                <Button
                  variant="ghost"
                  aria-pressed={mode === 'manual'}
                  onClick={() => setMode('manual')}
                >
                  <Hand size={13.5} aria-hidden="true" />
                  手动操作
                </Button>
                <Button
                  variant="ghost"
                  aria-pressed={mode === 'automatic'}
                  onClick={() => setMode('automatic')}
                >
                  <Sparkles size={13.5} aria-hidden="true" />
                  自动处理
                </Button>
              </div>
            </div>
          </div>
        )}
        {isExpanded && (
          <>
            <div className="automation-batch-bar">
              <div className="automation-panel-heading">
                <div className="automation-heading-lead">
                  <span className="automation-heading-icon" aria-hidden="true">
                    {previousBatch ? <History size={15} /> : <Sparkles size={14} />}
                  </span>
                  <strong>
                    {active ? '当前自动批次' : batch ? '上次自动批次' : '自动选片与发布'}
                  </strong>
                  {active && progress && !workspace && (
                    <span className="automation-batch-meta">
                      本批共 {progress.counts.total} 条片源 · 按冻结规则顺序执行
                    </span>
                  )}
                  {workspace &&
                    (youtube && shownChannel ? (
                      <div
                        className="automation-strategy-summary"
                        role="group"
                        aria-label={active ? '本批冻结规则' : '当前频道生效规则'}
                        aria-live="polite"
                      >
                        <span className="automation-channel-anchor" translate="no">
                          <i className="automation-live-dot" aria-hidden="true" />
                          <span className="automation-channel-name">{shownChannel}</span>
                        </span>
                        <span className="automation-theater-tag">
                          {shownTheater === 'en' ? '英文剧场' : '中文剧场（繁體）'}
                        </span>
                        {copyPolicy}
                        <span className="automation-rule-item">
                          <span className="automation-rule-key">每日</span>{' '}
                          <strong className="automation-rule-value">
                            {frozen?.target ?? strategy.target}
                          </strong>{' '}
                          <span className="automation-rule-key">条</span>
                        </span>
                        <span className="automation-rule-item">
                          {channelVisibility[frozen?.visibility ?? strategy.visibility]} ·{' '}
                          {channelAudience[shownAudience]}
                        </span>
                        <span className="automation-rule-item">
                          {channelGenre[(frozen ? frozen.genre : strategy.genre) ?? 'all']}
                        </span>
                        <span className="automation-strategy-rule">
                          {selectionLabel(shownSelection)}
                        </span>
                      </div>
                    ) : (
                      <div className="automation-strategy-summary">
                        <span className="automation-rule-item">
                          {shownConfig.channels.length} 个参与频道
                        </span>
                      </div>
                    ))}
                  {batch && !active && progress ? (
                    <span className="automation-inline-note" role="status">
                      <span>{names[batch.state]}</span>
                      <span className="automation-batch-finished">
                        完成{' '}
                        <strong>
                          {progress.counts.done} / {progress.counts.total}
                        </strong>{' '}
                        条
                      </span>
                      {automation.source_access && batch.pipeline?.attempts.length ? (
                        <span>
                          已过滤 {batch.pipeline.attempts.length} 条 · 自动补选{' '}
                          {automation.source_access.replacements} 次 · 缺额{' '}
                          {progress.counts.released} 条
                        </span>
                      ) : null}
                      {progress.counts.attention > 0 && (
                        <span className="automation-batch-attention">
                          <CircleAlert size={13} aria-hidden="true" />
                          {progress.counts.attention} 条待处理
                        </span>
                      )}
                    </span>
                  ) : (
                    !active && (
                      <span className="automation-workflow-note">
                        {youtube
                          ? '准备清单后可核对本批资源与发布设置。'
                          : shownConfig.channels.length
                            ? snapshot.workspace_features.includes('automation_pipeline_v2')
                              ? '核对并启动本批后，逐条完成检查、下载、准备素材与发布。'
                              : '自动选片后逐频道执行，每条资源完成下载和上传，再接续下一条。'
                            : '先配置参与频道与每日目标，再准备本批清单。'}
                        {!youtube &&
                          snapshot.workspace_features.includes('publisher_material_modes_v1') &&
                          ' AI识别和生成按平台价目计费。'}
                      </span>
                    )
                  )}
                </div>
                <div className="automation-actions">
                  {!active && (
                    <Button
                      ref={prepareButton}
                      variant="primary"
                      disabled={
                        state.busy ||
                        preparing ||
                        (youtube ? !bound : !automation.config.channels.length)
                      }
                      onClick={(event) => void prepare(event.currentTarget)}
                    >
                      <Play size={14} aria-hidden="true" />
                      准备本批清单
                    </Button>
                  )}
                  {batch && batch.state !== 'countdown' && (
                    <Button
                      disabled={state.busy}
                      onClick={(event) => {
                        reviewTrigger.current = event.currentTarget;
                        setReviewOpen(true);
                      }}
                    >
                      {batch.state === 'preview'
                        ? '核对本批清单'
                        : previousBatch
                          ? '查看上批进度'
                          : '查看本批进度'}
                    </Button>
                  )}
                  {batch &&
                    !state.readFormatError &&
                    ['running', 'countdown'].includes(batch.state) && (
                      <Button disabled={state.busy} onClick={() => void control('pause')}>
                        <Pause size={14} aria-hidden="true" />
                        暂停自动处理
                      </Button>
                    )}
                  {batch && ['paused', 'attention'].includes(batch.state) && (
                    <Button
                      variant="primary"
                      disabled={state.busy || !!state.readError || state.backgroundWork?.tasks}
                      onClick={verify ?? (() => void control('resume'))}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      {verify ? '验证来源访问' : '继续原批次'}
                    </Button>
                  )}
                  {active && (
                    <Button
                      className="automation-end-btn"
                      disabled={state.busy || !!state.readError || state.backgroundWork?.tasks}
                      variant="ghost"
                      onClick={() => setEndOpen(true)}
                    >
                      结束本批
                    </Button>
                  )}
                </div>
              </div>
            </div>
            {error && (
              <p role="alert" className="error automation-inline-error">
                {error}
                {youtube && preparationFailed && !preparing && (
                  <SourceNetworkButton snapshot={snapshot} disabled={!!state.readError} />
                )}
                {youtube && openChannels && prerequisite && error === prerequisite && (
                  <Button onClick={openChannels}>{bound ? '去设置' : '去绑定'}</Button>
                )}
              </p>
            )}
            {batch && active && state.readError && (
              <p className="automation-run-message" role="status">
                批次进度暂时无法更新，请重试读取状态后核对结果。
              </p>
            )}
            {batch && active && progress && !state.readError && (
              <div className="automation-run-summary">
                <div className="automation-telemetry-bar">
                  <div className="automation-telemetry-status">
                    <StatusLabel
                      tone={batch.state === 'attention' ? 'warning' : 'neutral'}
                      pending={
                        Boolean(pausing) || batch.state === 'running' || batch.state === 'countdown'
                      }
                    >
                      {pausing ? '正在暂停' : names[batch.state]}
                    </StatusLabel>
                  </div>
                  <dl className="automation-summary-counts">
                    <div>
                      <dt>已完成</dt>
                      <dd>
                        {progress.counts.done} / {progress.counts.total}
                      </dd>
                    </div>
                    <div data-tone={progress.counts.attention > 0 ? 'warning' : undefined}>
                      <dt>待处理</dt>
                      <dd>{progress.counts.attention}</dd>
                    </div>
                    <div>
                      <dt>待开始</dt>
                      <dd>{progress.counts.pending}</dd>
                    </div>
                    <div data-tone={progress.counts.processing > 0 ? 'active' : undefined}>
                      <dt>处理中</dt>
                      <dd>{progress.counts.processing}</dd>
                    </div>
                    {progress.counts.released > 0 && (
                      <div>
                        <dt>已释放</dt>
                        <dd>{progress.counts.released}</dd>
                      </div>
                    )}
                  </dl>
                </div>
                {automation.source_access && batch.pipeline?.attempts.length ? (
                  <p className="automation-run-message" role="status">
                    已过滤 {batch.pipeline.attempts.length} 条 · 自动补选{' '}
                    {automation.source_access.replacements} 次 · 缺额 {progress.counts.released} 条
                    {batch.state === 'running' && currentTask && automation.source_access.streak > 0
                      ? ` · 连续受限 ${automation.source_access.streak} 条`
                      : ''}
                  </p>
                ) : null}
                {(pausing || !currentTask) && (
                  <p className="automation-run-message">
                    {automation.recovery_wait && batch.state === 'running'
                      ? recoveryWaitText(automation.recovery_wait)
                      : progress.message}
                  </p>
                )}
                {currentTask && (
                  <section className="automation-current-task" aria-label="当前自动任务">
                    <header className="automation-current-heading">
                      <div
                        className="automation-current-position"
                        role="group"
                        aria-label={`本批第${currentTask.position}条，共${progress.counts.total}条`}
                      >
                        <span>本批序号</span>
                        <strong>
                          {String(currentTask.position).padStart(2, '0')}
                          <small> / {progress.counts.total}</small>
                        </strong>
                      </div>
                      <div className="automation-current-context">
                        <div className="automation-current-channel">
                          <Radio size={16} aria-hidden="true" />
                          <span>当前频道</span>
                          <strong>{currentTask.member.target.channel_name}</strong>
                          <span className="automation-channel-position">
                            频道内第 {currentTask.channelPosition} / {currentTask.channelTotal} 条
                          </span>
                        </div>
                        <h3>{currentTask.member.resource.title}</h3>
                      </div>
                    </header>
                    {currentJob ? (
                      <JobActivity job={currentJob} compact presentation="summary" />
                    ) : (
                      <p className="hint">正在读取当前任务进度…</p>
                    )}
                  </section>
                )}
                {attentionMembers.length > 0 && (
                  <details
                    className="automation-issues"
                    data-tone={
                      attentionMembers.some(({ state }) => state === 'attention')
                        ? 'error'
                        : 'neutral'
                    }
                  >
                    <summary className="automation-issue-summary">
                      <CircleAlert size={17} aria-hidden="true" />
                      <strong>{attentionMembers.length} 条待处理资源</strong>
                      <span className="automation-issue-toggle">
                        {issueGroups.size} 类原因
                        <ChevronDown size={16} aria-hidden="true" />
                      </span>
                    </summary>
                    <div className="automation-issue-groups">
                      {[...issueGroups].map(([key, { message, label, tone, members }]) => (
                        <section key={key} data-tone={tone}>
                          <header className="automation-issue-heading">
                            <StatusLabel tone={tone}>{label}</StatusLabel>
                            <span>{members.length} 条资源</span>
                          </header>
                          <p className="automation-issue-reason">{message}</p>
                          <ul>
                            {members.slice(0, 5).map(({ member, position }) => (
                              <li key={member.id}>
                                <span className="automation-issue-number">
                                  #{String(position).padStart(2, '0')}
                                </span>
                                <span className="automation-issue-channel">
                                  {member.target.channel_name}
                                </span>
                                <strong>{member.resource.title}</strong>
                              </li>
                            ))}
                          </ul>
                          {members.length > 5 && (
                            <p className="hint">
                              另有 {members.length - 5} 条同类资源，可在全部处理明细中查看。
                            </p>
                          )}
                        </section>
                      ))}
                      <Button variant="ghost" onClick={() => setReviewOpen(true)}>
                        查看全部处理明细
                      </Button>
                    </div>
                  </details>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {!hideReview && ((reviewOpen && batch) || batch?.state === 'countdown') && (
        <AutomationBatchDialog
          key={batch.id + (batch.state === 'countdown' ? '-countdown' : '')}
          automation={automation}
          openJob={openJob}
          jobs={snapshot.jobs}
          retrySupported={snapshot.workspace_features.includes('automation_retry_v1')}
          endedRetrySupported={snapshot.workspace_features.includes('automation_ended_retry_v1')}
          executionBusy={!!state.readError || !!state.backgroundWork?.tasks}
          state={state}
          busy={state.busy}
          error={error}
          execute={execute}
          close={() => {
            restorePrepareFocus.current =
              !!reviewTrigger.current && !reviewTrigger.current.isConnected;
            setReviewOpen(false);
          }}
          returnFocus={reviewTrigger.current}
        />
      )}
      {preparing && (
        <ConfirmationDialog
          title="准备本批资源"
          className="automation-preparation-dialog"
          icon={<Sparkles size={20} aria-hidden="true" />}
          busy={cancelling}
          extraActions={
            youtube &&
            preparationProgress?.stage === 'source_check' && (
              <SourceNetworkButton snapshot={snapshot} disabled={cancelling || !!state.readError} />
            )
          }
          cancelLabel={cancelling ? '正在取消…' : '取消准备'}
          cancel={() => {
            const currentRequest = preparationRequest;
            if (currentRequest && !cancelling) {
              setCancelling(true);
              cancelledRequest.current = currentRequest;
              void resourceAutomation({
                kind: 'cancel_preparation',
                request: currentRequest,
              }).catch((cause: unknown) => {
                if (mounted.current && cancelledRequest.current === currentRequest) {
                  cancelledRequest.current = null;
                  setCancelling(false);
                  setError(publisherError(cause));
                }
              });
            }
          }}
        >
          {pipelineCapable && <AutomationWorkflowSteps current="prepare" />}
          <div className="automation-preparation-summary">
            <strong role="status">{cancelling ? '正在安全取消本次准备' : preparationStage}</strong>
            <p>
              {cancelling
                ? '正在停止筛选，释放尚未执行的资源预留。'
                : preparationProgress
                  ? preparationDescriptions[preparationProgress.stage]
                  : '正在读取准备进展，请稍候。'}
            </p>
            {preparationProgress && preparationProgress.total === null && (
              <div className="automation-preparation-catalog">
                <div>
                  <span>已找到的候选资源</span>
                  <strong>
                    {preparationProgress.catalog_count.toLocaleString('zh-CN')}
                    <small>条</small>
                  </strong>
                </div>
                <span>目录读取 {preparationProgress.catalog_pages} 次</span>
              </div>
            )}
            <SelectionArtwork />
          </div>
          {preparationProgress && preparationProgress.total !== null && (
            <div className="automation-preparation-detail">
              {preparationProgress.resource && (
                <div className="automation-preparation-current">
                  <span>
                    {preparationProgress.channel || '当前资源'}
                    {preparationProgress.screening?.probe_seconds
                      ? ` · 本条最多等待 ${preparationProgress.screening.probe_seconds} 秒`
                      : ''}
                  </span>
                  <strong>{preparationProgress.resource}</strong>
                </div>
              )}

              <div className="automation-preparation-count">
                <span>
                  {preparationProgress.screening?.round && (
                    <>
                      第 {preparationProgress.screening.round} 轮 · 已检查{' '}
                      {preparationProgress.processed + preparationProgress.screening.skipped} 条
                      ·{' '}
                    </>
                  )}
                  {preparationProgress.stage === 'source_check' ? '已通过预检' : '本阶段已处理'}
                </span>
                <strong>
                  {preparationProgress.processed} / {preparationProgress.total} 条
                </strong>
                {preparationProgress.total > 0 && (
                  <progress
                    aria-label={`${preparationStage}进度`}
                    value={preparationProgress.processed}
                    max={preparationProgress.total}
                  />
                )}
              </div>
              {preparationProgress.screening ? (
                <div className="automation-screening-counts" aria-live="polite">
                  <span>已跳过 {preparationProgress.screening.skipped} 条</span>
                  <span>其中人机验证 {preparationProgress.screening.challenged} 条</span>
                  <span>拒绝访问 {preparationProgress.screening.denied} 条</span>
                  {preparationProgress.screening.timed_out ? (
                    <span>超时 {preparationProgress.screening.timed_out} 条</span>
                  ) : null}
                  {preparationProgress.screening.consecutive_blocked ? (
                    <span>
                      连续受限 {preparationProgress.screening.consecutive_blocked} / 100 条
                    </span>
                  ) : null}
                </div>
              ) : (
                <span className="hint">目录读取 {preparationProgress.catalog_pages} 次</span>
              )}
            </div>
          )}
          {copyProgress && !pipelineCapable && (
            <p role="status">
              发布文案就绪 {copyProgress.ready} / {copyProgress.total} 条 · 待处理{' '}
              {copyProgress.attention} 条
            </p>
          )}
          {pipelineCapable && (
            <p className="hint automation-preparation-next">
              {preparationProgress?.stage === 'source_check'
                ? preparationProgress.screening?.timed_out
                  ? '预检最多 30 分钟。连续 2 分钟无响应或连续 100 条受限时结束筛选，保留通过项。'
                  : '预检最多 30 分钟，连续 100 条受限时暂停。确认后才下载，届时仍可能受限。'
                : '候选数量不等于发布数量。下一步核对清单，确认后才开始处理。'}
            </p>
          )}
          {progressError && <p className="hint">准备进度暂未读取。{progressError}</p>}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </ConfirmationDialog>
      )}
      {endOpen && (
        <ConfirmationDialog
          title="结束当前批次？"
          busy={state.busy}
          cancel={() => setEndOpen(false)}
          confirmLabel="结束本批"
          confirm={() =>
            void control('end').then((ok) => {
              if (ok) setEndOpen(false);
            })
          }
        >
          <p>尚未执行的资源预留将释放，已有任务、文件和上传记录保留，失败任务可从原批次重试。</p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </ConfirmationDialog>
      )}
    </section>
  );
}
