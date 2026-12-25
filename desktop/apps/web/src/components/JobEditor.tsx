import { useSourceVerification } from './SourceVerification';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ArrowLeft,
  CircleAlert,
  Eye,
  Film,
  FolderOpen,
  History,
  Image,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  jobSchema,
  type Action,
  type Job,
  type JobEdit,
  type JobView,
  type ServiceSettings,
} from '../../../../contracts/publisher';
import type { PaidRequest } from '../../../../contracts/publication-copy';
import { TaskPaidRequests, type PaidResolution } from './TaskPaidRequests';
import { useTaskPaidStatus } from '../hooks/useTaskPaidStatus';
import { publisherApi } from '../api/publisher';
import { publicationCopy } from '../api/publication-copy';
import {
  previewTaskPublish,
  publishErrorCode,
  publishManualTasks,
  confirmTaskPublish,
  type ReadyTaskPublish,
  restoreLegacyTasks,
  saveTaskDraft,
  type TaskUploadBlocker,
} from '../api/task-workspace';
import { automationBatchProgress } from '../domain/automation-member';
import { countPublicationHashtags, hasPublicationToReplace } from '../domain/publication-copy';
import {
  classifyTaskBucket,
  canImportRemoteCover,
  hasGeneratedAiCopy,
  manualPublishNeedsRecovery,
  taskVisibility,
} from '../domain/task-presentation';
import { useDraftRegistration } from '../hooks/useDraftNavigation';
import { useJobPreview } from '../hooks/useJobPreview';
import type { PublisherState } from '../hooks/usePublisher';
import { useTaskPublicationConfiguration } from '../hooks/useTaskPublicationConfiguration';
import { useTransientMessage } from '../hooks/useTransientMessage';
import { AiServiceStatus } from './AiServiceStatus';
import { channelOptionLabel } from './channelLabel';
import { JobActivity } from './JobActivity';
import { activeBoundChannel, publicationProfile } from '../domain/channel-binding';
import { SourceMetadataDetails } from './SourceMetadataDetails';
import { TaskCopyTools } from './TaskCopyTools';
import { TaskExecutionHistoryDialog } from './TaskExecutionHistoryDialog';
import { TaskPublishDialog } from './TaskPublishDialog';
import { TaskComparison } from './TaskComparison';
import { TaskStageBadge } from './TaskStageBadge';
import { UploadRecovery } from './UploadRecovery';
import {
  Button,
  ConfirmationDialog,
  IconButton,
  Input,
  Notice,
  SelectControl,
  StatusLabel,
  Textarea,
} from './ui';

const needsChannelSettings = (code: string) =>
  code === 'google_binding_invalid' || code === 'channel_theater_required';

function fields(job: Job, materialCapable: boolean, youtubeMode: boolean) {
  const source = Boolean(job.source_url || job.resource) && !job.demo;
  return {
    material_mode: youtubeMode
      ? job.material_mode
      : (job.material_mode ??
        (materialCapable && source
          ? job.source_mode === 'channel_rules'
            ? ('ai_regenerate' as const)
            : ('reuse_source' as const)
          : undefined)),
    title: youtubeMode && !hasGeneratedAiCopy(job, youtubeMode) ? '' : job.title,
    description: job.description,
    hashtags: job.hashtags,
    hashtags_text: job.hashtags.map((tag) => `#${tag}`).join(' '),
    facts: job.facts,
    channel_id: job.channel_id,
    google_account_id: job.google_account_id,
    visibility: job.visibility,
    publication_required: job.publication_required,
  };
}

function taskEdit(
  job: Job,
  draft: ReturnType<typeof fields>,
  publicationCapable: boolean,
  originalTitle: string,
): JobEdit {
  return {
    ...(draft.material_mode !== job.material_mode ? { material_mode: draft.material_mode } : {}),
    ...(draft.title !== originalTitle ? { title: draft.title } : {}),
    ...(draft.description !== job.description ? { description: draft.description } : {}),
    ...(draft.facts !== job.facts ? { facts: draft.facts } : {}),
    ...(draft.visibility !== job.visibility ? { visibility: draft.visibility } : {}),
    ...(draft.channel_id !== job.channel_id || draft.google_account_id !== job.google_account_id
      ? { channel_id: draft.channel_id, google_account_id: draft.google_account_id }
      : {}),
    ...(publicationCapable && JSON.stringify(draft.hashtags) !== JSON.stringify(job.hashtags)
      ? { hashtags: draft.hashtags }
      : {}),
    ...(draft.publication_required !== job.publication_required
      ? { publication_required: draft.publication_required }
      : {}),
  };
}

type Overwrite = {
  title: string;
  description?: string;
  action: () => Promise<boolean>;
  trigger: HTMLElement;
};
type Confirmation = { preview: ReadyTaskPublish; scope: string; trigger: HTMLElement };

export function JobEditor({
  job,
  settings,
  state,
  reportDirty,
  initialBlocker,
  openChannels,
  headingRef,
  onBack,
  onDelete,
  canDelete,
  navigation,
  compactSheet = false,
}: {
  job: JobView;
  settings: ServiceSettings;
  state: PublisherState;
  reportDirty: (dirty: boolean) => void;
  initialBlocker?: TaskUploadBlocker | null;
  openChannels?: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onBack: () => void;
  onDelete: (trigger: HTMLElement) => void;
  canDelete: boolean;
  navigation: ReactNode;
  compactSheet?: boolean;
}) {
  const features = state.snapshot?.workspace_features ?? [];
  const materialCapable = features.includes('publisher_material_modes_v1');
  const sessionScope = state.snapshot?.account.session_scope ?? undefined;
  const verification = useSourceVerification();
  const verify = verification({ job: job.id });
  const youtube = state.snapshot?.account.workspace_provider === 'youtube';
  const publicationCapable =
    youtube || features.includes('publication_copy_v1') || Boolean(job.text_policy);
  const [draft, setDraft] = useState(() => fields(job, materialCapable, youtube));
  const [changed, setChanged] = useState(false);
  const [notice, setNotice] = useTransientMessage();
  const [blocker, setBlocker] = useState(initialBlocker ?? null);
  const [uploadConfirm, setUploadConfirm] = useState<Confirmation | null>(null);
  const [overwrite, setOverwrite] = useState<Overwrite | null>(null);
  const [historyTrigger, setHistoryTrigger] = useState<HTMLElement | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const preview = useJobPreview(job.id, compactSheet ? '' : job.cover_path);
  const blockerFeedback = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const generation = useRef(0);
  const bucket = classifyTaskBucket(job);
  const active = bucket === 'active';
  const done = bucket === 'done';
  const source = Boolean(job.source_url || job.resource);
  const batch = state.snapshot?.automation?.batch;
  const batchResource =
    job.action === 'resource_publish' && batch?.members.some((member) => member.job_id === job.id);
  const manualResource =
    state.snapshot?.account.workspace_provider === 'youtube' &&
    job.action === 'resource_publish' &&
    !batchResource;
  const resumingUpload = job.upload_locked || job.action === 'upload' || manualResource;
  const retry = batch
    ? automationBatchProgress(batch, state.snapshot?.jobs ?? [], false).members.find(
        (item) => item.job?.id === job.id && item.retryPending,
      )
    : undefined;
  const locked = active || done || job.upload_locked || Boolean(job.youtube_id) || Boolean(retry);
  const disabled = locked || state.busy;
  const remoteCoverImport = youtube && canImportRemoteCover(job);
  const modernMedia =
    state.snapshot?.account.workspace_provider === 'youtube' ||
    job.text_policy === 'material_modes_v1' ||
    !!job.material_mode;
  const pendingBlock = blocker?.code === 'ai_request_pending';
  const paid = useTaskPaidStatus(
    job,
    !job.demo &&
      !done &&
      (modernMedia ||
        !!job.publication ||
        !!job.error_code ||
        Object.keys(job.ai_requests).length > 0 ||
        pendingBlock),
    state.busy,
    pendingBlock,
  );
  const hasUnresolvedLegacyReuse =
    job.material_mode === 'reuse_source' &&
    (paid.requests.length > 0 ||
      Object.values(job.ai_requests).some(
        (r) => r.state === 'pending' || r.state === 'received' || r.state === 'failed',
      ));
  const allowCover =
    (compactSheet || !modernMedia || draft.material_mode === 'ai_regenerate') &&
    !hasUnresolvedLegacyReuse;
  const resolving = useRef(new Set<string>());
  const [resolution, setResolution] = useState<PaidResolution | null>(null);
  const visiblePaidRequests =
    resolution &&
    !paid.requests.some(
      (request) =>
        request.key === resolution.request.key && request.target === resolution.request.target,
    )
      ? [...paid.requests, resolution.request]
      : paid.requests;
  const pendingText = paid.requests.some((r) => r.target.endsWith('_text'));
  const pendingCover = paid.requests.some((r) => r.target.endsWith('_cover'));
  const imageChannel = state.snapshot?.settings?.ai_channels?.image;
  const needsPoster =
    !youtube ||
    !imageChannel ||
    imageChannel.preset === 'platform' ||
    imageChannel.image_reference === true;
  const missingPoster =
    needsPoster &&
    (paid.poster === false ||
      (paid.poster === undefined && job.error_code === 'source_material_missing'));
  const video = job.video_available ?? (job.video_path ? undefined : false);
  const cover = job.cover_available ?? (job.cover_path ? undefined : false);
  const hasVideo = video ?? Boolean(job.video_path);
  let repairAction: 'download' | 'prepare' | undefined;
  if (
    manualResource &&
    bucket === 'attention' &&
    !job.upload_locked &&
    !job.youtube_id &&
    ['', 'download', 'reference', 'text', 'cover'].includes(job.stage)
  ) {
    if (!hasVideo) repairAction = 'download';
    else if (
      !(cover ?? Boolean(job.cover_path)) ||
      ['reference', 'text', 'cover'].includes(job.stage)
    )
      repairAction = 'prepare';
  }
  const downloading = active && job.stage === 'download';
  const edit = taskEdit(
    job,
    draft,
    publicationCapable,
    fields(job, materialCapable, youtube).title,
  );
  const configuration = useTaskPublicationConfiguration(
    JSON.stringify([job.id, draft.channel_id, sessionScope]),
    !youtube && publicationCapable && !source && !done,
  );
  const template = publicationProfile(configuration.settings, job.theater, draft.channel_id);
  const bound = activeBoundChannel(settings);
  const channelAudience =
    bound &&
    bound.id === job.channel_id &&
    bound.account_id === job.google_account_id &&
    settings.channel_audience?.channel_id === bound.id
      ? settings.channel_audience.audience
      : undefined;
  const needsFacts =
    !locked &&
    !job.text_policy &&
    (!source ||
      (!draft.material_mode && (!job.source_mode || job.source_mode === 'channel_rules'))) &&
    (/30\s*字/.test(state.error || job.message) || Array.from(job.facts.trim()).length < 30);
  const keywordBlock =
    blocker?.code === 'source_tags_limit' ||
    job.error_code === 'source_tags_limit' ||
    /后台关键词.*(超过|超限|上限)/.test(state.error);
  const prepareLabel = source ? '一键准备素材' : '一键生成文案与封面';
  const content = {
    title: draft.title,
    body: draft.description,
    hashtags: draft.hashtags.map((tag) => tag.replace(/^[#＃]+/, '')),
    keywords: job.source_tags ?? [],
  };

  const renderedDescription = content.hashtags.length
    ? [content.body.trim(), content.hashtags.map((tag) => `#${tag}`).join(' ')]
        .filter(Boolean)
        .join('\n\n')
    : content.body;
  const descriptionBytes = new TextEncoder().encode(renderedDescription).length;
  const descriptionCount = (
    <span className={descriptionBytes > 5000 ? 'error' : 'hint'} id="job-description-count">
      {descriptionBytes} / 5000 字节
    </span>
  );

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  useLayoutEffect(() => {
    if (!changed) setDraft(fields(job, materialCapable, youtube));
  }, [job, changed, materialCapable, youtube]);
  useEffect(() => {
    reportDirty(changed);
    return () => reportDirty(false);
  }, [changed, reportDirty]);

  const adopt = (latest: Job) => {
    setDraft(fields(latest, materialCapable, youtube));
    setChanged(false);
  };
  const update = (patch: Partial<typeof draft>) => {
    generation.current++;
    setUploadConfirm(null);
    setBlocker(null);
    setNotice('');
    state.dismissError();
    const next = { ...draft, ...patch };
    setChanged(JSON.stringify(next) !== JSON.stringify(fields(job, materialCapable, youtube)));
    setDraft(next);
  };
  const save = async () => {
    if (locked || state.busy) return false;
    if (!Object.keys(edit).length) {
      setChanged(false);
      return true;
    }
    const result = await state.perform(() => saveTaskDraft(job, edit), undefined, sessionScope);
    if (!result.ok || !mounted.current) return false;
    adopt(result.value);
    setNotice('草稿已保存在本机。');
    return true;
  };
  const discard = () => {
    generation.current++;
    adopt(job);
    setBlocker(null);
    setNotice('');
    state.dismissError();
  };
  useDraftRegistration(changed, save, discard);

  async function runEdit<T>(operation: (latest: Job) => Promise<T>, unreview = false) {
    if (disabled) return undefined;
    if (changed) {
      setNotice('请先保存草稿修改，再继续操作。');
      document.getElementById('job-save')?.focus();
      return undefined;
    }
    setBlocker(null);
    let saved: Job | undefined;
    const result = await state.perform(
      async () => {
        const changes = {
          ...(hasUnresolvedLegacyReuse ? {} : edit),
          ...(unreview && job.reviewed ? { reviewed: false } : {}),
        };
        if (Object.keys(changes).length) saved = await saveTaskDraft(job, changes);
        else await restoreLegacyTasks([job]);
        return operation(saved ?? job);
      },
      undefined,
      sessionScope,
    );
    if (!mounted.current) return undefined;
    if (saved) adopt(saved);
    return result.ok ? result.value : undefined;
  }

  const issueTarget = (issue: TaskUploadBlocker) => {
    if (issue.target === 'account' && needsChannelSettings(issue.code))
      return document.getElementById('job-open-channels');
    if (issue.target === 'account' || issue.target === 'recovery') return blockerFeedback.current;
    if (issue.code === 'ai_request_pending') {
      const decisions = document.getElementById('job-paid-requests');
      if (decisions) return decisions;
      if (locked) return document.getElementById('job-history');
      const operations = Object.entries(job.ai_requests)
        .filter(([, request]) => request.state === 'pending' || request.state === 'received')
        .map(([operation]) => operation);
      for (const receipt of Object.values(job.platform_ai_requests ?? {})) {
        if (['prepared', 'queued', 'running', 'unknown'].includes(receipt.state))
          operations.push(receipt.operation);
      }
      if (operations.includes('text') || operations.includes('title'))
        return document.getElementById('job-generate-text');
      if (operations.includes('cover') || operations.includes('cover_prompt'))
        return document.getElementById('job-generate-cover');
      return document.getElementById('job-prepare');
    }
    if (
      !job.audience &&
      !locked &&
      (issue.message.includes('受众') ||
        issue.message.includes('儿童') ||
        issue.code.includes('audience'))
    )
      return document.getElementById('job-audience-action');
    if (
      !draft.channel_id ||
      (issue.target === 'publish' &&
        (issue.code === 'publish_validation' || issue.code === 'channel_unavailable'))
    )
      return document.getElementById('job-channel');
    if (issue.code === 'source_tags_limit' || issue.message.includes('后台关键词')) {
      return document.getElementById('job-trim-keywords');
    }
    if (issue.code === 'text_approval_required' || issue.code === 'review_required')
      return document.getElementById('job-review-text') ?? document.getElementById('job-title');
    if (issue.message.includes('封面')) return document.getElementById('job-cover-import');
    if (issue.message.includes('视频') && !issue.message.includes('简介'))
      return (
        document.getElementById('job-reselect-video') ??
        document.getElementById('job-video-readiness')
      );
    if (issue.message.includes('简介')) return document.getElementById('job-description');
    return document.getElementById('job-title');
  };
  const focusIssue = (issue: TaskUploadBlocker) => {
    const target = issueTarget(issue);
    requestAnimationFrame(() => {
      if (!mounted.current) return;
      target?.focus();
      if (document.activeElement !== target) blockerFeedback.current?.focus();
    });
  };
  useEffect(() => {
    if (state.busy) return;
    if (blocker) focusIssue(blocker);
    else if (state.error.includes('后台关键词'))
      focusIssue({ code: 'source_tags_limit', message: state.error, target: 'content' });
  }, [blocker, state.busy, state.error, paid.requests.length]);

  const publish = async (trigger: HTMLElement) => {
    if (active || done || job.demo || retry || state.busy) return;
    if (changed) {
      setNotice('请先保存草稿修改，再预览发布。');
      document.getElementById('job-save')?.focus();
      return;
    }
    if (!sessionScope) {
      setBlocker({
        target: 'account',
        code: 'session_changed',
        message: '请刷新账号授权后重新检查当前任务。',
      });
      return;
    }
    const request = ++generation.current;
    setBlocker(null);
    const result = await state.perform(
      () => previewTaskPublish(job.id, sessionScope),
      undefined,
      sessionScope,
    );
    if (!result.ok || request !== generation.current || !mounted.current) return;
    if (!result.value.ready) setBlocker(result.value.blocker);
    else setUploadConfirm({ preview: result.value, scope: sessionScope, trigger });
  };
  const submitUpload = async () => {
    if (!uploadConfirm || state.busy) return;
    const result = await state.perform(
      () => confirmTaskPublish([uploadConfirm.preview.guard], uploadConfirm.scope),
      undefined,
      uploadConfirm.scope,
    );
    if (result.ok && mounted.current) {
      setNotice('发布任务已加入队列。');
      setUploadConfirm(null);
    }
  };
  const start = async (action: Action, trigger: HTMLElement, confirmReplace = true) => {
    if (
      (pendingText && (action === 'text' || action === 'prepare')) ||
      (pendingCover && (action === 'cover' || action === 'prepare'))
    ) {
      document.getElementById('job-paid-requests')?.focus();
      return;
    }
    const execute = async () =>
      Boolean(
        await runEdit(
          (latest) => publisherApi.runJob(latest.id, action),
          action === 'prepare' || action === 'text',
        ),
      );
    const replacesCopy =
      (action === 'text' || action === 'prepare') && hasPublicationToReplace(job, content);
    const replacesMedia =
      (action === 'cover' && (job.cover_path || (youtube && paid.coverRecovery))) ||
      (action === 'reference' && job.reference_path);
    if (changed) {
      setNotice('请先保存草稿修改，再继续操作。');
      document.getElementById('job-save')?.focus();
      return;
    }
    if (
      (canDelete || (modernMedia && action === 'cover')) &&
      confirmReplace &&
      (replacesCopy || replacesMedia)
    ) {
      setOverwrite({
        title: action === 'cover' && modernMedia ? '重新生成发布封面' : '确认更新已有素材',
        description:
          action === 'cover' && modernMedia
            ? '重新生成会提交一次付费请求，成功后保存新的发布封面。'
            : undefined,
        trigger,
        action: execute,
      });
    } else await execute();
  };
  const chooseImage = (kind: 'cover' | 'reference', trigger: HTMLElement) => {
    const execute = async () =>
      (await runEdit((latest) => publisherApi.chooseImage(latest.id, kind))) !== undefined;
    if (canDelete && (kind === 'cover' ? job.cover_path : job.reference_path)) {
      setOverwrite({ title: '确认更新已有素材', trigger, action: execute });
    } else void execute();
  };
  const importRemoteCover = async () => {
    if (!remoteCoverImport || state.busy || !sessionScope) return;
    const result = await state.perform(
      () => publisherApi.chooseImage(job.id, 'cover'),
      undefined,
      sessionScope,
    );
    if (mounted.current && result.ok && result.value) {
      setBlocker(null);
      setNotice('封面已导入，继续发布时将补传到原视频。');
    }
  };
  const resolvePaid = async (request: PaidRequest, retry: boolean) => {
    if (disabled || changed || paid.error || !sessionScope || resolving.current.has(request.key))
      return;
    resolving.current.add(request.key);
    setResolution({ request, retry });
    const result = await state.perform(
      () =>
        publicationCopy({
          kind: 'resolve_paid',
          job: job.id,
          target: request.target,
          key: request.key,
          retry,
        }),
      undefined,
      sessionScope,
    );
    if (!mounted.current) return;
    setResolution(null);
    if (!result.ok) resolving.current.delete(request.key);
    else {
      setBlocker(null);
      setNotice(
        retry
          ? request.image_fetch_state === 'available'
            ? '已读取原图片结果。'
            : '已提交重新生成请求。'
          : '已放弃原生成结果，可以使用手工素材。',
      );
    }
    paid.refresh();
  };
  const adoptCoverReference = async (trigger: HTMLElement) => {
    const execute = async () => {
      const result = await runEdit((latest) =>
        publicationCopy({ kind: 'use_cover_as_reference', job: latest.id }),
      );
      if (result) {
        setNotice('已将发布封面另存为参考图。');
        void preview.show('reference');
      }
      return Boolean(result);
    };
    if (job.reference_path) setOverwrite({ title: '确认更新已有素材', trigger, action: execute });
    else await execute();
  };
  const studio = () => void state.perform(() => publisherApi.openYoutube(job.id));
  const hashtags = (value: string) =>
    update({
      hashtags_text: value,
      hashtags: value.split(/[\s,，;；]+/u).filter(Boolean),
    });
  const targetKey = JSON.stringify([draft.channel_id, draft.google_account_id]);
  const knownChannel = settings.channels.some(
    (channel) => channel.id === draft.channel_id && channel.account_id === draft.google_account_id,
  );
  const publishLabel =
    manualResource && !job.upload_locked
      ? '核对后继续发布'
      : resumingUpload
        ? job.youtube_id
          ? '继续检查并发布'
          : '继续上传'
        : '发布到 YouTube';
  const publishButton = (primary: boolean) => (
    <Button
      variant={primary ? 'primary' : 'secondary'}
      disabled={
        state.busy ||
        job.demo ||
        Boolean(retry) ||
        (job.action === 'resource_publish' &&
          !manualResource &&
          !job.upload_locked &&
          !job.youtube_id &&
          !hasVideo)
      }
      onClick={(event) => void publish(event.currentTarget)}
    >
      <Send size={15} aria-hidden="true" />
      {publishLabel}
    </Button>
  );
  const boundChannelName =
    settings.channels.find(
      (channel) =>
        channel.id === draft.channel_id && channel.account_id === draft.google_account_id,
    )?.name || (draft.channel_id ? `${draft.channel_id}（需重新授权）` : '尚未绑定频道');
  if (compactSheet) {
    const requiresRecovery = manualPublishNeedsRecovery(job);
    const ready =
      hasVideo &&
      (cover ?? Boolean(job.cover_path)) &&
      !!draft.title.trim() &&
      !!draft.description.trim();
    const actionLabel = done
      ? '在 YouTube 查看'
      : active
        ? '暂停处理'
        : requiresRecovery
          ? '核对上传结果'
          : job.upload_locked && !job.youtube_id
            ? '继续处理并发布'
            : ready || job.youtube_id
              ? '发布到 YouTube'
              : bucket === 'attention'
                ? '继续处理并发布'
                : '一键处理并发布';
    const submitDirect = async () => {
      if (state.busy) return;
      if (done) {
        studio();
        return;
      }
      if (active) {
        await state.perform(publisherApi.pause, undefined, sessionScope);
        return;
      }
      if (requiresRecovery) {
        setRecovery(true);
        return;
      }
      if (paid.requests.length > 0) {
        // Publishing is not consent to issue another paid generation.
        const pending = document.getElementById('job-paid-requests');
        pending?.focus();
        pending?.scrollIntoView({ block: 'nearest' });
        return;
      }
      let saved: Job | undefined;
      let code = '';
      setBlocker(null);
      const result = await state.perform(
        async () => {
          try {
            if (changed && Object.keys(edit).length) saved = await saveTaskDraft(job, edit);
            else await restoreLegacyTasks([job]);
            return await publishManualTasks([job.id], sessionScope);
          } catch (cause) {
            const parsed = publishErrorCode(cause);
            if (parsed) code = parsed;
            throw cause;
          }
        },
        (message) => {
          if (!mounted.current) return;
          setBlocker({
            code,
            message,
            target: needsChannelSettings(code)
              ? 'account'
              : code === 'upload_recovery_required'
                ? 'recovery'
                : 'content',
          });
        },
        sessionScope,
      );
      if (!mounted.current) return;
      if (saved) adopt(saved);
      if (result.ok) setNotice('已加入发布队列。');
    };
    const generatedCopy = hasGeneratedAiCopy(job, youtube);
    const sourceTitle = job.resource?.title || job.source_title || job.name;
    const coverRecovery = youtube && !cover && paid.coverRecovery;
    const addReference =
      missingPoster && (!youtube || coverRecovery || job.error_code === 'source_material_missing');
    const showCoverActions =
      !locked &&
      (!youtube || Boolean(job.cover_path) || (!pendingText && !pendingCover)) &&
      (Boolean(job.cover_path) || coverRecovery || addReference);
    const inlineError = !overwrite && !recovery ? state.error : '';
    const hasPaidBanner = !active && paid.requests.length > 0;
    const distinctBlocker =
      blocker &&
      (!hasPaidBanner || (blocker.code !== 'ai_request_pending' && blocker.target !== 'content'))
        ? blocker
        : null;
    const showQuickAlert =
      active ||
      (!hasPaidBanner &&
        (bucket === 'attention' ||
          Boolean(retry) ||
          Boolean(distinctBlocker) ||
          Boolean(inlineError))) ||
      (hasPaidBanner && Boolean(distinctBlocker));
    const isQuickError =
      !active &&
      (Boolean(distinctBlocker) || Boolean(inlineError) || (job.state === 'error' && !retry));
    const quickAlertMessage =
      distinctBlocker?.message || inlineError || retry?.message || job.message || '处理已暂停';
    const quickAlertTitle =
      distinctBlocker?.target === 'account'
        ? '频道或授权状态需处理'
        : distinctBlocker?.target === 'recovery'
          ? '上传结果需核对'
          : distinctBlocker
            ? '发布前检查未通过'
            : job.stage === 'download' || (!hasVideo && !job.stage)
              ? '原片视频下载失败'
              : job.stage === 'reference'
                ? '视频参考帧提取失败'
                : job.stage === 'text'
                  ? 'AI 文案生成失败'
                  : job.stage === 'cover'
                    ? 'AI 海报封面生成失败'
                    : [
                          'creating',
                          'uploading',
                          'uploaded',
                          'processing',
                          'publishing',
                          'thumbnail',
                        ].includes(job.stage) || job.upload_locked
                      ? '视频上传未完成'
                      : '任务处理失败';
    return (
      <section className="job-editor quick-sheet-card task-comparison-sheet" aria-label="当前任务">
        <header className="quick-sheet-header">
          <div className="quick-sheet-top-bar">
            <div className="quick-sheet-badges" aria-label="继承的发布频道设置">
              <TaskStageBadge job={job} />
              <span className="quick-sheet-channel" translate="no">
                {boundChannelName}
              </span>
              <span className="quick-sheet-theater">
                {job.theater === 'en' ? '英文剧场' : '中文剧场·繁體'}
              </span>
              <span
                className="quick-sheet-visibility"
                data-visibility={job.actual_visibility ?? job.visibility}
              >
                {taskVisibility[job.actual_visibility ?? job.visibility]}
              </span>
              <span className="quick-sheet-audience">
                {job.audience === 'kids'
                  ? '儿童内容'
                  : job.audience === 'general'
                    ? '非儿童'
                    : '受众待确认'}
              </span>
            </div>
            <nav className="quick-sheet-top-tools" aria-label="任务详情导航">
              {navigation}
              <IconButton
                id="job-history"
                variant="ghost"
                label="执行记录"
                onClick={(event) => setHistoryTrigger(event.currentTarget)}
              >
                <History size={15} aria-hidden="true" />
              </IconButton>
              <IconButton
                variant="ghost"
                label="打开任务文件夹"
                disabled={state.busy}
                onClick={() => void state.perform(() => publisherApi.openFolder(job.id))}
              >
                <FolderOpen size={15} aria-hidden="true" />
              </IconButton>
              {canDelete && (
                <IconButton
                  variant="ghost"
                  label="删除任务"
                  disabled={state.busy || active}
                  onClick={(event) => onDelete(event.currentTarget)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </IconButton>
              )}
              <IconButton
                variant="ghost"
                className="quick-sheet-close"
                label="返回任务列表"
                disabled={state.busy}
                onClick={onBack}
              >
                <X size={17} aria-hidden="true" />
              </IconButton>
            </nav>
          </div>
          <h1 ref={headingRef} tabIndex={-1}>
            {draft.title || sourceTitle}
          </h1>
        </header>
        {showQuickAlert && (
          <div
            ref={distinctBlocker ? blockerFeedback : undefined}
            tabIndex={distinctBlocker ? -1 : undefined}
            aria-label={distinctBlocker ? '上传前检查' : undefined}
            className={`quick-sheet-alert${active ? ' is-active' : isQuickError ? ' is-error' : ''}`}
          >
            {active ? (
              <JobActivity job={job} retryPending={Boolean(retry)} presentation="status" />
            ) : (
              <>
                {isQuickError && (
                  <span className="task-error-banner-icon" aria-hidden="true">
                    <CircleAlert size={16} aria-hidden="true" />
                  </span>
                )}
                <div className="quick-sheet-alert-copy">
                  {isQuickError && <strong>{quickAlertTitle}</strong>}
                  <p role={isQuickError ? 'alert' : 'status'}>{quickAlertMessage}</p>
                  {job.upload_locked && <small>上传检查点已保留，素材和发布目标已锁定。</small>}
                </div>
                {distinctBlocker && (
                  <div className="quick-sheet-alert-actions">
                    {distinctBlocker.target === 'account' && openChannels && (
                      <Button id="job-open-channels" variant="ghost" onClick={openChannels}>
                        去发布频道
                      </Button>
                    )}
                    {distinctBlocker.target === 'recovery' && (
                      <Button variant="ghost" onClick={() => setRecovery(true)}>
                        核对上传结果
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
        <TaskPaidRequests
          requests={active && !resolution ? [] : visiblePaidRequests}
          resolution={resolution}
          reason={inlineError || (job.state === 'error' ? job.message : '')}
          disabled={disabled || changed || !!paid.error || !sessionScope}
          allowCoverRetry={allowCover}
          resolve={(request, retryReq) => void resolvePaid(request, retryReq)}
        />
        {paid.error && (
          <Notice tone="error">
            付费请求状态读取失败。{paid.error}{' '}
            <Button disabled={state.busy} onClick={paid.refresh}>
              重新读取请求状态
            </Button>
          </Notice>
        )}
        <form
          className="quick-sheet-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <TaskComparison
            job={job}
            youtube={youtube}
            coverActions={
              remoteCoverImport ? (
                <div className="task-compare-tools">
                  <Button
                    id="job-cover-import"
                    variant="ghost"
                    disabled={state.busy}
                    onClick={() => void importRemoteCover()}
                  >
                    导入补传封面
                  </Button>
                </div>
              ) : (
                showCoverActions && (
                  <div className="task-compare-tools">
                    {allowCover && (!youtube || Boolean(job.cover_path) || coverRecovery) && (
                      <Button
                        id="job-generate-cover"
                        variant="ghost"
                        disabled={
                          disabled ||
                          job.demo ||
                          pendingCover ||
                          pendingText ||
                          (missingPoster && (!youtube || coverRecovery))
                        }
                        onClick={(event) => void start('cover', event.currentTarget)}
                      >
                        重绘封面
                      </Button>
                    )}
                    {(!youtube || Boolean(job.cover_path) || coverRecovery) && (
                      <Button
                        id="job-cover-import"
                        variant="ghost"
                        disabled={disabled || pendingCover || pendingText}
                        onClick={(event) => chooseImage('cover', event.currentTarget)}
                      >
                        导入封面
                      </Button>
                    )}
                    {allowCover && addReference && (
                      <>
                        {!youtube && <span>原海报读取失败</span>}
                        <Button
                          variant="ghost"
                          disabled={disabled || pendingCover || pendingText}
                          onClick={(event) => chooseImage('reference', event.currentTarget)}
                        >
                          补充原始参考图
                        </Button>
                      </>
                    )}
                  </div>
                )
              )
            }
          >
            <div className="task-output-fields">
              <div className="quick-ai-slot">
                <div className="editor-label-row">
                  <label htmlFor="job-title">发布标题</label>
                  <div className="task-compare-tools">
                    <span className="hint" id="job-title-count">
                      {Array.from(draft.title).length} / 100
                    </span>
                    {(generatedCopy || job.source_download_mismatch) && !done && (
                      <Button
                        id="job-generate-text"
                        variant="ghost"
                        disabled={disabled || job.demo || pendingText || pendingCover}
                        onClick={(event) => void start('text', event.currentTarget)}
                      >
                        {job.source_download_mismatch ? '重读原资料并重写' : '重写文案'}
                      </Button>
                    )}
                  </div>
                </div>
                <Textarea
                  id="job-title"
                  name="job-title"
                  rows={2}
                  className="task-publish-title"
                  maxLength={200}
                  value={draft.title}
                  readOnly={disabled || pendingText || pendingCover}
                  autoComplete="off"
                  placeholder="待 AI 自动生成发布标题"
                  aria-describedby="job-title-count"
                  onChange={(event) =>
                    update({
                      title: Array.from(event.target.value.replace(/\r?\n/g, ' '))
                        .slice(0, 100)
                        .join(''),
                    })
                  }
                />
              </div>
              <div className="quick-ai-slot">
                <div className="editor-label-row">
                  <label htmlFor="job-description">视频简介</label>
                  {descriptionCount}
                </div>
                <Textarea
                  id="job-description"
                  name="job-description"
                  rows={6}
                  autoComplete="off"
                  aria-describedby="job-description-count"
                  aria-invalid={descriptionBytes > 5000}
                  value={draft.description}
                  readOnly={disabled || pendingText || pendingCover}
                  placeholder="待 AI 自动生成视频简介…"
                  onChange={(event) => update({ description: event.target.value })}
                />
              </div>
              {publicationCapable && (
                <div className="quick-ai-slot">
                  <div className="editor-label-row">
                    <label htmlFor="job-hashtags">发布话题标签</label>
                    <span className="hint" id="job-hashtags-hint">
                      {countPublicationHashtags(draft.title, draft.description, draft.hashtags)} /
                      60
                    </span>
                  </div>
                  <Input
                    id="job-hashtags"
                    name="job-hashtags"
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby="job-hashtags-hint"
                    placeholder="待 AI 自动生成话题标签…"
                    value={draft.hashtags_text}
                    readOnly={disabled || pendingText || pendingCover}
                    onChange={(event) => hashtags(event.target.value)}
                  />
                </div>
              )}
            </div>
          </TaskComparison>
          {(keywordBlock || blocker?.code === 'text_approval_required') && (
            <TaskCopyTools
              job={job}
              state={state}
              content={content}
              dirty={changed}
              keywordBlock={keywordBlock}
              textBlocked={blocker?.code === 'text_approval_required'}
              compact
              runEdit={runEdit}
              adopted={(latest) => {
                adopt(latest);
                setBlocker(null);
              }}
              disabled={disabled}
            >
              {(tools) => tools.exceptions}
            </TaskCopyTools>
          )}
          <footer className="quick-sheet-footer" aria-label="任务操作">
            <div className="editor-save-actions">
              <Button variant="ghost" disabled={state.busy} onClick={onBack}>
                收起
              </Button>
              {changed && (
                <>
                  <Button variant="ghost" disabled={state.busy} onClick={discard}>
                    放弃修改
                  </Button>
                  <Button id="job-save" type="submit" disabled={disabled}>
                    保存修改
                  </Button>
                </>
              )}
              {notice && <span role="status">{notice}</span>}
            </div>
            <Button
              id="job-direct-publish"
              variant="primary"
              disabled={
                state.busy ||
                job.demo ||
                Boolean(retry) ||
                (done && !job.youtube_id) ||
                (!active && !done && !requiresRecovery && (!paid.loaded || !!paid.error))
              }
              onClick={verify && !paid.requests.length ? verify : () => void submitDirect()}
            >
              {hasPaidBanner && !requiresRecovery && !done
                ? '查看待核对请求'
                : verify && !paid.requests.length
                  ? '验证来源访问'
                  : actionLabel}
            </Button>
          </footer>
        </form>
        {historyTrigger && (
          <TaskExecutionHistoryDialog
            job={job}
            trigger={historyTrigger}
            close={() => setHistoryTrigger(null)}
          />
        )}
        {overwrite && (
          <ConfirmationDialog
            title={overwrite.title}
            busy={state.busy}
            cancel={() => setOverwrite(null)}
            confirmLabel="继续更新"
            returnFocus={overwrite.trigger}
            confirm={() =>
              void overwrite.action().then((ok) => {
                if (ok && mounted.current) setOverwrite(null);
              })
            }
          >
            <p>{overwrite.description ?? '此操作可能替换已有文案或图片。'}</p>
            {state.error && <Notice tone="error">{state.error}</Notice>}
          </ConfirmationDialog>
        )}
        {recovery && <UploadRecovery job={job} state={state} close={() => setRecovery(false)} />}
      </section>
    );
  }
  return (
    <section className="job-editor" aria-label="当前任务">
      <header className="editor-header">
        <Button variant="ghost" className="task-detail-back" disabled={state.busy} onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          返回任务列表
        </Button>
        <div className="editor-identity">
          <h1 ref={headingRef} tabIndex={-1}>
            {job.title || job.name}
          </h1>
          <TaskStageBadge job={job} />
        </div>
        <nav className="task-detail-navigation" aria-label="任务详情导航">
          {navigation}
          <Button
            id="job-history"
            variant="ghost"
            onClick={(event) => setHistoryTrigger(event.currentTarget)}
          >
            <History size={15} aria-hidden="true" />
            执行记录
          </Button>
          <IconButton
            variant="ghost"
            label="打开任务文件夹"
            disabled={state.busy}
            onClick={() => void state.perform(() => publisherApi.openFolder(job.id))}
          >
            <FolderOpen size={17} aria-hidden="true" />
          </IconButton>
          {canDelete && (
            <IconButton
              variant="ghost"
              label="删除任务"
              disabled={state.busy || active}
              onClick={(event) => onDelete(event.currentTarget)}
            >
              <Trash2 size={16} aria-hidden="true" />
            </IconButton>
          )}
        </nav>
      </header>
      {(active || bucket === 'attention' || (resumingUpload && !done) || retry) && (
        <div className="vb-tray">
          <div className="editor-overview">
            {job.message && (
              <p
                className={job.state === 'error' && !retry ? 'error' : 'hint'}
                role={job.state === 'error' && !retry ? 'alert' : undefined}
                aria-label={job.state === 'error' && !retry ? '任务失败原因' : undefined}
              >
                {retry?.message ?? job.message}
              </p>
            )}
            <JobActivity job={job} retryPending={Boolean(retry)} presentation="status" />
            <div className="editor-banner-actions" role="group" aria-label="执行操作">
              {active && (
                <Button
                  disabled={state.busy}
                  onClick={() => void state.perform(publisherApi.pause)}
                >
                  暂停
                </Button>
              )}
              {bucket === 'attention' &&
                !retry &&
                !job.demo &&
                (repairAction ? (
                  <Button
                    disabled={state.busy}
                    onClick={(event) => void start(repairAction, event.currentTarget)}
                  >
                    {repairAction === 'download' ? '仅重试下载' : '仅重试素材准备'}
                  </Button>
                ) : resumingUpload ? (
                  publishButton(false)
                ) : (
                  <Button
                    disabled={state.busy}
                    onClick={(event) =>
                      void start(job.action ?? 'prepare', event.currentTarget, false)
                    }
                  >
                    {job.stage === 'download' && job.action === 'resource_publish'
                      ? '重试下载并继续原流程'
                      : '继续重试'}
                  </Button>
                ))}
              {job.upload_locked && !active && !done && (
                <Button disabled={state.busy} onClick={() => setRecovery(true)}>
                  核对上传结果
                </Button>
              )}
            </div>
            {job.upload_locked && !done && (
              <p className="hint">任务已绑定上传会话，素材与发布目标暂时锁定。</p>
            )}
            {(job.error_code.startsWith('ai_') || retry) && (
              <AiServiceStatus
                health={settings.ai_health}
                busy={state.busy}
                check={() => void state.perform(publisherApi.checkAi)}
              />
            )}
          </div>
        </div>
      )}
      {blocker && (
        <div
          className="editor-feedback"
          tabIndex={-1}
          ref={blockerFeedback}
          aria-label="上传前检查"
        >
          <Notice tone="error">
            <p>{blocker.message}</p>
            <Button
              id={needsChannelSettings(blocker.code) ? 'job-open-channels' : undefined}
              variant="ghost"
              onClick={() => {
                if (blocker.target === 'account' && needsChannelSettings(blocker.code))
                  openChannels?.();
                else if (blocker.target === 'recovery') setRecovery(true);
                else if (blocker.target === 'account') void state.perform(publisherApi.refresh);
                else focusIssue(blocker);
              }}
            >
              {blocker.target === 'recovery'
                ? '核对上传结果'
                : blocker.target === 'account' && needsChannelSettings(blocker.code)
                  ? '去发布频道'
                  : blocker.target === 'account'
                    ? '刷新账号授权'
                    : blocker.code === 'ai_request_pending'
                      ? '定位待核对的生成操作'
                      : '定位需要检查的设置'}
            </Button>
          </Notice>
        </div>
      )}
      {state.error &&
        !overwrite &&
        !uploadConfirm &&
        !recovery &&
        state.error !== job.message &&
        (paid.requests.length === 0 || state.error.includes('后台关键词')) && (
          <div className="editor-feedback" aria-label="任务操作反馈">
            <Notice tone="error">
              {state.error}
              {state.error.includes('后台关键词') && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    focusIssue({
                      code: 'source_tags_limit',
                      message: state.error,
                      target: 'content',
                    })
                  }
                >
                  调整后台关键词
                </Button>
              )}
            </Notice>
          </div>
        )}
      <TaskPaidRequests
        requests={active && !resolution ? [] : visiblePaidRequests}
        resolution={resolution}
        reason={
          (!overwrite && !uploadConfirm && !recovery ? state.error : '') ||
          (job.state === 'error' ? job.message : '')
        }
        disabled={disabled || changed || !!paid.error || !sessionScope}
        allowCoverRetry={allowCover}
        resolve={(request, retry) => void resolvePaid(request, retry)}
      />
      {paid.error && (
        <Notice tone="error">
          付费请求状态读取失败。{paid.error}{' '}
          <Button disabled={state.busy} onClick={paid.refresh}>
            重新读取请求状态
          </Button>
        </Notice>
      )}
      <form
        className="editor-form"
        noValidate
        onInvalidCapture={(event) => event.preventDefault()}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <TaskCopyTools
          job={job}
          state={state}
          content={content}
          dirty={changed}
          keywordBlock={keywordBlock}
          textBlocked={blocker?.code === 'text_approval_required'}
          runEdit={runEdit}
          adopted={(latest) => {
            adopt(latest);
            setBlocker(null);
            setNotice('发布文案已更新。');
          }}
          disabled={disabled}
        >
          {(tools) => (
            <div className="editor-body">
              <div className="editor-column editor-preview-column">
                <div className="vb-tray">
                  <section className="editor-card" aria-label="媒体预览">
                    <div className="editor-section-heading">
                      <h2>
                        <Image size={17} aria-hidden="true" />
                        媒体预览
                      </h2>
                      <IconButton
                        variant="ghost"
                        disabled={preview.loading}
                        label={
                          preview.loading
                            ? '正在读取预览…'
                            : preview.error
                              ? `重试${preview.kind === 'reference' ? '参考图' : '封面'}预览`
                              : '刷新当前预览'
                        }
                        onClick={() => void preview.show(preview.kind)}
                      >
                        <RefreshCw size={15} aria-hidden="true" />
                      </IconButton>
                    </div>
                    <div className="editor-readiness" aria-label="素材就绪状态">
                      <span id="job-video-readiness" tabIndex={-1}>
                        <StatusLabel pending={downloading} tone={video ? 'success' : 'neutral'}>
                          {downloading
                            ? '视频下载中'
                            : video
                              ? '视频已就绪'
                              : video === undefined
                                ? '视频待核实'
                                : !source
                                  ? '视频文件缺失'
                                  : '视频待下载'}
                        </StatusLabel>
                      </span>
                      <StatusLabel tone={cover ? 'success' : 'neutral'}>
                        {cover ? '封面已就绪' : cover === undefined ? '封面待核实' : '封面待补齐'}
                      </StatusLabel>
                      <StatusLabel tone={draft.title.trim() ? 'success' : 'neutral'}>
                        {draft.title.trim() ? '文案已就绪' : '文案待填写'}
                      </StatusLabel>
                    </div>
                    <div className="cover-preview">
                      {preview.image ? (
                        <img
                          src={preview.image}
                          width={1280}
                          height={720}
                          alt={preview.kind === 'cover' ? '发布封面预览' : '原剧参考画面'}
                        />
                      ) : (
                        <div className="cover-placeholder">
                          <Film size={28} aria-hidden="true" />
                          <p>
                            {preview.loading
                              ? '正在读取预览…'
                              : preview.error
                                ? '预览暂不可用'
                                : preview.kind === 'reference'
                                  ? '尚未选择参考图'
                                  : '尚无封面预览'}
                          </p>
                        </div>
                      )}
                    </div>
                    {preview.error && <Notice tone="error">{preview.error}</Notice>}
                    <p className="sr-only" role="status">
                      {preview.loading ? '正在读取预览…' : preview.image ? '预览已更新。' : ''}
                    </p>
                    {!done && (
                      <div className="editor-media-actions">
                        {allowCover && (
                          <Button
                            id="job-generate-cover"
                            disabled={disabled || job.demo || pendingCover}
                            onClick={(event) => void start('cover', event.currentTarget)}
                          >
                            <Sparkles size={15} aria-hidden="true" />
                            AI 生成封面
                          </Button>
                        )}
                        <Button
                          id="job-cover-import"
                          disabled={disabled}
                          onClick={(event) => chooseImage('cover', event.currentTarget)}
                        >
                          <Upload size={15} aria-hidden="true" />
                          导入封面
                        </Button>
                      </div>
                    )}
                    {!locked &&
                      modernMedia &&
                      draft.material_mode === 'ai_regenerate' &&
                      missingPoster && (
                        <div>
                          <p>原海报不可用，请补充用于生成海报的参考图。</p>
                          <Button
                            disabled={disabled}
                            onClick={(event) => chooseImage('reference', event.currentTarget)}
                          >
                            补充原始参考图
                          </Button>
                        </div>
                      )}
                    {!done && !modernMedia && (
                      <details className="editor-disclosure">
                        <summary>参考图高级设置</summary>
                        <div className="editor-disclosure-body">
                          {preview.kind === 'reference' && (
                            <p className="hint">正在预览参考图，发布封面保持独立。</p>
                          )}
                          <div className="editor-media-actions">
                            <Button
                              disabled={disabled}
                              onClick={(event) => chooseImage('reference', event.currentTarget)}
                            >
                              选择原剧参考图
                            </Button>
                            <Button
                              onClick={() =>
                                void preview.show(
                                  preview.kind === 'reference' ? 'cover' : 'reference',
                                )
                              }
                            >
                              <Eye size={15} aria-hidden="true" />
                              {preview.kind === 'reference' ? '查看发布封面' : '查看参考图'}
                            </Button>
                            <Button
                              disabled={disabled || !hasVideo || job.demo}
                              onClick={(event) => void start('reference', event.currentTarget)}
                            >
                              从视频提取参考
                            </Button>
                            {draft.material_mode === 'ai_regenerate' && cover && (
                              <Button
                                disabled={disabled}
                                onClick={(event) => void adoptCoverReference(event.currentTarget)}
                              >
                                用当前封面作参考图
                              </Button>
                            )}
                          </div>
                        </div>
                      </details>
                    )}
                  </section>
                </div>
                <div className="vb-tray">
                  <fieldset className="editor-card editor-publish-fields" disabled={disabled}>
                    <div className="editor-section-heading">
                      <h2>
                        <Send size={16} aria-hidden="true" />
                        发布目标
                      </h2>
                    </div>
                    <div className="field">
                      <label htmlFor="job-channel">目标频道</label>
                      <SelectControl
                        id="job-channel"
                        name="job-channel"
                        aria-label="目标频道"
                        value={targetKey}
                        disabled={disabled || Boolean(job.channel_id)}
                        onValueChange={(value) => {
                          const channel = settings.channels.find(
                            (item) => JSON.stringify([item.id, item.account_id]) === value,
                          );
                          update({
                            channel_id: channel?.id ?? '',
                            google_account_id: channel?.account_id ?? '',
                          });
                        }}
                      >
                        <option value={JSON.stringify(['', ''])}>请选择已授权频道</option>
                        {settings.channels.map((channel) => (
                          <option
                            value={JSON.stringify([channel.id, channel.account_id])}
                            key={JSON.stringify([channel.id, channel.account_id])}
                          >
                            {channelOptionLabel(channel, settings.channels)}
                          </option>
                        ))}
                        {draft.channel_id && !knownChannel && (
                          <option value={targetKey}>{draft.channel_id}（账号需重新授权）</option>
                        )}
                      </SelectControl>
                      {job.resource && <p className="hint">资源任务使用创建时绑定的授权频道。</p>}
                    </div>
                    <div className="editor-target-options">
                      <div className="field">
                        <label htmlFor="job-visibility">可见性</label>
                        <SelectControl
                          id="job-visibility"
                          aria-label="可见性"
                          disabled={disabled}
                          value={draft.visibility}
                          onValueChange={(value) =>
                            update({ visibility: jobSchema.shape.visibility.parse(value) })
                          }
                        >
                          <option value="private">私享</option>
                          <option value="unlisted">不公开</option>
                          <option value="public">公开发布</option>
                        </SelectControl>
                      </div>
                      {!job.audience && !locked && (
                        <div className="field">
                          {channelAudience ? (
                            <Button
                              id="job-audience-action"
                              disabled={disabled || changed}
                              onClick={async () => {
                                const result = await state.perform(
                                  () => saveTaskDraft(job, { audience: channelAudience }),
                                  undefined,
                                  sessionScope,
                                );
                                if (result.ok && mounted.current) {
                                  adopt(result.value);
                                  setBlocker(null);
                                  setNotice('已采用当前频道的儿童内容设置。');
                                }
                              }}
                            >
                              采用当前绑定频道的儿童内容设置（
                              {channelAudience === 'kids' ? '专为儿童制作' : '不是专为儿童制作'}）
                            </Button>
                          ) : (
                            <>
                              <p>
                                此历史任务缺少受众。请到「发布频道」核对绑定频道并设置儿童内容选项。
                              </p>
                              {openChannels && (
                                <Button id="job-audience-action" onClick={openChannels}>
                                  去发布频道
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </fieldset>
                </div>
              </div>
              <div className="editor-column">
                {!done && !locked && (
                  <div className="vb-tray">
                    <section className="editor-card editor-ai" aria-label="素材准备">
                      <div className="editor-section-heading">
                        <h2>
                          <Sparkles size={16} aria-hidden="true" />
                          素材准备
                        </h2>
                      </div>
                      <div className="editor-tools">
                        <Button
                          id="job-prepare"
                          variant="primary"
                          disabled={disabled || job.demo || pendingText || pendingCover}
                          onClick={(event) => void start('prepare', event.currentTarget)}
                        >
                          {prepareLabel}
                        </Button>
                        <Button
                          id="job-generate-text"
                          disabled={disabled || job.demo || pendingText}
                          onClick={(event) => void start('text', event.currentTarget)}
                        >
                          {source ? '仅重写文案' : '生成文案'}
                        </Button>
                        {source && !draft.material_mode && publicationCapable && (
                          <Button
                            disabled={disabled}
                            onClick={(event) =>
                              tools.apply(
                                { kind: 'apply', job: job.id, regenerate: false },
                                event.currentTarget,
                              )
                            }
                          >
                            应用原视频资料
                          </Button>
                        )}
                        {!source && template && draft.channel_id && (
                          <Button
                            disabled={disabled || job.demo}
                            onClick={(event) =>
                              tools.apply(
                                { kind: 'apply', job: job.id, regenerate: false },
                                event.currentTarget,
                              )
                            }
                          >
                            应用频道模板
                          </Button>
                        )}
                        {!source && canDelete && draft.publication_required && (
                          <Button
                            variant="ghost"
                            disabled={disabled || job.demo}
                            onClick={() => update({ publication_required: false })}
                          >
                            切换手动文案
                          </Button>
                        )}
                      </div>
                    </section>
                  </div>
                )}
                <div className="vb-tray">
                  <section className="editor-card editor-copy-fields" aria-label="发布文案">
                    <div className="editor-section-heading">
                      <h2>发布文案</h2>
                    </div>
                    <div className="field">
                      <div className="editor-label-row">
                        <label htmlFor="job-title">发布标题</label>
                        <span className="hint" id="job-title-count">
                          {Array.from(draft.title).length} / 100
                        </span>
                      </div>
                      <Input
                        id="job-title"
                        name="job-title"
                        maxLength={200}
                        value={draft.title}
                        disabled={disabled}
                        autoComplete="off"
                        placeholder="输入发布标题…"
                        aria-describedby="job-title-count"
                        onChange={(event) =>
                          update({ title: Array.from(event.target.value).slice(0, 100).join('') })
                        }
                      />
                    </div>
                    <div className="field">
                      <div className="editor-label-row">
                        <label htmlFor="job-description">视频简介</label>
                        {descriptionCount}
                      </div>
                      <Textarea
                        id="job-description"
                        name="job-description"
                        rows={7}
                        autoComplete="off"
                        aria-describedby="job-description-count"
                        aria-invalid={descriptionBytes > 5000}
                        value={draft.description}
                        disabled={disabled}
                        placeholder="简要介绍视频内容与看点…"
                        onChange={(event) => update({ description: event.target.value })}
                      />
                    </div>
                    {publicationCapable && (
                      <div className="field">
                        <div className="editor-label-row">
                          <label htmlFor="job-hashtags">发布话题标签</label>
                          <span className="hint" id="job-hashtags-hint">
                            {countPublicationHashtags(
                              draft.title,
                              draft.description,
                              draft.hashtags,
                            )}{' '}
                            / 60
                          </span>
                        </div>
                        <Textarea
                          id="job-hashtags"
                          name="job-hashtags"
                          rows={2}
                          autoComplete="off"
                          spellCheck={false}
                          aria-describedby="job-hashtags-hint"
                          placeholder="#短剧 #剧情 #ChineseDrama…"
                          value={draft.hashtags_text}
                          disabled={disabled}
                          onChange={(event) => hashtags(event.target.value)}
                        />
                      </div>
                    )}
                    {tools.exceptions}
                    {needsFacts && (
                      <div className="field">
                        <label htmlFor="job-facts">AI 创作依据</label>
                        <Textarea
                          id="job-facts"
                          name="job-facts"
                          autoComplete="off"
                          aria-describedby="job-facts-help"
                          rows={3}
                          disabled={disabled}
                          value={draft.facts}
                          placeholder="描述人物、主要冲突和关键转折…"
                          onChange={(event) => update({ facts: event.target.value })}
                        />
                        <p className="hint" id="job-facts-help">
                          旧版任务生成文案需至少 30 字原剧事实。
                        </p>
                      </div>
                    )}
                    <details
                      className="editor-disclosure"
                      open={advanced}
                      onToggle={(event) => setAdvanced(event.currentTarget.open)}
                    >
                      <summary>原片资料</summary>
                      <div className="editor-disclosure-body">
                        {source && (
                          <SourceMetadataDetails
                            materialMode={draft.material_mode}
                            mode={job.source_mode ?? 'channel_rules'}
                            metadata={job.source_metadata}
                            unified={Boolean(job.text_policy)}
                          />
                        )}
                        {job.name && (
                          <p className="hint">
                            原文件名 <span aria-label="原文件名">{job.name}</span>
                          </p>
                        )}
                      </div>
                    </details>
                  </section>
                </div>
              </div>
            </div>
          )}
        </TaskCopyTools>
        <footer className="editor-footer" aria-label="任务操作">
          <div className="editor-save-actions">
            <span role="status">{notice || (changed ? '有尚未保存的修改' : '当前内容已保存')}</span>
            {changed && (
              <Button variant="ghost" disabled={state.busy} onClick={discard}>
                放弃修改
              </Button>
            )}
            {!done && (
              <Button
                id="job-save"
                type="submit"
                disabled={disabled || (!changed && job.material_mode === draft.material_mode)}
              >
                保存草稿
              </Button>
            )}
          </div>
          <div className="editor-task-actions">
            {done
              ? job.youtube_id && (
                  <Button variant="primary" disabled={state.busy} onClick={studio}>
                    在 Studio 查看
                  </Button>
                )
              : !active &&
                !retry &&
                !job.demo && (
                  <>
                    {!locked && bucket === 'draft' && (
                      <Button
                        variant="primary"
                        disabled={state.busy || pendingText || pendingCover}
                        onClick={(event) => void start('prepare', event.currentTarget)}
                      >
                        一键准备素材
                      </Button>
                    )}
                    {(!resumingUpload || bucket !== 'attention') &&
                      publishButton(bucket !== 'draft' || locked)}
                  </>
                )}
          </div>
        </footer>
      </form>
      {historyTrigger && (
        <TaskExecutionHistoryDialog
          job={job}
          trigger={historyTrigger}
          close={() => setHistoryTrigger(null)}
        />
      )}
      {overwrite && (
        <ConfirmationDialog
          title={overwrite.title}
          busy={state.busy}
          cancel={() => setOverwrite(null)}
          confirmLabel="继续更新"
          returnFocus={overwrite.trigger}
          confirm={() =>
            void overwrite.action().then((ok) => {
              if (ok && mounted.current) setOverwrite(null);
            })
          }
        >
          <p>{overwrite.description ?? '此操作可能替换已有文案或图片。'}</p>
          {state.error && <Notice tone="error">{state.error}</Notice>}
        </ConfirmationDialog>
      )}
      {uploadConfirm && (
        <TaskPublishDialog
          previews={[uploadConfirm.preview]}
          channels={settings.channels}
          busy={state.busy}
          error={state.error}
          confirm={() => void submitUpload()}
          close={() => setUploadConfirm(null)}
          trigger={uploadConfirm.trigger}
        />
      )}
      {recovery && <UploadRecovery job={job} state={state} close={() => setRecovery(false)} />}
    </section>
  );
}
