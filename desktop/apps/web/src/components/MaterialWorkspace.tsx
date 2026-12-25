import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useSourceVerification } from './SourceVerification';
import { flushSync } from 'react-dom';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Film,
  FolderOpen,
  MoreHorizontal,
  Plus,
  Search,
  Sparkles,
  Wallet,
} from 'lucide-react';
import type {
  Action,
  BatchAction,
  Job,
  JobView,
  PublisherSnapshot,
} from '../../../../contracts/publisher';
import { localWorkspaceApi } from '../api/local-workspace';
import { publisherApi, publisherError } from '../api/publisher';
import {
  previewTaskPublish,
  publishErrorCode,
  publishManualTasks,
  confirmTaskPublish,
  type ReadyTaskPublish,
  restoreLegacyTasks,
  type TaskUploadBlocker,
} from '../api/task-workspace';
import {
  classifyTaskBucket,
  canImportRemoteCover,
  hasGeneratedAiCopy,
  needsUploadRetry,
  taskBatchOptions,
  taskBuckets,
  taskChannel,
  taskPublicationConfig,
  taskPrimaryAction,
  taskSource,
  taskSourceLabels,
  taskTimes,
  taskVisibility,
  type TaskBucket,
} from '../domain/task-presentation';
import { useJobPreview } from '../hooks/useJobPreview';
import { useDraftRequest } from '../hooks/useDraftNavigation';
import type { PublisherState } from '../hooks/usePublisher';
import { useTransientMessage } from '../hooks/useTransientMessage';
import type { WorkspaceView } from '../hooks/useWorkspaceView';
import { channelOptionLabel } from './channelLabel';
import { JobActivity } from './JobActivity';
import {
  batchContainsJob,
  ownsAutomationJob,
  stableBatch,
  recoveryWaitText,
} from '../domain/automation-member';
import { useOriginalBatch } from '../hooks/useOriginalBatch';
import { AutomationTaskDetail } from './AutomationTaskDetail';
import { JobEditor } from './JobEditor';
import { TaskDeletionDialog } from './TaskDeletionDialog';
import { TaskStageBadge } from './TaskStageBadge';
import { TaskPublishDialog } from './TaskPublishDialog';
import { UploadRecovery } from './UploadRecovery';
import { GenerationFee, useBillingCenter } from './PublisherBillingPrices';
import type { YouTubeCreditsSummary } from './WorkspaceAccount';
import {
  Button,
  CheckboxInput,
  ConfirmationDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Notice,
  SelectControl,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
} from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';

const pageSize = 50;
const buckets = Object.keys(taskBuckets) as TaskBucket[];
const batchLabels = { prepare: '批量准备', upload: '批量发布', resume: '批量重试' };

function formatThumbClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function shortJobCode(id: string): string {
  const clean = id.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!clean) return '0001';
  return clean.slice(-4).padStart(4, '0');
}

function TaskThumbnail({
  job,
  fallbackDuration,
}: {
  job: JobView;
  fallbackDuration?: number | null;
}) {
  const preview = useJobPreview(job.id, job.cover_path);
  const seconds = [job.duration, fallbackDuration].find(
    (value): value is number => value != null && Number.isFinite(value) && value > 0,
  );
  const badge =
    seconds !== undefined
      ? formatThumbClock(seconds)
      : /^[1-9]\d*\s*[×x]\s*[1-9]\d*$/u.test(job.resolution.trim())
        ? job.resolution
        : '';
  return (
    <span className="task-thumbnail" data-empty={!preview.image ? 'true' : undefined}>
      {preview.image ? (
        <img loading="lazy" width={64} height={36} src={preview.image} alt="" />
      ) : (
        <span className="task-thumb-emblem" aria-hidden="true">
          <Film size={13} strokeWidth={1.65} />
        </span>
      )}
      {badge && (
        <span className="task-thumb-duration" translate="no" aria-hidden="true">
          {badge}
        </span>
      )}
    </span>
  );
}

function TaskTableHeader({ selectPage }: { selectPage?: ReactNode }) {
  return (
    <TableHeader>
      <TableRow>
        <TableHead className="selection-cell" aria-label="选择">
          {selectPage}
        </TableHead>
        <TableHead className="video-column">视频素材与绑定频道</TableHead>
        <TableHead className="task-config-column">发布配置</TableHead>
        <TableHead className="pipeline-column">进度</TableHead>
        <TableHead className="task-status-column">状态</TableHead>
        <TableHead className="task-time-column">时间</TableHead>
        <TableHead className="row-action">操作</TableHead>
      </TableRow>
    </TableHeader>
  );
}

function TaskTableViewport({ children }: { children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const table = viewport.current;
    const page = table?.closest('main');
    if (!table || !page) return;

    const update = () => {
      if (table.scrollWidth <= table.clientWidth) {
        table.style.removeProperty('--task-header-offset');
        return;
      }
      // The horizontal overflow ancestor also becomes the sticky reference on the vertical axis.
      const offset = page.getBoundingClientRect().top - table.getBoundingClientRect().top;
      const zoom = table.currentCSSZoom || 1;
      table.style.setProperty('--task-header-offset', `${Math.max(0, offset) / zoom}px`);
    };
    const observer = new ResizeObserver(update);
    observer.observe(table);
    page.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      page.removeEventListener('scroll', update);
    };
  }, []);

  return (
    <div
      className="task-table-scroll"
      tabIndex={0}
      role="region"
      aria-label="任务表格"
      ref={viewport}
    >
      {children}
    </div>
  );
}

function TaskPublicationCell({ job, batchOwned }: { job: JobView; batchOwned: boolean }) {
  const { theater, visibility, source } = taskPublicationConfig(job, batchOwned);
  return (
    <TableCell className="task-config-column">
      <div className="task-config-row">
        {theater && (
          <span className="task-theater" aria-label={theater === 'en' ? '英文剧场' : '中文剧场'}>
            {theater === 'en' ? '英文' : '中文'}
          </span>
        )}
        <span className="task-visibility-chip" data-visibility={visibility}>
          {taskVisibility[visibility]}
        </span>
      </div>
      <span className="task-source-label">{source}</span>
    </TableCell>
  );
}

function JobTime({ label, seconds }: { label: '创建' | '发布' | '更新'; seconds: number }) {
  const date = new Date(seconds * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const caption = `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return (
    <div className="task-time-entry">
      <span>{label}</span>{' '}
      <time dateTime={date.toISOString()} title={`${caption}:${pad(date.getSeconds())}`}>
        {caption}
      </time>
    </div>
  );
}

function TaskTimeCell({ job }: { job: JobView }) {
  const { created, published, updated } = taskTimes(job);
  return (
    <TableCell className="task-time-column">
      {created > 0 && <JobTime label="创建" seconds={created} />}
      {published > 0 && <JobTime label="发布" seconds={published} />}
      {updated > 0 && <JobTime label="更新" seconds={updated} />}
      {!created && !published && !updated && <span className="task-source-label">—</span>}
    </TableCell>
  );
}

type RowAction = 'download' | 'prepare' | 'folder' | 'recovery' | 'delete' | 'archive';
function TaskRowMenu({
  job,
  busy,
  canDelete,
  owned,
  canRecover,
  canArchive,
  onAction,
}: {
  job: JobView;
  busy: boolean;
  canDelete: boolean;
  owned: boolean;
  canRecover: boolean;
  canArchive: boolean;
  onAction: (action: RowAction, trigger: HTMLButtonElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const actionClosing = useRef(false);
  const [open, setOpen] = useState(false);
  const stage = classifyTaskBucket(job);
  const choose = (action: RowAction) => {
    actionClosing.current = true;
    flushSync(() => setOpen(false));
    trigger.current?.focus({ preventScroll: true });
    onAction(action, trigger.current);
  };
  return (
    <DropdownMenu open={open && !busy} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="task-row-more"
          ref={trigger}
          disabled={busy}
          aria-label={`更多操作 ${job.title || job.name}`}
        >
          <MoreHorizontal size={15} strokeWidth={1.85} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (actionClosing.current) {
            actionClosing.current = false;
            event.preventDefault();
          }
        }}
      >
        {!owned && stage === 'draft' && job.source_url && !job.demo && !job.upload_locked && (
          <DropdownMenuItem onSelect={() => choose('download')}>仅下载视频</DropdownMenuItem>
        )}
        {!owned && stage === 'publishable' && !job.upload_locked && (
          <DropdownMenuItem onSelect={() => choose('prepare')}>重新准备素材</DropdownMenuItem>
        )}
        {canRecover && (
          <DropdownMenuItem onSelect={() => choose('recovery')}>核对上传结果</DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => choose('folder')}>打开任务文件夹</DropdownMenuItem>
        {canArchive && (
          <DropdownMenuItem onSelect={() => choose('archive')}>归档任务</DropdownMenuItem>
        )}
        {stage !== 'active' && canDelete && (
          <DropdownMenuItem variant="destructive" onSelect={() => choose('delete')}>
            删除任务
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type PendingBatch = { action: Exclude<BatchAction, 'upload'>; jobs: Job[]; skipped: number };
type UploadRequest = {
  previews: ReadyTaskPublish[];
  sessionScope: string | undefined;
  skipped: number;
  batch: boolean;
  trigger: HTMLElement;
};
type RowTarget = { id: string; kind: 'title' | 'edit' | 'primary' };

function splitPointsDisplay(raw?: string | number) {
  if (raw === undefined || raw === null || raw === '') return null;
  const text = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  const [intPart, decPart] = text.split('.');
  const num = Number(intPart);
  const grouped = Number.isFinite(num) ? num.toLocaleString('en-US') : intPart;
  const decimal =
    decPart !== undefined
      ? `.${decPart.slice(0, 2).padEnd(2, '0')}`
      : typeof raw === 'number' && !Number.isInteger(raw)
        ? `.${raw.toFixed(2).split('.')[1]}`
        : '.00';
  return { intPart: grouped, decPart: decimal };
}

function pipelineStageStep(
  job: JobView,
  youtube = false,
): { step: number; label: string; running: boolean } {
  const running = ['queued', 'running', 'waiting'].includes(job.state);
  if (job.state === 'done' || job.stage === 'complete')
    return { step: 6, label: '已发布', running: false };
  if (
    ['creating', 'uploading', 'uploaded', 'thumbnail', 'processing', 'publishing'].includes(
      job.stage,
    )
  )
    return { step: 5, label: '上传核对', running };
  const usesAiCopy = youtube || job.material_mode === 'ai_regenerate';
  const generated = usesAiCopy ? hasGeneratedAiCopy(job, youtube) : Boolean(job.title.trim());
  if (
    usesAiCopy &&
    !running &&
    !generated &&
    !(job.video_available ?? Boolean(job.video_path)) &&
    !(job.cover_available ?? Boolean(job.cover_path))
  )
    return { step: 1, label: '片源准备', running };
  if (job.stage === 'cover' || job.cover_available === true)
    return { step: 4, label: '封面合成', running };
  if (job.stage === 'text' || generated) return { step: 3, label: '文案准备', running };
  if (job.stage === 'reference') return { step: 2, label: '参考取帧', running };
  return { step: 1, label: '片源准备', running };
}

export function MaterialWorkspace({
  snapshot,
  state,
  youtubeCredits,
  reportDirty,
  view,
  openResources,
  openBatch,
  openChannels,
}: {
  snapshot: PublisherSnapshot;
  state: PublisherState;
  youtubeCredits?: YouTubeCreditsSummary | null;
  reportDirty: (dirty: boolean) => void;
  view: WorkspaceView;
  openResources: (automatic?: boolean) => void;
  openBatch: (job: string) => void;
  openChannels?: () => void;
}) {
  const billing = useBillingCenter();
  const verification = useSourceVerification();
  const { selected, setSelected, selection, setSelection, search, setSearch, filter, setFilter } =
    view;
  const request = useDraftRequest();
  const [notice, setNotice] = useTransientMessage();
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupStatus, setCleanupStatus] = useState<'clear' | 'failed' | 'unavailable'>('clear');
  const [cleanupRead, setCleanupRead] = useState(0);
  const [recoverId, setRecoverId] = useState<string | null>(null);
  const [batch, setBatch] = useState<PendingBatch | null>(null);
  const [upload, setUpload] = useState<UploadRequest | null>(null);
  const [blocker, setBlocker] = useState<TaskUploadBlocker | null>(null);
  const dialogTrigger = useRef<HTMLElement | null>(null);
  const deletedSelection = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const returnTarget = useRef<RowTarget | null>(null);
  const displayed = useRef<string | null>(null);
  const sessionScope = snapshot.account.session_scope ?? undefined;
  const youtube = snapshot.account.workspace_provider === 'youtube';
  const localCapable = snapshot.workspace_features.includes('local_workspace_v1');
  const channels = snapshot.settings?.channels ?? [];
  const current = snapshot.jobs.find((job) => job.id === selected);
  const currentId = current?.id ?? null;
  const recovery = snapshot.jobs.find((job) => job.id === recoverId);
  const visibleBatch = snapshot.automation?.batch;
  const recoveryWait = snapshot.automation?.recovery_wait;
  const original = useOriginalBatch(current, visibleBatch, state.busy);
  const owningBatch = (job: JobView) =>
    batchContainsJob(visibleBatch, job.id)
      ? visibleBatch
      : current?.id === job.id
        ? original.batch
        : undefined;
  const owned = (job: JobView) => ownsAutomationJob(visibleBatch, job);
  const canManage = (job: JobView) => {
    if (!owned(job)) return true;
    const batch = owningBatch(job);
    return !!batch && ['completed', 'ended'].includes(batch.state) && !batch.manual_retry;
  };
  const canArchive = (job: JobView) =>
    owned(job) &&
    canManage(job) &&
    !job.archived &&
    classifyTaskBucket(job) !== 'active' &&
    (job.state === 'done' || (!job.upload_locked && !job.youtube_id)) &&
    snapshot.workspace_features.includes('archive_jobs');
  const archive = (job: JobView) =>
    state.perform(() => publisherApi.archiveJobs([job.id], true), undefined, sessionScope);
  const canRecover = (job: JobView) => {
    if (
      state.readError ||
      !job.upload_locked ||
      ['active', 'done'].includes(classifyTaskBucket(job))
    )
      return false;
    if (!owned(job)) return true;
    const batch = owningBatch(job);
    return !!batch && stableBatch(batch, !!state.backgroundWork?.tasks);
  };
  const recoveryBatch = recovery ? owningBatch(recovery) : undefined;
  const recoveryAllowed = !!recovery && canRecover(recovery);
  const blockedDelete =
    deleteIds && snapshot.jobs.some((job) => deleteIds.includes(job.id) && !canManage(job));
  useEffect(() => {
    if (recoverId && !recoveryAllowed) setRecoverId(null);
    if (blockedDelete) setDeleteIds(null);
  }, [recoverId, recoveryAllowed, blockedDelete]);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [sessionScope]);
  useEffect(() => {
    if (!localCapable || cleanupOpen || deleteIds) return;
    let active = true;
    void localWorkspaceApi
      .deleted()
      .then((records) => {
        if (active)
          setCleanupStatus(
            records.some((record) => record.files.some((file) => file.state === 'failed'))
              ? 'failed'
              : 'clear',
          );
      })
      .catch(() => {
        if (active) setCleanupStatus('unavailable');
      });
    return () => {
      active = false;
    };
  }, [sessionScope, localCapable, cleanupOpen, deleteIds, cleanupRead]);
  useLayoutEffect(() => {
    if (!deleteIds && deletedSelection.current) {
      deletedSelection.current = false;
      heading.current?.focus();
    }
  }, [deleteIds]);

  const visible = snapshot.jobs.filter(
    (job) =>
      (filter === 'all' || classifyTaskBucket(job) === filter) &&
      (!view.channel || JSON.stringify([job.channel_id, job.google_account_id]) === view.channel) &&
      `${job.name} ${job.title} ${job.source_title} ${job.source_url} ${taskSourceLabels[taskSource(job)]}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
  );
  const activity =
    view.sort === 'active' ? new Map(visible.map((job) => [job.id, taskTimes(job)])) : null;
  visible.sort((a, b) => {
    if (view.sort === 'title')
      return (
        (a.title || a.name).localeCompare(b.title || b.name, 'zh-CN') || a.id.localeCompare(b.id)
      );
    if (activity) {
      const left = activity.get(a.id);
      const right = activity.get(b.id);
      return (
        (right?.activity ?? 0) - (left?.activity ?? 0) ||
        (right?.created ?? 0) - (left?.created ?? 0) ||
        a.id.localeCompare(b.id)
      );
    }
    return (
      (view.sort === 'oldest' ? a.created - b.created : b.created - a.created) ||
      a.id.localeCompare(b.id)
    );
  });
  const counts: Record<TaskBucket, number> = {
    all: snapshot.jobs.length,
    draft: 0,
    active: 0,
    publishable: 0,
    attention: 0,
    done: 0,
  };
  snapshot.jobs.forEach((job) => counts[classifyTaskBucket(job)]++);
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const page = Math.min(view.page, pages);
  const rows = visible.slice((page - 1) * pageSize, page * pageSize);
  const position = visible.findIndex((job) => job.id === selected);
  const query = JSON.stringify([page, search, filter, view.channel, view.sort]);
  const lastQuery = useRef(query);
  useLayoutEffect(() => {
    if ((currentId && !youtube) || !list.current) return;
    const scroller = list.current.closest('main');
    if (!scroller) return;
    const top = lastQuery.current === query ? view.scroll : 0;
    lastQuery.current = query;
    scroller.scrollTop = top;
    if (top !== view.scroll) view.setScroll(top);
    const remember = () => view.setScroll(scroller.scrollTop);
    scroller.addEventListener('scroll', remember, { passive: true });
    return () => scroller.removeEventListener('scroll', remember);
  }, [currentId, youtube, query]);

  useLayoutEffect(() => {
    const previous = displayed.current;
    if (previous === currentId) return;
    displayed.current = currentId;
    if (currentId) {
      if (!youtube) heading.current?.closest('main')?.scrollTo(0, 0);
      if (!blocker) (youtube ? detailHeading : heading).current?.focus();
    } else if (previous) {
      const target = returnTarget.current ?? { id: previous, kind: 'edit' };
      const button = rowButtons.current.get(JSON.stringify([target.id, target.kind]));
      if (button) {
        button.focus({ preventScroll: true });
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else heading.current?.focus();
    }
  }, [currentId, youtube, blocker]);

  const rememberRow = (id: string, kind: RowTarget['kind'], node: HTMLButtonElement | null) => {
    const key = JSON.stringify([id, kind]);
    if (node) rowButtons.current.set(key, node);
    else rowButtons.current.delete(key);
  };
  const select = (id: string | null, kind?: RowTarget['kind']) =>
    request(() => {
      if (id) returnTarget.current = { id, kind: kind ?? returnTarget.current?.kind ?? 'edit' };
      setBlocker(null);
      state.dismissError();
      setSelected(id);
    });
  const openBlocked = (job: Job, issue: TaskUploadBlocker) => {
    if (!mounted.current) return;
    returnTarget.current = { id: job.id, kind: 'primary' };
    setBlocker(issue);
    setSelected(job.id);
  };
  const askDelete = (ids: string[], trigger: HTMLElement | null) => {
    dialogTrigger.current = trigger;
    setDeleteIds(ids);
  };
  const scopedRun = (operation: () => Promise<number>) =>
    state.perform(operation, undefined, sessionScope);
  const runTask = (job: JobView, action: Action) =>
    scopedRun(async () => {
      await restoreLegacyTasks([job]);
      if (
        !job.upload_locked &&
        job.text_policy &&
        job.reviewed &&
        (action === 'prepare' || action === 'text')
      )
        await publisherApi.saveJob(job.id, { reviewed: false });
      return publisherApi.runJob(job.id, action);
    });
  const publish = async (jobs: JobView[], batchMode: boolean, trigger: HTMLElement) => {
    if (!jobs.length) return;
    if (youtube) {
      const failure: { blocker?: TaskUploadBlocker } = {};
      const result = await scopedRun(async () => {
        try {
          return await publishManualTasks(
            jobs.map((job) => job.id),
            sessionScope,
          );
        } catch (error) {
          const code = publishErrorCode(error);
          if (
            jobs.length === 1 &&
            [
              'upload_recovery_required',
              'ai_request_pending',
              'publication_validation',
              'publish_validation',
              'text_approval_required',
              'source_metadata_changed',
              'publish_cover_invalid',
              'source_tags_limit',
              'review_required',
            ].includes(code)
          ) {
            failure.blocker = {
              code,
              message: publisherError(error),
              target: code === 'upload_recovery_required' ? 'recovery' : 'content',
            };
          }
          throw error;
        }
      });
      if (result.ok && mounted.current) {
        setNotice(`已将 ${result.value} 个任务加入队列。`);
        if (batchMode)
          setSelection(
            (previous) => new Set([...previous].filter((id) => !jobs.some((job) => job.id === id))),
          );
      } else if (mounted.current && failure.blocker) {
        if (failure.blocker.target === 'recovery') setRecoverId(jobs[0].id);
        else openBlocked(jobs[0], failure.blocker);
      }
      return;
    }
    const result = await state.perform(
      async () => {
        const previews: ReadyTaskPublish[] = [];
        for (const job of jobs) {
          const preview = await previewTaskPublish(job.id, sessionScope);
          if (!preview.ready) return { job, blocker: preview.blocker };
          previews.push(preview);
        }
        return { previews };
      },
      undefined,
      sessionScope,
    );
    if (!result.ok || !mounted.current) return;
    if (result.value.blocker) {
      openBlocked(result.value.job, result.value.blocker);
      return;
    }
    setUpload({
      previews: result.value.previews,
      sessionScope,
      skipped: batchMode ? selection.size - jobs.length : 0,
      batch: batchMode,
      trigger,
    });
  };
  const confirmUpload = async () => {
    if (!upload) return;
    const result = await state.perform(
      () =>
        confirmTaskPublish(
          upload.previews.map(({ guard }) => guard),
          upload.sessionScope,
        ),
      undefined,
      upload.sessionScope,
    );
    if (result.ok && mounted.current) {
      setNotice(`已将 ${result.value} 个任务加入队列。`);
      setUpload(null);
      if (upload.batch)
        setSelection(
          (previous) =>
            new Set(
              [...previous].filter((id) => !upload.previews.some(({ job }) => job.id === id)),
            ),
        );
    }
  };
  const selectedJobs = snapshot.jobs.filter((job) => selection.has(job.id));
  const manual = selectedJobs.filter((job) => !owned(job));
  const admissible = manual.filter(
    (job) => !job.demo && !job.archived && (!job.upload_locked || job.youtube_id),
  );
  const subsets = youtube
    ? {
        prepare: admissible.filter((job) => classifyTaskBucket(job) === 'draft'),
        upload: admissible.filter((job) => classifyTaskBucket(job) === 'publishable'),
        resume: admissible.filter((job) => classifyTaskBucket(job) === 'attention'),
      }
    : taskBatchOptions(manual, channels);
  const startBatch = (action: BatchAction, trigger: HTMLElement) => {
    const jobs = subsets[action];
    if (youtube || action === 'upload') void publish(jobs, true, trigger);
    else {
      dialogTrigger.current = trigger;
      setBatch({ action, jobs, skipped: selection.size - jobs.length });
    }
  };
  const confirmBatch = async () => {
    if (!batch) return;
    const result = await scopedRun(async () => {
      const fresh = await publisherApi.snapshot();
      if (sessionScope && fresh.account.session_scope !== sessionScope)
        throw { code: 'session_changed', message: '登录状态已变化，请重新选择任务。' };
      const latest = taskBatchOptions(
        fresh.jobs.filter(
          (job) =>
            !ownsAutomationJob(fresh.automation?.batch, job) &&
            batch.jobs.some((item) => item.id === job.id),
        ),
        fresh.settings?.channels ?? [],
      )[batch.action];
      if (latest.length !== batch.jobs.length)
        throw { code: 'job_changed', message: '部分任务状态已变化，请关闭后重新选择操作。' };
      await restoreLegacyTasks(latest);
      if (batch.action === 'prepare') {
        for (const job of latest) {
          if (job.text_policy && job.reviewed)
            await publisherApi.saveJob(job.id, { reviewed: false });
        }
      }
      return publisherApi.runBatch(
        latest.map((job) => job.id),
        batch.action,
      );
    });
    if (result.ok && mounted.current) {
      setNotice(`已将 ${result.value} 个任务加入队列。`);
      setSelection(
        (previous) =>
          new Set([...previous].filter((id) => !batch.jobs.some((job) => job.id === id))),
      );
      setBatch(null);
    }
  };
  const primary = (job: JobView, trigger: HTMLElement) => {
    if (owned(job)) {
      openBatch(job.id);
      return;
    }
    const { action } = taskPrimaryAction(job, youtube);
    if (action === 'studio')
      void state.perform(() => publisherApi.openYoutube(job.id), undefined, sessionScope);
    else if (action === 'pause') void state.perform(publisherApi.pause, undefined, sessionScope);
    else if (action === 'recovery') setRecoverId(job.id);
    else if (action === 'upload' || action === 'manual_publish')
      void publish([job], false, trigger);
    else void runTask(job, action);
  };
  const cleanupButton = localCapable && cleanupStatus !== 'clear' && (
    <Button
      variant="ghost"
      className="task-cleanup-button"
      disabled={state.busy}
      onClick={(event) => {
        if (cleanupStatus === 'unavailable') {
          setCleanupRead((previous) => previous + 1);
          return;
        }
        dialogTrigger.current = event.currentTarget;
        setCleanupOpen(true);
      }}
    >
      {cleanupStatus === 'failed' ? '有残留文件未完成清理 · 查看并重试' : '清理状态读取失败 · 重试'}
    </Button>
  );
  const creationActions = () => {
    const batchCount = visibleBatch?.members.length ?? 0;
    return (
      <div className="task-create-actions" role="group" aria-label="创建任务">
        <Button
          className="task-secondary-action"
          disabled={state.busy}
          onClick={() => {
            const firstBatchJob = visibleBatch?.members.find((member) => member.job_id)?.job_id;
            if (firstBatchJob && !(youtube && visibleBatch?.state === 'preview'))
              openBatch(firstBatchJob);
            else openResources(true);
          }}
        >
          <Sparkles size={14} aria-hidden="true" />
          自动批次准备{batchCount > 0 ? ` (${batchCount})` : ''}
        </Button>
        <Button variant="primary" onClick={() => openResources()}>
          <Plus size={15} aria-hidden="true" />
          去资源库选片
        </Button>
      </div>
    );
  };
  const filtered = Boolean(search || filter !== 'all' || view.channel || view.sort !== 'newest');
  const reset = () => {
    setSearch('');
    setFilter('all');
    view.setChannel('');
    view.setSort('newest');
    view.setPage(1);
  };
  const pageIds = rows.map((job) => job.id);
  const allChecked = pageIds.length > 0 && pageIds.every((id) => selection.has(id));
  const chooseIds = (ids: string[], checked: boolean) =>
    setSelection((previous) => {
      const next = new Set(previous);
      ids.forEach((id) => (checked ? next.add(id) : next.delete(id)));
      return next;
    });
  useEffect(() => {
    if (!youtube || !currentId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || state.busy) return;
      if (document.querySelector('dialog[open], [role="dialog"]')) return;
      event.preventDefault();
      select(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [youtube, currentId, state.busy]);

  let detailView: ReactNode = null;
  if (current && snapshot.settings) {
    const navigation =
      visible.length > 1 || !youtube ? (
        <div className="task-detail-stepper" role="group" aria-label="按当前列表切换任务">
          <IconButton
            label="上一条任务"
            variant="ghost"
            disabled={state.busy || position <= 0}
            onClick={() => select(visible[position - 1].id)}
          >
            <ChevronLeft size={17} aria-hidden="true" />
          </IconButton>
          <output
            className="task-detail-position"
            aria-label={
              position < 0
                ? '当前任务不在筛选结果中'
                : `当前列表第 ${position + 1} 条，共 ${visible.length} 条`
            }
          >
            {position < 0 ? '列表外' : `${position + 1}/${visible.length}`}
          </output>
          <IconButton
            label="下一条任务"
            variant="ghost"
            disabled={state.busy || position < 0 || position >= visible.length - 1}
            onClick={() => select(visible[position + 1].id)}
          >
            <ChevronRight size={17} aria-hidden="true" />
          </IconButton>
        </div>
      ) : null;
    detailView = owned(current) ? (
      <AutomationTaskDetail
        key={current.id}
        job={current}
        heading={youtube ? detailHeading : heading}
        navigation={navigation}
        compactSheet={youtube}
        onBack={() => select(null)}
        onBatch={() => openBatch(current.id)}
        onRecovery={canRecover(current) ? () => setRecoverId(current.id) : undefined}
        onImportCover={
          youtube &&
          canImportRemoteCover(current) &&
          original.batch &&
          ['paused', 'attention', 'ended'].includes(original.batch.state) &&
          !original.batch.manual_retry
            ? async () => {
                const result = await state.perform(
                  () => publisherApi.chooseImage(current.id, 'cover'),
                  undefined,
                  sessionScope,
                );
                if (mounted.current && result.ok && result.value)
                  setNotice('封面已导入，回到原批次继续补传。');
              }
            : undefined
        }
        onArchive={canArchive(current) ? () => void archive(current) : undefined}
        onDelete={
          localCapable && canManage(current)
            ? (trigger) => askDelete([current.id], trigger)
            : undefined
        }
        busy={state.busy}
        message={original.error || state.error}
        retryPending={
          !!original.batch?.manual_retry?.members.includes(
            current.automation_member ??
              original.batch?.members.find((m) => m.job_id === current.id)?.id ??
              '',
          )
        }
      />
    ) : (
      <JobEditor
        key={`${current.id}:${sessionScope ?? ''}`}
        job={current}
        headingRef={youtube ? detailHeading : heading}
        settings={snapshot.settings}
        state={state}
        initialBlocker={blocker}
        reportDirty={reportDirty}
        openChannels={openChannels}
        canDelete={localCapable}
        onDelete={(trigger) => askDelete([current.id], trigger)}
        onBack={() => select(null)}
        navigation={navigation}
        compactSheet={youtube}
      />
    );
  } else if (current) {
    detailView = (
      <div className="vb-tray">
        <div className="task-empty">
          <Notice>频道与工作区设置正在读取。</Notice>
          <Button onClick={() => select(null)}>
            <ArrowLeft size={16} aria-hidden="true" />
            返回任务列表
          </Button>
        </div>
      </div>
    );
  }

  let body: ReactNode;
  if (!youtube && detailView) {
    body = detailView;
  } else {
    const pointsSplit = youtube
      ? splitPointsDisplay(youtubeCredits?.points)
      : splitPointsDisplay(billing.wallet?.availableCredits);
    const prefixLocked = Boolean(snapshot.settings?.selected_channel || channels.length > 0);
    const toolbarControls = (
      <div className="task-toolbar task-card-toolbar">
        <div className="task-range" role="group" aria-label="任务阶段">
          {buckets.map((bucket) => (
            <Button
              key={bucket}
              variant="ghost"
              data-bucket={bucket}
              data-nonzero={counts[bucket] > 0 ? 'true' : undefined}
              aria-pressed={filter === bucket}
              onClick={() => {
                setFilter(bucket);
                view.setPage(1);
              }}
            >
              <span className="task-range-label">
                {bucket === 'all' ? '全部任务' : taskBuckets[bucket]}
              </span>{' '}
              <span className="task-range-count">{counts[bucket]}</span>
            </Button>
          ))}
        </div>
        <div className="task-filters">
          <div className="search-field">
            <Search size={15} aria-hidden="true" />
            <Input
              aria-label="搜索任务"
              type="search"
              value={search}
              placeholder="搜索视频标题、单号或频道…"
              onChange={(event) => {
                setSearch(event.target.value);
                view.setPage(1);
              }}
              name="task-search"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          {snapshot.jobs.length > 0 && (
            <>
              {(channels.length > 1 || Boolean(view.channel)) && (
                <SelectControl
                  aria-label="发布频道筛选"
                  value={view.channel}
                  onValueChange={(value) => {
                    view.setChannel(value);
                    view.setPage(1);
                  }}
                >
                  <option value="">全部频道</option>
                  {channels.map((channel) => (
                    <option
                      key={JSON.stringify([channel.id, channel.account_id])}
                      value={JSON.stringify([channel.id, channel.account_id])}
                    >
                      {channelOptionLabel(channel, channels)}
                    </option>
                  ))}
                </SelectControl>
              )}
              <SelectControl
                aria-label="任务排序"
                value={view.sort}
                onValueChange={(value) => {
                  if (
                    value === 'newest' ||
                    value === 'oldest' ||
                    value === 'title' ||
                    value === 'active'
                  )
                    view.setSort(value);
                  view.setPage(1);
                }}
              >
                <option value="newest">最新创建</option>
                <option value="oldest">最早创建</option>
                <option value="active">最近活跃</option>
                <option value="title">标题排序</option>
              </SelectControl>
              {filtered && (
                <Button className="task-filter-reset" variant="ghost" onClick={reset}>
                  重置
                </Button>
              )}
              <IconButton
                variant="ghost"
                className="task-output-folder"
                label="打开保存目录"
                disabled={state.busy}
                onClick={() => void state.perform(() => publisherApi.openFolder())}
              >
                <FolderOpen size={15} aria-hidden="true" />
              </IconButton>
            </>
          )}
        </div>
      </div>
    );
    const sheetOpen = youtube && Boolean(detailView);
    body = (
      <div
        className="task-workbench"
        ref={list}
        aria-hidden={sheetOpen || undefined}
        inert={sheetOpen || undefined}
      >
        <header className="task-workspace-heading">
          <div>
            <h1 ref={heading} tabIndex={-1} aria-label="任务工作台">
              视频生产与发布工作台
            </h1>
            <p>6 阶段受控流水线 · 管理片源下载、AI 素材准备与 YouTube 频道发布</p>
          </div>
          {creationActions()}
        </header>
        <section className="task-kpi-tray" aria-label="工作台概览指标">
          <div className="task-kpi-grid">
            {(() => {
              const pendingCount = counts.draft + counts.publishable;
              return (
                <>
                  <div
                    className="task-kpi-card"
                    data-zero={counts.active === 0 ? 'true' : undefined}
                  >
                    <span className="task-kpi-icon is-blue" aria-hidden="true">
                      <Activity size={15.5} strokeWidth={1.85} />
                    </span>
                    <div className="task-kpi-body">
                      <div className="task-kpi-label">执行中批次</div>
                      <div className="task-kpi-foot">
                        <div className="task-kpi-value">
                          <span className="task-kpi-num">{counts.active}</span>
                          <span className="task-kpi-unit">项</span>
                        </div>
                        {recoveryWait ? (
                          <span className="task-kpi-pill is-warn">等待重连</span>
                        ) : counts.active > 0 ? (
                          <span className="task-kpi-pill is-live">流水线运行中</span>
                        ) : (
                          <span className="task-kpi-meta">队列空闲待命</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div
                    className="task-kpi-card"
                    data-zero={pendingCount === 0 && counts.attention === 0 ? 'true' : undefined}
                  >
                    <span
                      className={`task-kpi-icon ${counts.attention > 0 ? 'is-amber' : 'is-indigo'}`}
                      aria-hidden="true"
                    >
                      <Sparkles size={15.5} strokeWidth={1.85} />
                    </span>
                    <div className="task-kpi-body">
                      <div className="task-kpi-label">待核对上传</div>
                      <div className="task-kpi-foot">
                        <div className="task-kpi-value">
                          <span className="task-kpi-num">{pendingCount}</span>
                          <span className="task-kpi-unit">项</span>
                        </div>
                        {counts.attention > 0 ? (
                          <span className="task-kpi-pill is-warn">{counts.attention} 项需处理</span>
                        ) : pendingCount > 0 ? (
                          <span className="task-kpi-meta">
                            {counts.draft} 待准备 · {counts.publishable} 待发布
                          </span>
                        ) : (
                          <span className="task-kpi-meta">
                            {prefixLocked ? 'AI 引擎就绪' : '6 阶流水线'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="task-kpi-card" data-zero={counts.done === 0 ? 'true' : undefined}>
                    <span className="task-kpi-icon is-emerald" aria-hidden="true">
                      <CheckCircle2 size={15.5} strokeWidth={1.85} />
                    </span>
                    <div className="task-kpi-body">
                      <div className="task-kpi-label">本周已发布</div>
                      <div className="task-kpi-foot">
                        <div className="task-kpi-value">
                          <span className="task-kpi-num">{counts.done}</span>
                          <span className="task-kpi-unit">部</span>
                        </div>
                        <span className="task-kpi-meta">
                          {channels.length > 0 ? '频道授权就绪' : '待绑定频道'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="task-kpi-card">
                    <span className="task-kpi-icon is-sapphire" aria-hidden="true">
                      <Wallet size={15.5} strokeWidth={1.85} />
                    </span>
                    <div className="task-kpi-body">
                      <div className="task-kpi-label">可用积分余额</div>
                      <div className="task-kpi-foot">
                        <div className="task-kpi-value" translate="no">
                          {pointsSplit ? (
                            <>
                              <span className="task-kpi-num">{pointsSplit.intPart}</span>
                              <span className="task-kpi-dec">{pointsSplit.decPart}</span>
                            </>
                          ) : (
                            <span className="task-kpi-num">—</span>
                          )}
                        </div>
                        {(!youtube || !pointsSplit) && (
                          <span className="task-kpi-cny">
                            {pointsSplit ? '实时结算' : '待同步'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </section>
        {recoveryWait && <Notice tone="warning">{recoveryWaitText(recoveryWait)}</Notice>}
        <p className="task-notice" role="status" aria-live="polite">
          {notice}
        </p>
        {state.error && !batch && !upload && !deleteIds && !recovery && (
          <Notice tone="error">{state.error}</Notice>
        )}
        {cleanupButton}
        {!snapshot.jobs.length ? (
          <section className="task-table-panel task-unified-empty-panel" aria-label="任务列表">
            {toolbarControls}
            <TaskTableViewport>
              <Table className="task-table task-empty-columns">
                <TaskTableHeader />
              </Table>
            </TaskTableViewport>
            <div className="task-empty task-filter-empty">
              <span className="task-empty-icon">
                <Film size={26} aria-hidden="true" />
              </span>
              <h2>还没有创作任务</h2>
              <p>
                从「资源库」挑选短剧或启动自动批次，系统将自动下载并生成带招牌前缀的爆款标题、大号标准简介与
                16:9 角标海报。
              </p>
              <div className="task-empty-steps" aria-hidden="true">
                <span>01 · 挑选高潜片源</span>
                <i>→</i>
                <span>02 · AI 文案与海报合成</span>
                <i>→</i>
                <span>03 · 预览成品一键发布</span>
              </div>
            </div>
          </section>
        ) : (
          <>
            {selection.size > 0 && (
              <div className="batch-toolbar" aria-label="批量操作">
                <strong>已选择 {selection.size} 项</strong>
                <Button variant="ghost" onClick={() => setSelection(new Set())}>
                  清除选择
                </Button>
                <div className="task-batch-actions">
                  {(['prepare', 'upload', 'resume'] as const).map((action) => (
                    <Button
                      key={action}
                      disabled={
                        state.busy || !subsets[action].length || subsets[action].length > 50
                      }
                      onClick={(event) => startBatch(action, event.currentTarget)}
                    >
                      {youtube && action === 'prepare' ? '批量处理并发布' : batchLabels[action]} (
                      {subsets[action].length})
                    </Button>
                  ))}
                  {localCapable && (
                    <Button
                      variant="danger"
                      disabled={
                        state.busy ||
                        selection.size > 50 ||
                        selectedJobs.some((job) => !canManage(job))
                      }
                      onClick={(event) => askDelete([...selection], event.currentTarget)}
                    >
                      删除所选 ({selection.size})
                    </Button>
                  )}
                </div>
                {selectedJobs.some(needsUploadRetry) && (
                  <p className="hint">
                    上传断点需逐条核对。请在对应任务行继续发布，自动成员请查看原批次。
                  </p>
                )}
                {selection.size > 50 && <p className="hint">单次操作最多处理 50 项。</p>}
              </div>
            )}
            <section className="task-table-panel" aria-label="任务列表">
              {toolbarControls}
              <TaskTableViewport>
                <Table className="task-table">
                  <TaskTableHeader
                    selectPage={
                      <label className="task-check">
                        <CheckboxInput
                          aria-label="选择当前页任务"
                          checked={allChecked}
                          indeterminate={!allChecked && pageIds.some((id) => selection.has(id))}
                          onChange={(event) => chooseIds(pageIds, event.target.checked)}
                          name="select-page"
                        />
                      </label>
                    }
                  />
                  <TableBody data-selecting={selection.size > 0 || undefined}>
                    {rows.map((job, index) => {
                      const stage = classifyTaskBucket(job);
                      const action = taskPrimaryAction(job, youtube);
                      const verify = verification({ job: job.id });
                      const target = taskChannel(job, channels);
                      const title = job.title || job.name;
                      const filename =
                        job.name &&
                        job.name.replace(/\.(mp4|mkv|webm|mov|flv)$/i, '') !== title &&
                        job.name !== title
                          ? job.name
                          : '';
                      const titleTip =
                        stage === 'attention' && job.message
                          ? `${title} · ${job.message}`
                          : filename
                            ? `${title} · ${filename}`
                            : title;
                      const progress = pipelineStageStep(job, youtube);
                      const memberDuration =
                        visibleBatch?.members.find((m) => m.job_id === job.id)?.selection
                          ?.duration_seconds ?? null;
                      const channelText =
                        target?.name || (job.channel_id ? '频道需重新授权' : '未绑定频道');
                      const batchOwned = owned(job);
                      return (
                        <TableRow key={job.id} data-selected={selection.has(job.id) || undefined}>
                          <TableCell className="selection-cell">
                            <label className="task-check">
                              <span className="task-check-index" aria-hidden="true">
                                {String((page - 1) * pageSize + index + 1).padStart(2, '0')}
                              </span>
                              <CheckboxInput
                                aria-label={`选择任务：${job.name}`}
                                checked={selection.has(job.id)}
                                onChange={(event) => chooseIds([job.id], event.target.checked)}
                                name="selected-tasks"
                              />
                            </label>
                          </TableCell>
                          <TableCell className="video-column">
                            <Tooltip content={titleTip}>
                              <PrimitiveButton
                                variant="ghost"
                                size="none"
                                className="task-title-button"
                                disabled={state.busy}
                                ref={(node) => rememberRow(job.id, 'title', node)}
                                onClick={() => select(job.id, 'title')}
                              >
                                <TaskThumbnail job={job} fallbackDuration={memberDuration} />
                                <span className="task-video-label">
                                  <strong>{title}</strong>
                                  <span className="task-submeta-row">
                                    <small className="task-meta-line">
                                      <span className="task-job-code" translate="no">
                                        JOB-{shortJobCode(job.id)}
                                      </span>
                                      <i aria-hidden="true">·</i>
                                      <span className="task-bound-channel">{channelText}</span>
                                    </small>
                                    {stage === 'attention' && job.message && (
                                      <small className="task-row-message">{job.message}</small>
                                    )}
                                  </span>
                                </span>
                              </PrimitiveButton>
                            </Tooltip>
                          </TableCell>
                          <TaskPublicationCell job={job} batchOwned={batchOwned} />
                          <TableCell className="pipeline-column">
                            <div className="task-pipeline-cell">
                              <div className="task-pipeline-label">
                                <span className="task-step-fraction" translate="no">
                                  {progress.step}/6
                                </span>{' '}
                                <span>{progress.label}</span>
                              </div>
                              <div
                                className="task-segmented-stages"
                                data-bucket={stage}
                                aria-hidden="true"
                              >
                                {[1, 2, 3, 4, 5, 6].map((idx) => (
                                  <span
                                    key={idx}
                                    className={
                                      stage === 'attention' && idx === progress.step
                                        ? 'is-attention'
                                        : idx < progress.step ||
                                            (idx === progress.step && !progress.running)
                                          ? 'is-done'
                                          : idx === progress.step && progress.running
                                            ? 'is-active'
                                            : undefined
                                    }
                                  />
                                ))}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="task-status-column">
                            <div className="task-stage-line">
                              <JobActivity
                                job={job}
                                compact
                                processTrigger={<TaskStageBadge job={job} />}
                              />
                            </div>
                            {stage === 'active' && (
                              <JobActivity job={job} compact presentation="status" />
                            )}
                          </TableCell>
                          <TaskTimeCell job={job} />
                          <TableCell className="row-action">
                            <div className="task-row-actions">
                              <Button
                                className="task-main-action"
                                title={
                                  !owned(job) && action.action === 'pause'
                                    ? '暂停当前及排队任务'
                                    : undefined
                                }
                                disabled={
                                  state.busy ||
                                  (!owned(job) &&
                                    (job.demo ||
                                      (action.action === 'prepare' && job.upload_locked) ||
                                      (action.action === 'studio' && !job.youtube_id)))
                                }
                                ref={(node) => rememberRow(job.id, 'primary', node)}
                                onClick={verify ?? ((event) => primary(job, event.currentTarget))}
                              >
                                {owned(job) ? '查看原批次' : verify ? '验证访问' : action.label}
                              </Button>
                              <Button
                                variant="ghost"
                                ref={(node) => rememberRow(job.id, 'edit', node)}
                                disabled={state.busy}
                                onClick={() => select(job.id, 'edit')}
                              >
                                {owned(job) || stage === 'active' || stage === 'done'
                                  ? '详情'
                                  : '编辑'}
                              </Button>
                              <TaskRowMenu
                                job={job}
                                busy={state.busy}
                                owned={owned(job)}
                                canRecover={canRecover(job)}
                                canArchive={canArchive(job)}
                                canDelete={localCapable && canManage(job)}
                                onAction={(action, trigger) => {
                                  if (action === 'archive') void archive(job);
                                  else if (action === 'delete') askDelete([job.id], trigger);
                                  else if (action === 'recovery') setRecoverId(job.id);
                                  else if (action === 'folder')
                                    void state.perform(() => publisherApi.openFolder(job.id));
                                  else void runTask(job, action);
                                }}
                              />
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TaskTableViewport>
              {!rows.length && (
                <div className="task-empty task-filter-empty">
                  <h2>没有符合筛选条件的任务</h2>
                  <Button onClick={reset}>重置筛选</Button>
                </div>
              )}
              {!!rows.length && (
                <footer className="table-pagination">
                  <span>
                    显示第 {(page - 1) * pageSize + 1}–{(page - 1) * pageSize + rows.length} 项 · 共{' '}
                    {visible.length} 项任务
                  </span>
                  <div className="table-pagination-actions">
                    <Button
                      className="table-page-btn"
                      disabled={page <= 1}
                      onClick={() => view.setPage(page - 1)}
                    >
                      上一页
                    </Button>
                    <span className="table-page-indicator" translate="no">
                      {page} / {pages}
                    </span>
                    <Button
                      className="table-page-btn"
                      disabled={page >= pages}
                      onClick={() => view.setPage(page + 1)}
                    >
                      下一页
                    </Button>
                  </div>
                </footer>
              )}
            </section>
          </>
        )}
      </div>
    );
  }
  return (
    <>
      {body}
      {youtube && detailView && (
        <div
          className="task-sheet-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !state.busy) select(null);
          }}
        >
          <div className="task-sheet-shell vb-tray">{detailView}</div>
        </div>
      )}
      {((deleteIds && !blockedDelete) || cleanupOpen) && (
        <TaskDeletionDialog
          ids={deleteIds}
          originalBatch={original.batch}
          state={state}
          returnFocus={dialogTrigger.current}
          cancel={() => {
            setDeleteIds(null);
            setCleanupOpen(false);
          }}
          onDeleted={(count) => {
            deletedSelection.current = true;
            setNotice(`已删除 ${count} 项任务。`);
          }}
        />
      )}
      {recovery && recoveryAllowed && (
        <UploadRecovery
          key={JSON.stringify([recovery.id, recoveryBatch?.revision])}
          originalBatch={!!recoveryBatch}
          job={recovery}
          state={state}
          close={() => setRecoverId(null)}
        />
      )}
      {batch && (
        <ConfirmationDialog
          title={batch.action === 'prepare' ? '确认批量准备' : '确认批量重试'}
          busy={state.busy}
          cancel={() => setBatch(null)}
          confirmLabel="开始执行"
          returnFocus={dialogTrigger.current}
          confirm={() => void confirmBatch()}
        >
          <p>
            将执行符合条件的 {batch.jobs.length} 项
            {batch.skipped > 0 && `（跳过其余 ${batch.skipped} 项）`}。
          </p>
          {!youtube && batch.action === 'prepare' && (
            <GenerationFee
              compact
              operations={
                batch.jobs.every((job) => job.material_mode === 'reuse_source')
                  ? ['title']
                  : ['title', 'cover']
              }
            />
          )}
          {state.error && <Notice tone="error">{state.error}</Notice>}
        </ConfirmationDialog>
      )}
      {upload && (
        <TaskPublishDialog
          previews={upload.previews}
          channels={channels}
          busy={state.busy}
          error={state.error}
          confirm={() => void confirmUpload()}
          close={() => setUpload(null)}
          skip={upload.skipped}
          batch={upload.batch}
          trigger={upload.trigger}
        />
      )}
    </>
  );
}
