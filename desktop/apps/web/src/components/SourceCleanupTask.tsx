import { useEffect, useRef, useState } from 'react';
import { Eye, RefreshCw, Settings2, Sparkles } from 'lucide-react';
import type { Job } from '../../../../contracts/publisher';
import { publicationCopy } from '../api/publication-copy';
import { publisherError } from '../api/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import type { SourceKeywordPlan } from '../../../../contracts/publication-copy';
import { Button, ConfirmationDialog, StatusLabel } from './ui';
import { GenerationFee } from './PublisherBillingPrices';
import { hasPublicationToReplace } from '../domain/publication-copy';
import { CleanupReportView } from './SourceCleanupView';
import { materialModeLabels } from '../../../../contracts/source-metadata';

export function SourceCleanupTask({
  job,
  state,
  save,
  applied,
  locked,
  openConfiguration,
  onBusyChange,
  compact = false,
}: {
  job: Job;
  state: PublisherState;
  save: () => Promise<boolean>;
  applied: (job: Job) => void;
  locked: boolean;
  openConfiguration?: () => void;
  onBusyChange?: (busy: boolean) => void;
  compact?: boolean;
}) {
  const [inspection, setInspection] = useState<{
    key: string;
    value: Awaited<ReturnType<typeof publicationCopy>>;
  } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const [confirm, setConfirm] = useState<boolean | null>(null);
  const [confirmOriginal, setConfirmOriginal] = useState(false);
  const [preview, setPreview] = useState(false);
  const [keywords, setKeywords] = useState<SourceKeywordPlan | null>(null);
  const scope = state.snapshot?.account.session_scope ?? undefined;
  const identity = JSON.stringify([scope, job.id]);
  const key = JSON.stringify([
    identity,
    job.material_mode,
    job.cover_path,
    job.reference_path,
    job.cleanup_approval,
  ]);
  const currentKey = useRef(key);
  currentKey.current = key;
  useEffect(() => {
    setConfirm(null);
    setConfirmOriginal(false);
    setPreview(false);
    setKeywords(null);
  }, [key]);
  const owner = useRef(identity);
  owner.current = identity;
  useEffect(
    () => () => {
      if (owner.current === identity) owner.current = '';
    },
    [identity],
  );
  const feedback = (message: string) => {
    if (owner.current === identity && currentKey.current === key) {
      setFailure(message ? { key, message } : null);
    }
  };
  const error = failure?.key === key ? failure.message : '';
  const generation = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const originalTrigger = useRef<HTMLButtonElement>(null);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  const keywordTrigger = useRef<HTMLButtonElement>(null);
  const [reload, setReload] = useState(0);
  const inspectionKey = JSON.stringify([
    key,
    job.publication?.draft_id,
    job.publication?.revision,
    reload,
  ]);
  const currentInspection = useRef(inspectionKey);
  currentInspection.current = inspectionKey;
  useEffect(() => {
    const id = ++generation.current;
    setInspection(null);
    void publicationCopy({ kind: 'inspect', job: job.id })
      .then((value) => {
        if (id === generation.current && currentInspection.current === inspectionKey) {
          setInspection({
            key: inspectionKey,
            value:
              value.draft && value.draft.profile.material_mode !== job.material_mode
                ? {
                    ...value,
                    draft: null,
                    generation_receipt: undefined,
                    cover_generation_receipt: undefined,
                  }
                : value,
          });
        }
      })
      .catch((cause: unknown) => {
        if (id === generation.current && currentInspection.current === inspectionKey) {
          setFailure({ key, message: publisherError(cause) });
        }
      });
    return () => {
      generation.current++;
    };
  }, [inspectionKey, job.id, job.material_mode, key]);
  const reply = inspection?.key === inspectionKey ? inspection.value : null;
  const draft = reply?.draft;
  const materialMode = job.material_mode;
  const completedView = job.state === 'done' || job.archived;
  const operationLabel =
    materialMode === 'reuse_source'
      ? '用 AI 检查原简介'
      : materialMode === 'ai_regenerate'
        ? 'AI生成发布素材'
        : '清理并生成文案';
  const coverPending =
    draft?.cover_request?.state === 'pending' || draft?.cover_request?.state === 'received';
  const confirmedFailure =
    reply?.generation_receipt?.state === 'failed' &&
    !reply.generation_receipt.resultAvailable &&
    reply.generation_receipt.chargedCredits === 0;
  const failedRequest =
    !!draft &&
    !draft.cleanup &&
    (confirmedFailure || (draft.state === 'attention' && !reply?.generation_receipt));
  const pendingRequest = draft?.state === 'unknown' && !confirmedFailure;
  const disabled = locked || job.reviewed || state.busy || busy || !reply;
  const youtube = state.snapshot?.account.workspace_provider === 'youtube';
  const useOriginal = async () => {
    setConfirmOriginal(false);
    if (!(await save()) || owner.current !== identity) return;
    setBusy(true);
    feedback('');
    const result = await state.perform(
      () => publicationCopy({ kind: 'use_original', job: job.id }),
      feedback,
      scope,
    );
    if (owner.current === identity) {
      if (result.ok && result.value.job) applied(result.value.job);
      setBusy(false);
      setReload((value) => value + 1);
    }
  };
  const execute = async (regenerate: boolean) => {
    setConfirm(null);
    if (!(await save()) || owner.current !== identity) return;
    setBusy(true);
    feedback('');
    const result = await state.perform(
      () => publicationCopy({ kind: 'apply', job: job.id, regenerate }),
      feedback,
      scope,
    );
    if (owner.current === identity) {
      if (result.ok && result.value.job) applied(result.value.job);
      setBusy(false);
      setReload((value) => value + 1);
    }
  };
  const review = async () => {
    if (!(await save()) || owner.current !== identity) return;
    setBusy(true);
    feedback('');
    const result = await state.perform(
      async () => {
        const inspected = await publicationCopy({ kind: 'inspect', job: job.id });
        if (owner.current !== identity)
          throw { code: 'session_changed', message: '任务已变化，请重新检查当前文案。' };
        const current = inspected.draft;
        if (!current || current.profile.material_mode !== job.material_mode)
          throw { code: 'publication_missing', message: '请先完成本条素材准备，再核对当前文案。' };
        return publicationCopy({
          kind: 'review_cleanup',
          job: job.id,
          draft: current.id,
          revision: current.revision,
          fingerprint: current.fingerprint,
        });
      },
      feedback,
      scope,
    );
    if (owner.current === identity) {
      if (result.ok && result.value.job) applied(result.value.job);
      setBusy(false);
      setReload((value) => value + 1);
    }
  };
  return (
    <section
      id={`job-text-preparation-${job.id}`}
      tabIndex={-1}
      className={`publication-task-tools${compact ? ' is-compact' : ' is-task-preparation'}`}
      aria-label={materialMode ? '发布素材准备' : '统一AI文字清理'}
    >
      <header className="publication-tools-heading">
        <span className="publication-tools-mark">
          <Sparkles size={18} aria-hidden="true" />
        </span>
        <div className="publication-tools-intro">
          <h3>{materialMode ? '发布素材准备' : '发布文字准备'}</h3>
          <p className="hint">
            {materialMode
              ? `${materialModeLabels[materialMode]}，采用目标频道已启用的模板。`
              : '逐条清理来源宣传，按频道配置改写、补充与组合。'}
          </p>
          {draft?.profile.title_prefix && (
            <p className="hint">标题固定开头 · {draft.profile.title_prefix}</p>
          )}
        </div>
        <StatusLabel
          tone={
            failedRequest
              ? 'error'
              : draft?.state === 'ready' && job.cleanup_approval
                ? 'success'
                : 'neutral'
          }
        >
          {draft?.state === 'ready' && job.cleanup_approval
            ? draft.description_state === 'manual'
              ? '文案已确认'
              : materialMode
                ? materialMode === 'reuse_source'
                  ? '简介已整理'
                  : draft.cover_path
                    ? '图文已就绪'
                    : '文案已生成'
                : '文字已核对'
            : failedRequest
              ? '生成未完成'
              : pendingRequest
                ? '结果待核对'
                : completedView
                  ? '已锁定'
                  : '待准备或检查'}
        </StatusLabel>
      </header>
      <div className="form-actions publication-task-actions">
        {!completedView && (
          <Button
            ref={trigger}
            variant="primary"
            disabled={disabled}
            busy={busy}
            title={
              failedRequest
                ? '上次生成未完成。确认后重新发起 AI 文字处理，按成功成果计费。'
                : pendingRequest
                  ? '核对原请求的执行结果，沿原请求继续处理。'
                  : '清理来源宣传，按频道配置准备文案，优先复用已有结果。'
            }
            onClick={(event) => {
              trigger.current = event.currentTarget;
              if (failedRequest) {
                setConfirm(true);
                return;
              }
              return hasPublicationToReplace(job, {
                title: job.title,
                body: job.description,
                hashtags: job.hashtags,
                keywords: job.source_tags,
              })
                ? setConfirm(false)
                : void execute(false);
            }}
          >
            <Sparkles size={16} aria-hidden="true" />
            {failedRequest
              ? materialMode === 'reuse_source'
                ? '重新检查原简介'
                : `重新${operationLabel}`
              : pendingRequest
                ? '核对原请求并继续'
                : operationLabel}
          </Button>
        )}
        {!completedView && !failedRequest && materialMode !== 'reuse_source' && (
          <Button
            disabled={disabled || pendingRequest || coverPending}
            title="重新发起一轮 AI 文字生成，确认后按成功成果计费。"
            onClick={(event) => {
              trigger.current = event.currentTarget;
              setConfirm(true);
            }}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {materialMode === 'ai_regenerate' ? '重新生成三份素材' : '重新生成'}
          </Button>
        )}
        {!completedView &&
          (materialMode === 'ai_regenerate' ||
            (materialMode === 'reuse_source' && !job.cleanup_approval)) && (
            <Button
              ref={originalTrigger}
              disabled={locked || job.reviewed || state.busy || busy}
              onClick={() => setConfirmOriginal(true)}
            >
              {materialMode === 'ai_regenerate' ? '切换为沿用原素材' : '直接采用原素材'}
            </Button>
          )}
        <Button
          ref={previewTrigger}
          className="publication-results-action"
          disabled={!draft}
          title="查看原资料、清理前后内容、修改原因、疑似项，以及实际返回的 Token 和积分。"
          onClick={() => setPreview(true)}
        >
          <Eye size={16} aria-hidden="true" />
          查看处理结果
        </Button>
        {openConfiguration && (
          <Button
            variant="ghost"
            disabled={busy || state.busy}
            title="设置固定说明、话题标签和 AI 增强选项，保存后供任务采用。"
            onClick={openConfiguration}
          >
            <Settings2 size={16} aria-hidden="true" />
            文案配置
          </Button>
        )}
        {!completedView && (
          <Button
            variant="ghost"
            ref={keywordTrigger}
            disabled={disabled || !draft?.cleanup}
            onClick={() =>
              void publicationCopy({ kind: 'preview_keywords', job: job.id })
                .then((result) => {
                  if (owner.current === identity && currentKey.current === key)
                    setKeywords(result.keyword_adjustment ?? null);
                })
                .catch((cause: unknown) => feedback(publisherError(cause)))
            }
          >
            整理后台关键词
          </Button>
        )}
      </div>
      {keywords && (
        <ConfirmationDialog
          title="整理后台关键词"
          busy={busy}
          cancel={() => setKeywords(null)}
          confirmLabel="确认整理"
          confirm={() => {
            setBusy(true);
            void state
              .perform(
                () =>
                  publicationCopy({
                    kind: 'apply_keywords',
                    job: job.id,
                    regenerate: false,
                    fingerprint: keywords.fingerprint,
                  }),
                feedback,
              )
              .then((result) => {
                if (owner.current !== identity) return;
                if (result.ok) {
                  setKeywords(null);
                  setReload((v) => v + 1);
                }
                setBusy(false);
              });
          }}
          returnFocus={keywordTrigger.current}
        >
          <p>从本次清理后的关键词中保留完整词项，已计入系统来源标记与分隔符。</p>
          <p>
            {keywords.original_count} 项 → {keywords.kept.length} 项 · {keywords.upload_length} /
            500 字符
          </p>
          <p>{keywords.kept.join('、')}</p>
          <p className="hint">原资料保留，整理本身不调用 AI。</p>
        </ConfirmationDialog>
      )}
      {!completedView && (
        <GenerationFee
          compact
          operations={materialMode === 'ai_regenerate' ? ['title', 'cover'] : ['title']}
        />
      )}
      {!compact && !completedView && materialMode === 'reuse_source' && (
        <p className="hint">可用 AI 检查原简介里的推广内容，也可直接保留原简介并套用频道模板。</p>
      )}
      {!state.snapshot?.has_api_key && !completedView && (
        <p className="notice">
          {youtube
            ? 'AI 模型服务暂不可用。可在「服务连接」中检测。'
            : '请先在服务连接中配置可用 AI Key。'}
        </p>
      )}
      {draft?.message && draft.message !== error && <p className="notice">{draft.message}</p>}
      {!reply && !error && (
        <p className="hint" role="status">
          正在读取文字处理状态…
        </p>
      )}
      {draft &&
        draft.state === 'attention' &&
        (draft.cleanup?.needs_review ||
          (materialMode && (!draft.cleanup || draft.description_state === 'manual'))) && (
          <Button disabled={disabled} onClick={() => void review()}>
            {draft.description_state === 'manual' || !draft.cleanup
              ? '确认采用人工编辑的成品'
              : '已核对，采用本次结果'}
          </Button>
        )}
      {busy && (
        <Button
          onClick={() =>
            void publicationCopy({ kind: 'cancel' }).catch((cause: unknown) =>
              feedback(publisherError(cause)),
            )
          }
        >
          停止等待并保留原请求
        </Button>
      )}
      {error && (
        <>
          <p role="alert" className="error">
            {error}
          </p>
          {!reply && (
            <Button
              onClick={() => {
                feedback('');
                setReload((value) => value + 1);
              }}
            >
              重试读取状态
            </Button>
          )}
        </>
      )}
      {confirm !== null && (
        <ConfirmationDialog
          title={
            materialMode
              ? confirm
                ? '重新准备发布素材？'
                : '准备发布素材？'
              : confirm
                ? '重新生成发布文字？'
                : '准备发布文字？'
          }
          busy={busy}
          cancel={() => setConfirm(null)}
          confirm={() => void execute(confirm)}
          confirmLabel={confirm ? '重新生成' : '继续准备'}
          returnFocus={trigger.current}
        >
          <p>
            {materialMode === 'ai_regenerate'
              ? '将共同参考原海报、名称和简介，生成新海报、新名称和内容简介。已有人工编辑会被替换。'
              : '将检查原简介并组合已启用的频道模板，替换当前发布草稿。原资料保留。'}
          </p>
          <p className="hint">
            {confirm
              ? materialMode === 'ai_regenerate'
                ? '将发起新的文字和海报请求，分别按当前文案和封面价格计费。'
                : '将发起新的 AI 请求，按当前文字服务价格计费。'
              : '优先复用已有结果，未决请求沿原编号核对。'}
          </p>
        </ConfirmationDialog>
      )}
      {confirmOriginal && (
        <ConfirmationDialog
          title={materialMode === 'ai_regenerate' ? '切换为沿用原素材？' : '直接采用原素材？'}
          busy={false}
          cancel={() => setConfirmOriginal(false)}
          confirm={() => void useOriginal()}
          confirmLabel="采用原素材"
          returnFocus={originalTrigger.current}
        >
          <p>
            将用原视频名称和简介套用目标频道模板，替换当前文案。已下载的视频和已有封面会保留。
            此操作无需 AI，请在上传前核对文案和封面。
          </p>
        </ConfirmationDialog>
      )}
      {preview && draft && (
        <ConfirmationDialog
          title={materialMode ? '素材处理结果' : '文字处理结果'}
          className="publication-cleanup-dialog"
          busy={false}
          cancel={() => setPreview(false)}
          cancelLabel="关闭"
          returnFocus={previewTrigger.current}
        >
          <CleanupReportView draft={draft} />
          {reply?.generation_receipt && (
            <dl className="publication-keyword-summary">
              <div>
                <dt>输入 Token</dt>
                <dd>{reply.generation_receipt.usage.inputTokens ?? '未提供'}</dd>
              </div>
              <div>
                <dt>输出 Token</dt>
                <dd>{reply.generation_receipt.usage.outputTokens ?? '未提供'}</dd>
              </div>
              <div>
                <dt>总 Token</dt>
                <dd>{reply.generation_receipt.usage.totalTokens ?? '未提供'}</dd>
              </div>
              <div>
                <dt>本次积分</dt>
                <dd>{reply.generation_receipt.chargedCredits}</dd>
              </div>
            </dl>
          )}
          {reply?.cover_generation_receipt && (
            <section aria-label="海报生成回执">
              <h3>海报生成回执</h3>
              <p>已结算 {reply.cover_generation_receipt.chargedCredits} 积分</p>
              <p className="hint">
                总 Token {reply.cover_generation_receipt.usage.totalTokens ?? '未提供'} · 请求编号{' '}
                {reply.cover_generation_receipt.requestId}
              </p>
            </section>
          )}
        </ConfirmationDialog>
      )}
    </section>
  );
}
