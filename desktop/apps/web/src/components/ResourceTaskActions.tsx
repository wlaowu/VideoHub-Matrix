import { useContext, useEffect, useRef, useState } from 'react';
import { Plus, ArrowUpRight } from 'lucide-react';
import { ResourceUsageContext } from './ResourceUsage';
import { Button, CheckboxInput, Select, StatusLabel } from './ui';
import { resourceAutomation } from '../api/resource-automation';
import { publisherError } from '../api/publisher';
import { activeBoundChannel, publicationProfile, selectedTheater } from '../domain/channel-binding';
import { channelStrategy, channelVisibility } from '../domain/channel-strategy';
import { channelOptionLabel } from './channelLabel';
import { publicationCopy } from '../api/publication-copy';
import type { PublicationSettings } from '../../../../contracts/publication-copy';
import {
  sourceModeLabels,
  sourceModeSchema,
  materialModeLabels,
  materialModeSchema,
} from '../../../../contracts/source-metadata';
import { SourceCleanupTask } from './SourceCleanupTask';
import type { Job } from '../../../../contracts/publisher';
import { jobSchema } from '../../../../contracts/publisher';
import { GenerationFee } from './PublisherBillingPrices';

export function ResourceTaskActions({
  id,
  close,
  onBusyChange,
}: {
  id: string;
  close: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const {
    snapshot,
    state,
    theater = 'zh',
    usage,
    openJob,
    openChannels,
    direct: directPublish,
  } = useContext(ResourceUsageContext);
  const identity = `${snapshot?.account.session_scope ?? ''}:${theater}:${id}`;
  const owner = useRef(identity);
  owner.current = identity;
  useEffect(
    () => () => {
      if (owner.current === identity) owner.current = '';
    },
    [identity],
  );
  const youtube = snapshot?.account.workspace_provider === 'youtube';
  const existing = usage.find(
    (item) =>
      item.resource_id === id &&
      (!youtube || !item.job_id || directPublish?.activeJobId(item.job_id)),
  );
  const [target, setTarget] = useState(() =>
    JSON.stringify([
      snapshot?.settings?.selected_google_account ?? '',
      snapshot?.settings?.selected_channel ?? '',
    ]),
  );
  const [error, setError] = useState('');
  const [preparationError, setPreparationError] = useState<{ key: string; message: string } | null>(
    null,
  );
  const currentPreparationKey = useRef('');
  const [mode, setMode] = useState('');
  const [profiles, setProfiles] = useState<PublicationSettings | null>(null);
  const [reading, setReading] = useState(false);
  const [reload, setReload] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [visibility, setVisibility] = useState('private');
  const [audience, setAudience] = useState('');
  const [rights, setRights] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [startedJob, setStartedJob] = useState('');
  const [startingLegacy, setStarting] = useState(false);
  const [prepared, setPrepared] = useState<Job | null>(null);
  const requestId = useRef('');
  const startTrigger = useRef<HTMLButtonElement | null>(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (wasConfirming.current && !confirming) startTrigger.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  const directAttempt = directPublish?.attempts[id];
  const directStarting = directPublish?.startingId === id;
  const starting = youtube ? directStarting : startingLegacy;
  useEffect(() => {
    if (youtube) onBusyChange?.(directStarting);
  }, [youtube, directStarting, onBusyChange]);
  const capable = snapshot?.workspace_features.includes('source_metadata_v1') ?? false;
  const readProfile = !youtube && capable && existing?.state !== 'deleted';
  useEffect(() => {
    if (!readProfile) return;
    let current = true;
    setReading(true);
    void publicationCopy({ kind: 'read' })
      .then((reply) => {
        if (current) setProfiles(reply.settings);
      })
      .catch((cause: unknown) => {
        if (current) setError(publisherError(cause));
      })
      .finally(() => {
        if (current) setReading(false);
      });
    return () => {
      current = false;
    };
  }, [readProfile, reload]);
  if (!snapshot?.automation || !snapshot.settings || !state) return null;
  const channels = snapshot.settings.channels;
  const associatedId = existing?.job_id || startedJob || directAttempt?.jobId;
  const associated = snapshot.jobs.find((job) => job.id === associatedId);
  const candidate = associated ?? prepared;
  const bound = activeBoundChannel(snapshot.settings);
  const strategy = channelStrategy(snapshot);
  const needsBinding = youtube && !bound;
  const needsTheater = youtube && !!bound && !selectedTheater(snapshot.settings);
  const channel =
    youtube && !candidate
      ? bound
      : channels.find((item) =>
          candidate
            ? item.id === candidate.channel_id && item.account_id === candidate.google_account_id
            : JSON.stringify([item.account_id, item.id]) === target,
        );
  const inherited = publicationProfile(profiles, theater, channel?.id);
  const unified = snapshot.workspace_features.includes('source_cleanup_v2');
  const materials = snapshot.workspace_features.includes('publisher_material_modes_v1');
  const materialMode = youtube
    ? 'ai_regenerate'
    : mode || inherited?.material_mode || 'reuse_source';
  const preparationKey = JSON.stringify([
    identity,
    candidate?.material_mode ?? materialMode,
    candidate?.cover_path ?? '',
    candidate?.reference_path ?? '',
    candidate?.cleanup_approval,
  ]);
  currentPreparationKey.current = preparationKey;
  const displayedError =
    directAttempt?.error ||
    error ||
    (preparationError?.key === preparationKey ? preparationError.message : '');
  const migrationPending = !youtube && materials && !!inherited && !inherited.material_mode;
  const direct =
    !youtube &&
    !unified &&
    snapshot.workspace_features.includes('original_publication_v1') &&
    (mode || inherited?.resource_mode) === 'source_original';
  const startDirect = () => directPublish?.start(id, associatedId);
  const prepareToPublish = async () => {
    if (youtube || !channel || starting) return;
    const reuse = materials && (candidate?.material_mode ?? materialMode) === 'reuse_source';
    if (reuse && candidate?.cleanup_approval) {
      setConfirming(true);
      return;
    }
    setStarting(true);
    setError('');
    setPreparationError(null);
    onBusyChange?.(true);
    try {
      const result = await state.perform(
        async () => {
          let jobId = associatedId;
          if (!jobId) {
            requestId.current ||= crypto.randomUUID();
            const added = await resourceAutomation({
              kind: 'manual',
              theater,
              request: requestId.current,
              scope: snapshot.account.session_scope ?? '',
              resource: id,
              account: channel.account_id,
              channel: channel.id,
              ...(materials ? { material_mode: materialModeSchema.parse(materialMode) } : {}),
            });
            jobId = added.job_id ?? '';
            if (!jobId) throw { code: 'publication_validation', message: '任务未能建立，请重试。' };
            if (owner.current === identity) setStartedJob(jobId);
          }
          return publicationCopy(
            reuse
              ? { kind: 'use_original', job: jobId }
              : { kind: 'apply', job: jobId, regenerate: false },
          );
        },
        (message) => {
          if (owner.current === identity && currentPreparationKey.current === preparationKey) {
            setPreparationError({ key: preparationKey, message });
          }
        },
        snapshot.account.session_scope ?? undefined,
      );
      if (owner.current === identity && result.ok && result.value.job) {
        setPrepared(result.value.job);
        if (result.value.job.cleanup_approval) setConfirming(true);
      }
    } finally {
      if (owner.current === identity) {
        setStarting(false);
        onBusyChange?.(false);
      }
    }
  };
  const publish = async () => {
    if (
      youtube ||
      !channel ||
      !rights ||
      !reviewed ||
      (audience !== 'general' && audience !== 'kids')
    )
      return;
    setError('');
    setStarting(true);
    onBusyChange?.(true);
    try {
      if (unified) {
        if (!candidate?.cleanup_approval) {
          setError('文字内容尚未完成核对，请重新准备。');
          return;
        }
        const result = await state.perform(
          () =>
            publicationCopy({
              kind: 'publish_cleaned',
              job: candidate.id,
              fingerprint: candidate.cleanup_approval ?? '',
              visibility: jobSchema.shape.visibility.parse(visibility),
              audience: audience === 'kids' ? 'kids' : 'general',
              rights,
            }),
          setError,
        );
        if (owner.current === identity && result.ok && result.value.job) {
          setStartedJob(result.value.job.id);
          setPrepared(result.value.job);
          setConfirming(false);
        }
        return;
      }
      const result = await state.perform(
        () =>
          resourceAutomation({
            kind: 'publish_original',
            request: requestId.current,
            scope: snapshot.account.session_scope ?? '',
            resource: id,
            account: channel.account_id,
            channel: channel.id,
            visibility: jobSchema.shape.visibility.parse(visibility),
            audience,
            rights,
            reviewed,
          }),
        setError,
      );
      if (result.ok && result.value.job_id) {
        setStartedJob(result.value.job_id);
        setConfirming(false);
      }
    } finally {
      setStarting(false);
      onBusyChange?.(false);
    }
  };
  const open = (job: string) => {
    if (state.busy || starting) return;
    close();
    openJob?.(job);
  };
  return (
    <section className="resource-task-actions" aria-label="资源任务">
      <div className="resource-detail-section-heading">
        <h4>任务处理</h4>
      </div>
      {existing?.state === 'deleted' ? (
        <>
          <div role="status">
            <StatusLabel tone="neutral">原任务已删除</StatusLabel>
          </div>
          <p className="hint">
            来源防重记录仍保留，避免不同频道重复处理同一条资源；不会再次自动分配或重复添加。
          </p>
        </>
      ) : associatedId && (youtube || !confirming) ? (
        <>
          <p role="status" className={associated?.state === 'error' ? 'error' : 'hint'}>
            {candidate?.state === 'done' ? (
              <StatusLabel tone="success">已完成发布</StatusLabel>
            ) : youtube &&
              directAttempt?.queued &&
              !['error', 'paused'].includes(candidate?.state ?? '') ? (
              '已加入全自动发布队列 · 正在后台下载与 AI 包装'
            ) : (
              associated?.message ||
              existing?.message ||
              (youtube
                ? '任务已保存，可以继续处理并发布。'
                : unified
                  ? '任务已保存，请准备并核对发布文字。'
                  : '任务已加入队列，将连续准备素材并上传。')
            )}
          </p>
          {!youtube &&
            unified &&
            candidate &&
            (candidate.text_policy || candidate.material_mode) &&
            candidate.state !== 'done' &&
            !candidate.youtube_id && (
              <>
                <SourceCleanupTask
                  job={candidate}
                  state={state}
                  save={async () => true}
                  applied={setPrepared}
                  locked={!!associated?.upload_locked}
                  onBusyChange={onBusyChange}
                  compact
                />
                <Button disabled={state.busy || starting} onClick={() => void prepareToPublish()}>
                  {candidate.material_mode === 'reuse_source'
                    ? '沿用原素材并预览'
                    : candidate.material_mode === 'ai_regenerate'
                      ? '继续 AI 准备并预览'
                      : '继续准备并预览'}
                </Button>
              </>
            )}
          {youtube &&
            !directAttempt?.queued &&
            candidate?.state === 'draft' &&
            !candidate.action && (
              <Button
                disabled={state.busy || starting || needsBinding || needsTheater}
                onClick={() => void startDirect()}
              >
                一键处理并发布
              </Button>
            )}
          {starting && !youtube && (
            <Button
              onClick={() =>
                void publicationCopy({ kind: 'cancel' }).catch((cause: unknown) =>
                  setError(publisherError(cause)),
                )
              }
            >
              停止等待并保留请求
            </Button>
          )}
          <Button
            autoFocus={!!(startedJob || directAttempt?.jobId)}
            disabled={state.busy || starting}
            onClick={() => open(associatedId)}
          >
            <ArrowUpRight size={15} aria-hidden="true" />
            {youtube ? '查看任务对照详情' : startedJob ? '查看任务进度' : '查看关联任务'}
          </Button>
          {(state.busy || starting) && (
            <p className="hint">当前操作完成后可查看任务，资源详情会保留。</p>
          )}
        </>
      ) : !youtube && confirming ? (
        <section className="publication-fields" aria-label="确认发布设置" aria-busy={starting}>
          <h3>确认发布设置</h3>
          <p>
            {channel?.name} ·{' '}
            {candidate?.material_mode
              ? materialModeLabels[candidate.material_mode]
              : unified
                ? '统一 AI 文字清理'
                : '完整沿用原资料'}
          </p>
          <p className="hint">
            {unified
              ? '以下为已准备并核对的发布文字。确认后连续准备媒体并上传到上述频道。'
              : '确认后连续读取原题、完整简介（含原频道宣传）、封面和关键词，下载视频并上传到上述频道。'}
          </p>
          {unified && candidate && (
            <details open>
              <summary>最终发布文案</summary>
              <strong>{candidate.title}</strong>
              <p className="publication-rendered">{candidate.description}</p>
              <p>{candidate.hashtags.map((v) => `#${v}`).join(' ')}</p>
            </details>
          )}
          <Select
            label="发布可见性"
            autoFocus
            value={visibility}
            disabled={starting}
            onValueChange={setVisibility}
          >
            <option value="private">私享</option>
            <option value="unlisted">不公开</option>
            <option value="public">公开</option>
          </Select>
          <Select
            label="儿童内容设置"
            value={audience}
            disabled={starting}
            onValueChange={setAudience}
          >
            <option value="">请选择受众</option>
            <option value="general">不是专为儿童制作</option>
            <option value="kids">专为儿童制作</option>
          </Select>
          <label className="check">
            <CheckboxInput
              checked={rights}
              disabled={starting}
              onChange={(event) => setRights(event.target.checked)}
            />
            我拥有本视频及封面的发布授权
          </label>
          <label className="check">
            <CheckboxInput
              checked={reviewed}
              disabled={starting}
              onChange={(event) => setReviewed(event.target.checked)}
            />
            {unified
              ? '我已检查以上发布文字，并按以上设置发布'
              : '我确认完整沿用原资料，并按以上设置发布'}
          </label>
          <div className="form-actions">
            <Button disabled={starting} onClick={() => setConfirming(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              busy={starting}
              disabled={!channel || !rights || !reviewed || !audience || state.busy}
              onClick={() => void publish()}
            >
              开始准备并上传
            </Button>
          </div>
        </section>
      ) : (
        <>
          {youtube ? (
            channel && (
              <p className="resource-task-target">
                发布频道 · {channel.name} · {theater === 'en' ? '英文剧场' : '中文剧场（繁體）'}{' '}
                <span>
                  可见性 · {channelVisibility[candidate?.visibility ?? strategy.visibility]}
                </span>
              </p>
            )
          ) : (
            <Select
              label="本任务的目标频道"
              hint={
                direct
                  ? '确认发布设置后将连续准备并上传，可留在资源页查看状态。'
                  : materials
                    ? undefined
                    : capable
                      ? unified
                        ? '两个入口均使用此频道，请在下方选择处理方式。'
                        : '仅建立草稿，不会立即调用AI。添加后在任务详情准备素材、核对内容及发布设置，再确认上传。'
                      : '添加后进入任务详情，手动下载并确认发布设置后上传。自动模式会按确认清单连续下载和上传。'
              }
              value={target}
              disabled={state.busy || !!existing}
              onValueChange={(value) => {
                setTarget(value);
                setError('');
              }}
            >
              <option value={JSON.stringify(['', ''])}>请选择已授权频道</option>
              {channels.map((item) => (
                <option
                  key={JSON.stringify([item.account_id, item.id])}
                  value={JSON.stringify([item.account_id, item.id])}
                >
                  {channelOptionLabel(item, channels)}
                </option>
              ))}
            </Select>
          )}
          {!youtube && capable && !unified && (
            <Select
              label="本任务的处理方式"
              value={mode}
              disabled={state.busy || reading || !!existing}
              hint="仅覆盖本次任务。原资料加模板会用文字 AI 清理原频道宣传；完整沿用会保留原简介和宣传。"
              onValueChange={setMode}
            >
              <option value="">
                {reading
                  ? '正在读取频道配置…'
                  : `沿用频道：${sourceModeLabels[inherited?.resource_mode ?? 'channel_rules']}`}
              </option>
              {sourceModeSchema.options.map((value) => (
                <option key={value} value={value}>
                  {sourceModeLabels[value]}
                </option>
              ))}
            </Select>
          )}
          {!youtube && materials && (
            <Select
              label="本任务的素材模式"
              value={mode}
              disabled={state.busy || reading || !!existing}
              onValueChange={setMode}
            >
              <option value="">
                沿用频道 · {materialModeLabels[inherited?.material_mode ?? 'reuse_source']}
              </option>
              {materialModeSchema.options.map((value) => (
                <option key={value} value={value}>
                  {materialModeLabels[value]}
                </option>
              ))}
            </Select>
          )}
          {migrationPending && (
            <p className="notice">请先到发布频道保存两种素材模式中的一种，再添加新任务。</p>
          )}
          <div className="resource-start-choices" role="group" aria-label="选择添加方式">
            <div className={unified ? 'resource-start-option' : undefined}>
              {!youtube && unified && (
                <>
                  <strong>先添加，稍后处理</strong>
                  <p className="hint">
                    只保存任务草稿，不调用 AI。进入工作台后准备素材、检查并确认上传。
                  </p>
                </>
              )}
              <Button
                variant="primary"
                ref={startTrigger}
                disabled={
                  state.busy ||
                  !!existing ||
                  (!needsBinding &&
                    !needsTheater &&
                    (reading || !channel || (!youtube && capable && !profiles) || migrationPending))
                }
                onClick={() => {
                  if (needsBinding || needsTheater) {
                    setError(
                      needsBinding ? '请先绑定 YouTube 频道' : '请先到「发布频道」设置内容剧场',
                    );
                    return;
                  }
                  if (!channel) return;
                  if (youtube) {
                    void startDirect();
                    return;
                  }
                  if (direct) {
                    requestId.current = crypto.randomUUID();
                    setError('');
                    setConfirming(true);
                    return;
                  }
                  setError('');
                  void state
                    .perform(
                      () =>
                        resourceAutomation({
                          kind: 'manual',
                          theater,
                          request: crypto.randomUUID(),
                          scope: snapshot.account.session_scope ?? '',
                          resource: id,
                          account: channel.account_id,
                          channel: channel.id,
                          ...(materials
                            ? { material_mode: materialModeSchema.parse(materialMode) }
                            : capable && mode
                              ? { source_mode: sourceModeSchema.parse(mode) }
                              : {}),
                        }),
                      (message) => {
                        if (owner.current === identity) setError(message);
                      },
                      snapshot.account.session_scope ?? undefined,
                    )
                    .then((reply) => {
                      if (owner.current === identity && reply.ok && reply.value.job_id)
                        open(reply.value.job_id);
                    });
                }}
              >
                <Plus size={15} aria-hidden="true" />
                {youtube ? '一键处理并发布' : direct ? '准备并发布' : '添加到任务工作台'}
              </Button>
            </div>
            {unified && !youtube && (
              <div className="resource-start-option">
                <strong>立即准备，再确认上传</strong>
                <p className="hint">
                  立即按所选模式整理或生成素材，可能消耗积分。完成后先预览，确认发布设置后才下载和上传。
                </p>
                <GenerationFee
                  compact
                  operations={materialMode === 'ai_regenerate' ? ['title', 'cover'] : ['title']}
                />
                <Button
                  disabled={
                    state.busy ||
                    starting ||
                    reading ||
                    !profiles ||
                    !channel ||
                    !!existing ||
                    migrationPending
                  }
                  onClick={() => void prepareToPublish()}
                  busy={starting}
                >
                  准备素材并预览
                </Button>
              </div>
            )}
          </div>
          {existing && <p className="hint">该资源已由自动批次预留，请查看当前批次。</p>}
          {!youtube && !channels.length && (
            <p className="hint">请先在发布频道连接Google授权账号。</p>
          )}
        </>
      )}
      {displayedError && existing?.state !== 'deleted' && (
        <p className="error" role="alert">
          {displayedError}
          {(needsBinding || needsTheater) && openChannels && (
            <Button
              onClick={() => {
                close();
                openChannels();
              }}
            >
              {needsBinding ? '去绑定' : '去设置'}
            </Button>
          )}
        </p>
      )}
      {readProfile && !profiles && !reading && (
        <Button
          disabled={state.busy}
          onClick={() => {
            setError('');
            setReload((value) => value + 1);
          }}
        >
          重读频道配置
        </Button>
      )}
    </section>
  );
}
