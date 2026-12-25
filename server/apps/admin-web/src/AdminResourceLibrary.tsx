import { Link } from './shared';
import { useContext, type ReactNode } from 'react';
import { ResourceFailureInfo } from './ResourceFailureInfo';
import { ResourceChannelExploration } from './ResourceChannelExploration';
import {
  parseResourceVersions,
  resourceMetadata,
  resourceQueryCache,
  type ResourceQueryOptions,
} from './resource-query-cache';
import { useEffect, useRef, useState } from 'react';
import {
  Card,
  PageHeader,
  Notice,
  Form,
  TextArea,
  Select,
  AsyncContent,
  EmptyState,
  DataTable,
  Pagination,
  StatusLabel,
  Modal,
  FormSection,
  Segmented,
  ProgressBar,
  ActionMenu,
  useConfirm,
} from '@videobuddy/platform-ui';
import { Drawer } from '@videobuddy/platform-ui/components/ui/Drawer';
import { Button, TextField } from './components/console-controls';
import {
  ArrowUpRight,
  Check,
  CheckSquare,
  ChevronLeft,
  FolderOpen,
  Info,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Pause,
  Play,
  Eye,
  EyeOff,
  Trash2,
  Square,
} from 'lucide-react';
import { useResourceApi, ResourceTheater } from './resource-library-api';
import { useResourceQuery } from './useResourceQuery';
import { useChannelPagination } from './useChannelPagination';
import { useAdminDraft } from './useAdminDraft';
import { AdminError, isUnknownAdminResult } from './api';
import { time } from './labels';
import {
  activeEnglishScanHours,
  discoveryLimit,
  englishDiscoveryQueries,
  defaultSourceBrands,
  resourceSettings,
  resourceRule,
  type ResourceCommand,
  type ResourceRule,
  type ResourceSettings,
  type ResourceVideo,
  type ResourceChannel,
} from '@videobuddy/business-contracts/resource-library-v1';
import { ResourceDiscovery } from './ResourceDiscovery';
import { ResourceChannelSearch, VideoSupplementAction } from './ResourceChannelSearch';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from '@videobuddy/platform-ui/console/primitives/tabs';
import {
  ResourceChannelGallery,
  ResourceVideoGallery,
  ResourceRuleCards,
} from './ResourceLibraryCollections';
import { ResourceLibraryJobs } from './ResourceLibraryJobs';
import { connectionQuery, ResourceSettingsPanels } from './ResourceSettingsPanels';
import { ResourceRankingsPage } from './ResourceRankingsPage';
import { ResourceVideoDetails } from './ResourceVideoDetails';
import { useWorkspaceSection } from './useWorkspaceSection';
import { patchAdminQuery } from './admin-navigation';
import { refreshAdminSummary } from './admin-summary';
import {
  ResourcePublishedTime,
  reviewCriteria,
  resourceGenres as genres,
  resourceStates as states,
  resourceErrors as errors,
  resourceKinds as kinds,
  resourceNumber as number,
  resourceDuration as duration,
  ResourceThumbnail as Thumbnail,
  ResourceState as State,
  ResourcePublicationState,
  ResourceAutomaticPublication,
  ResourceChannelState,
  canPublishCandidate,
  candidatePublishBlockReason,
} from './resource-library-presentation';
import './resource-library.css';

type Input = {
  [A in ResourceCommand['action']]: Omit<
    Extract<ResourceCommand, { action: A }>,
    'theater' | 'requestId' | 'reason'
  > & { theater?: Extract<ResourceCommand, { action: A }>['theater'] };
}[ResourceCommand['action']];

const connectionFields = [
  'searchBudget',
  'dataBudget',
  'projectDataLimit',
  'projectSearchLimit',
] as const;

function normalizeLines(lines: readonly string[], caseInsensitive = true) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = caseInsensitive ? trimmed.normalize('NFKC').toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}
export const resourceTitles = {
  rankings: '资源榜单',
  channels: '频道资源',
  discovery: '发现与导入',
  candidates: '审核记录',
  published: '已发布资源',
  jobs: '采集任务',
  settings: '规则与设置',
};
export type ResourceSection = keyof typeof resourceTitles;
const reviewStates = ['rejected', 'published', 'unpublished'] as const;

function RejectedCount({ count }: { count: number }) {
  return (
    <div className="story-bento-card">
      <span className="story-bento-icon" data-tone="slate" aria-hidden="true">
        <EyeOff size={16.5} strokeWidth={1.8} />
      </span>
      <div className="story-bento-body">
        <span className="story-bento-label">审核未通过</span>
        <div className="story-bento-foot">
          <strong className="story-bento-value" translate="no">
            <span>{count.toLocaleString('en-US')}</span>
            <span className="story-bento-unit">项</span>
          </strong>
          <span className="story-bento-sub">已排除</span>
        </div>
      </div>
    </div>
  );
}

const expansionQueries = [
  '短剧 全集',
  '短劇 全集',
  '微短剧 完整版',
  '爽剧 合集',
  '漫剧 完整版',
  '漫劇 完整版',
  '动态漫 全集',
  'AI漫剧',
  'AI漫劇',
];
export function AdminResourceLibrary({
  section,
  identityScope = '',
  theaterControl,
}: {
  section: ResourceSection;
  identityScope?: string;
  theaterControl?: ReactNode;
}) {
  const api = useResourceApi();
  const theater = useContext(ResourceTheater);
  const confirm = useConfirm();
  const [channelView, setChannelView] = useWorkspaceSection('资源库频道视图', 'gallery', [
    'gallery',
    'table',
  ] as const);
  const [videoView, setVideoView] = useWorkspaceSection('资源库视频视图', 'gallery', [
    'gallery',
    'table',
  ] as const);
  const [moreFilters, setMoreFilters] = useState(false);
  const [settingsModal, setSettingsModal] = useState<'automation' | 'retention' | 'quota' | null>(
    null,
  );
  const [videoPageSize, setVideoPageSize] = useState('24');
  const [publishedChannel, setPublishedChannel] = useState('');
  const [sourceHold, setSourceHold] = useState('');
  const [exploring, setExploring] = useState<ResourceChannel | null>(null);
  const [details, setDetails] = useState<ResourceVideo | null>(null);
  const [publishedResult, setPublishedResult] = useState(false);
  const [createdJob, setCreatedJob] = useState('');
  const [revision, setRevision] = useState(0),
    [page, setPage] = useState(1),
    [q, setQ] = useState(''),
    [genre, setGenre] = useState(''),
    [channelFilter, setChannelFilter] = useState(''),
    [sort, setSort] = useState(section === 'candidates' ? 'collected' : 'newest');
  const [jobRevision, setJobRevision] = useState(0);
  const [jobView, setJobView] = useWorkspaceSection('资源库任务来源', 'all', [
    'all',
    'channel',
    'video',
  ] as const);
  const [searchTarget, setSearchTarget] = useState<'channel' | 'video'>('channel');
  const [minDuration, setMinDuration] = useState(''),
    [maxDuration, setMaxDuration] = useState(''),
    [minViews, setMinViews] = useState(''),
    [after, setAfter] = useState('');
  const [links, setLinks] = useState(''),
    [search, setSearch] = useState(''),
    [searchJob, setSearchJob] = useState(''),
    [testJob, setTestJob] = useState(''),
    [credential, setCredential] = useState('');
  const [message, setMessage] = useState(''),
    [failure, setFailure] = useState(''),
    [failureAction, setFailureAction] = useState(''),
    [busy, setBusy] = useState(false),
    [unknown, setUnknown] = useState(false),
    [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<ResourceVideo | null>(null),
    [curatedTitle, setCuratedTitle] = useState(''),
    [editGenre, setEditGenre] = useState<ResourceVideo['genre']>('live_action');
  const [draft, setDraft] = useState<ResourceSettings | null>(null),
    [numberDrafts, setNumberDrafts] = useState<Record<string, string>>({}),
    [dirty, setDirty] = useState(false),
    [baseRevision, setBaseRevision] = useState(0),
    [ruleDraft, setRuleDraft] = useState<ResourceRule | null>(null),
    [ruleText, setRuleText] = useState(''),
    [excludes, setExcludes] = useState('');
  const connectionBase = useRef(0);
  const settingsBase = useRef<ResourceSettings | null>(null);
  const ruleBase = useRef<{ revision: number; rules: ResourceRule[] } | null>(null);
  const pending = useRef<ResourceCommand | null>(null),
    lock = useRef(false);
  const query = new URLSearchParams(location.search);
  const channelContext = query.get('ui.channel') ?? '';
  const [reviewState, setReviewState] = useWorkspaceSection(
    '资源库审核状态',
    'rejected',
    reviewStates,
  );
  const filterState = section === 'candidates' ? reviewState : channelFilter;
  const requestedJob = query.get('ui.job') ?? '';
  const historyKey = query.get('ui.history') ?? '';
  const requestedVideo = query.get('ui.video') ?? '';
  const validJob = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    requestedJob,
  );
  const channelId = section === 'published' ? publishedChannel : channelContext;
  const isChannelList = section === 'channels' && !channelId;
  const channelPaging = useChannelPagination(
    isChannelList,
    channelView === 'gallery',
    JSON.stringify([identityScope, section, channelId, q, filterState]),
  );
  const scope = JSON.stringify({
    section,
    channelId,
    page: isChannelList ? channelPaging.page : page,
    channelPageSize: isChannelList ? channelPaging.pageSize : undefined,
    videoPageSize,
    q,
    genre,
    filterState,
    sourceHold,
    sort,
    minDuration,
    maxDuration,
    minViews,
    after,
    requestedVideo,
  });
  const readStatus = async (signal: AbortSignal) => {
    if (identityScope) resourceQueryCache.activate(identityScope);
    const value = await api.status(signal);
    signal.throwIfAborted();
    const meta = resourceMetadata(value);
    if (identityScope)
      resourceQueryCache.confirm(
        meta ? identityScope + ':' + meta.namespace : identityScope,
        meta?.versions,
      );
    return value;
  };
  const status = useResourceQuery(readStatus, 'resource-library-status', revision),
    data = status.data;
  const configured = Boolean(data && data.state !== 'migration_required'),
    canManage = Boolean(data?.canManage && configured),
    canConfigure = Boolean(data?.canConfigure && configured),
    acquiring = data?.state === 'ready';
  const cacheMetadata = resourceMetadata(data);
  const confirmedVersions = parseResourceVersions(cacheMetadata?.versions);
  const catalogRevision = `${status.settledRevision ?? 0}:${confirmedVersions.catalog}:${confirmedVersions.rules}`;
  const jobsRevisionKey = `${revision}:${jobRevision}:${confirmedVersions.jobs}`;
  const cache: ResourceQueryOptions | undefined =
    identityScope && cacheMetadata
      ? {
          scope: identityScope + ':' + cacheMetadata.namespace,
          version: cacheMetadata.versions,
          validUntil:
            cacheMetadata.receivedAt +
            Math.max(0, cacheMetadata.validUntil - cacheMetadata.serverTime),
        }
      : undefined;
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === 'visible') status.refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, []);
  const params: Record<string, string> = {
    page: String(page),
    pageSize: videoPageSize,
    q,
    genre,
    state: section === 'published' ? 'published' : filterState,
    ...(section === 'published'
      ? { includePublication: '1', ...(sourceHold ? { sourceHold } : {}) }
      : {}),
    sort,
    channelId,
    ...(/^[A-Za-z0-9_-]{11}$/.test(requestedVideo) ? { videoId: requestedVideo } : {}),
    minDuration,
    maxDuration,
    minViews,
    ...(after ? { publishedAfter: new Date(after).toISOString() } : {}),
  };
  const channels = useResourceQuery(
    (signal) =>
      api.channels(
        {
          page: String(channelPaging.page),
          pageSize: String(channelPaging.pageSize),
          q,
          state: filterState,
          includeProgress: '1',
        },
        signal,
      ),
    'resource-channels:' + scope,
    catalogRevision,
    { enabled: configured && isChannelList && channelPaging.ready, cache },
  );
  const currentChannel = useResourceQuery(
    (signal) => api.channels({ channelId, includeProgress: '1' }, signal),
    'resource-channel:' + channelId,
    catalogRevision,
    { enabled: configured && section === 'channels' && Boolean(channelId), cache },
  );
  const channelOptions = useResourceQuery(
    async (signal) => {
      const items: ResourceChannel[] = [];
      for (let page = 1; ; page++) {
        const result = await api.channels({ page: String(page), pageSize: '100' }, signal);
        signal.throwIfAborted();
        items.push(...result.items);
        if (items.length >= result.total || !result.items.length) return items;
      }
    },
    'resource-published-channel-options',
    catalogRevision,
    { enabled: configured && ['published', 'candidates'].includes(section) },
  );
  const videos = useResourceQuery(
    (signal) =>
      section === 'candidates' ? api.candidates(params, signal) : api.videos(params, signal),
    'resource-videos:' + scope,
    catalogRevision,
    {
      cache,
      enabled:
        configured &&
        (section === 'published' ||
          section === 'candidates' ||
          (section === 'channels' && Boolean(channelId))),
    },
  );
  const jobs = useResourceQuery(
    (signal) =>
      api.jobs(
        {
          page: String(page),
          pageSize: '20',
          includeSources: '1',
          includeProgress: '1',
          includeContext: '1',
          sourceType: jobView,
          ...(/^[a-f0-9]{64}$/.test(historyKey)
            ? { historyFor: historyKey }
            : { groupBy: 'source', includePublication: '1' }),
        },
        signal,
      ),
    'resource-jobs:' + section + ':' + page + ':' + jobView + ':' + historyKey,
    jobsRevisionKey,
    { enabled: configured && section === 'jobs' },
  );
  const jobDetail = useResourceQuery(
    (signal) =>
      api.jobs(
        { jobId: requestedJob, includeSources: '1', includeProgress: '1', includeContext: '1' },
        signal,
      ),
    'resource-job-detail:' + requestedJob,
    jobsRevisionKey,
    { enabled: configured && section === 'jobs' && validJob },
  );
  const searchResult = useResourceQuery(
    (signal) => api.jobs({ jobId: searchJob, includeContext: '1' }, signal),
    'resource-search:' + searchJob,
    jobsRevisionKey,
    { enabled: configured && section === 'discovery' && Boolean(searchJob) },
  );
  const testResult = useResourceQuery(
    (signal) => api.jobs({ jobId: testJob, includeContext: '1' }, signal),
    'resource-test:' + testJob,
    jobsRevisionKey,
    { enabled: configured && section === 'settings' && Boolean(testJob) },
  );
  const syncedTestJob = useRef('');
  useEffect(() => {
    const current = testResult.data?.items[0];
    if (
      current &&
      ['succeeded', 'failed', 'cancelled'].includes(current.state) &&
      syncedTestJob.current !== `${current.id}:${current.state}`
    ) {
      syncedTestJob.current = `${current.id}:${current.state}`;
      status.refresh();
    }
  }, [testResult.data]);
  const originalRule = ruleDraft
    ? ruleBase.current?.rules.find((rule) => rule.id === ruleDraft.id)
    : undefined;
  const ruleChanged = Boolean(
    ruleDraft &&
    (originalRule
      ? JSON.stringify(ruleDraft) !== JSON.stringify(originalRule) ||
        ruleText !== originalRule.include.map((group) => group.join(' + ')).join('\n') ||
        excludes !== originalRule.exclude.join('\n')
      : Boolean(ruleDraft.name.trim() || ruleText.trim() || excludes.trim())),
  );
  const videoChanged = Boolean(
    editing && (curatedTitle !== (editing.curatedTitle ?? '') || editGenre !== editing.genre),
  );
  useAdminDraft(
    dirty || Boolean(credential) || Boolean(links) || ruleChanged || videoChanged,
    '资源库编辑',
    busy || unknown,
  );
  async function closeEditor(kind: 'video' | 'rule') {
    const changed = kind === 'rule' ? ruleChanged : videoChanged;
    if (
      !unknown &&
      changed &&
      !(await confirm('关闭后将放弃当前编辑的修改。', {
        title: '放弃当前修改？',
        cancelLabel: '继续编辑',
        confirmLabel: '放弃修改',
      }))
    )
      return;
    if (kind === 'rule') setRuleDraft(null);
    else setEditing(null);
  }
  useEffect(() => {
    const queries =
      section === 'jobs'
        ? [jobs, jobDetail]
        : section === 'discovery'
          ? [searchResult]
          : section === 'settings'
            ? [testResult]
            : [];
    if (!queries.length || queries.some((query) => query.loading || query.error)) return;
    const pendingJobs = queries
      .flatMap((query) => query.data?.items ?? [])
      .filter(
        (job) =>
          ['queued', 'running', 'waiting_quota'].includes(job.state) ||
          ['syncing', 'verifying', 'waiting'].includes(job.flow?.state ?? ''),
      );
    if (!pendingJobs.length) return;
    const delay =
      section === 'settings'
        ? 3000
        : pendingJobs.every((job) => job.state === 'waiting_quota')
          ? 60000
          : 10000;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setJobRevision((value) => value + 1);
    }, delay);
    return () => clearInterval(timer);
  }, [
    section,
    jobs.loading,
    jobs.error,
    jobs.data,
    jobDetail.loading,
    jobDetail.error,
    jobDetail.data,
    searchResult.loading,
    searchResult.error,
    searchResult.data,
    testResult.loading,
    testResult.error,
    testResult.data,
  ]);
  useEffect(() => {
    setPage(1);
    setChannelFilter('');
    setQ('');
    setPublishedChannel('');
    setSourceHold('');
    setDetails(null);
  }, [section, channelContext]);
  useEffect(() => {
    setSort(section === 'candidates' ? 'collected' : 'newest');
  }, [section]);
  useEffect(() => {
    // A different resource page is reached only after the shared leave guard allows it.
    // This component stays mounted, so discarded editors must be cleared explicitly.
    // In-page tabs and filters do not change section and continue to preserve drafts.
    setDraft(settingsBase.current);
    setNumberDrafts({});
    setDirty(false);
    setExploring(null);
    setCredential('');
    setLinks('');
    setRuleDraft(null);
    ruleBase.current = null;
    setRuleText('');
    setExcludes('');
    setEditing(null);
    setCuratedTitle('');
    setFailure('');
    setFailureAction('');
    setMessage('');
    setPublishedResult(false);
    setCreatedJob('');
  }, [section]);
  useEffect(() => {
    setSelected([]);
    setDetails(null);
  }, [scope]);
  useEffect(() => {
    if (section === 'channels')
      document.getElementById('admin-content')?.scrollTo({ top: 0, left: 0 });
  }, [section, channelContext]);
  useEffect(() => {
    const ids = new Set(videos.data?.items.map((video) => video.id));
    setSelected((previous) => previous.filter((id) => ids.has(id)));
  }, [videos.data]);
  useEffect(() => {
    if (details && videos.loaded && !videos.data?.items.some((video) => video.id === details.id))
      setDetails(null);
  }, [details, videos.loaded, videos.data]);
  const autoOpenedVideo = useRef('');
  useEffect(() => {
    if (!requestedVideo) {
      autoOpenedVideo.current = '';
      return;
    }
    if (section === 'channels' && autoOpenedVideo.current !== requestedVideo) {
      const video = videos.data?.items.find((video) => video.id === requestedVideo);
      if (video) {
        autoOpenedVideo.current = requestedVideo;
        setDetails(video);
      }
    }
  }, [requestedVideo, videos.data, section]);
  useEffect(() => {
    if (data && !dirty && data.settingsRevision >= baseRevision) {
      connectionBase.current = data.connectionRevision;
      settingsBase.current = data.settings;
      setDraft(data.settings);
      setNumberDrafts({});
      setBaseRevision(data.settingsRevision);
    }
  }, [data, dirty, baseRevision]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function run(input: Input, reason: string, skippedPublishCount = 0) {
    if (lock.current || (!pending.current && unknown)) return null;
    const targetTheater =
      'theater' in input && input.theater
        ? input.theater
        : ['connection.save', 'credential.save', 'credential.delete', 'test'].includes(input.action)
          ? 'global'
          : theater;
    pending.current ??= {
      ...input,
      theater: targetTheater,
      requestId: crypto.randomUUID(),
      reason,
    } as ResourceCommand;
    lock.current = true;
    setBusy(true);
    setFailure('');
    setFailureAction('');
    setPublishedResult(false);
    setCreatedJob('');
    const prevBase = settingsBase.current;
    const prevDraft = draft;
    const wasDirty = dirty;
    try {
      const sent = pending.current,
        result = await api.command(sent);
      if (!mounted.current) return null;
      if (cache) resourceQueryCache.invalidate(cache.scope);
      pending.current = null;
      setUnknown(false);
      let credentialConflict = false;
      if (sent.action === 'credential.save' || sent.action === 'credential.delete') {
        setCredential('');
        try {
          const fresh = await api.status();
          if (!mounted.current) return null;
          connectionBase.current = fresh.connectionRevision;
          settingsBase.current = fresh.settings;
          setBaseRevision(fresh.settingsRevision);
          if (!wasDirty || !prevBase || !prevDraft) {
            setDraft(fresh.settings);
            setDirty(false);
          } else {
            const merged = { ...fresh.settings };
            for (const key of Object.keys(fresh.settings) as (keyof ResourceSettings)[]) {
              if (key === 'projectQuotaCheckedAt') continue;
              const userChanged = JSON.stringify(prevDraft[key]) !== JSON.stringify(prevBase[key]);
              if (!userChanged) continue;
              const serverChanged =
                JSON.stringify(fresh.settings[key]) !== JSON.stringify(prevBase[key]) &&
                JSON.stringify(fresh.settings[key]) !== JSON.stringify(prevDraft[key]);
              if (serverChanged || (sent.action === 'credential.delete' && key === 'enabled')) {
                credentialConflict = true;
                continue;
              }
              (merged as Record<string, unknown>)[key] = prevDraft[key];
            }
            if (merged.discoverySearchReserve > merged.searchBudget) {
              merged.discoverySearchReserve = merged.searchBudget;
              credentialConflict = true;
            }
            setDraft(merged);
            setDirty(JSON.stringify(merged) !== JSON.stringify(fresh.settings));
          }
        } catch {
          // Next status query refresh will synchronize baseline if status read fails transiently.
        }
      }
      if (sent.action === 'settings.save') {
        settingsBase.current = sent.settings;
        setDraft(sent.settings);
        setNumberDrafts({});
        setBaseRevision(result.revision);
        setDirty(false);
      }
      if (sent.action === 'configuration.save') {
        connectionBase.current = sent.expectedConnectionRevision + 1;
        settingsBase.current = sent.settings;
        setDraft(sent.settings);
        setNumberDrafts({});
        setBaseRevision(result.revision);
        setDirty(false);
      }
      if (sent.action === 'connection.save' && settingsBase.current) {
        const clampedReserve = Math.min(
          settingsBase.current.discoverySearchReserve,
          sent.searchBudget,
        );
        connectionBase.current = result.revision;
        const nextBase = {
          ...settingsBase.current,
          searchBudget: sent.searchBudget,
          dataBudget: sent.dataBudget,
          projectSearchLimit: sent.projectSearchLimit,
          projectDataLimit: sent.projectDataLimit,
          discoverySearchReserve: clampedReserve,
        };
        settingsBase.current = nextBase;
        setDraft(nextBase);
        setNumberDrafts({});
        setDirty(false);
      }
      if (sent.action === 'rules.save') setRuleDraft(null);
      if (sent.action === 'channel.delete' && channelId === sent.channelId)
        patchAdminQuery({ 'ui.channel': null });
      if (sent.action === 'video.delete' && requestedVideo === sent.videoId) {
        setPage(1);
        patchAdminQuery({ 'ui.video': null });
      }
      if (
        sent.action === 'review' &&
        requestedVideo &&
        sent.items.some((item) => item.videoId === requestedVideo)
      ) {
        setPage(1);
        patchAdminQuery({ 'ui.video': null });
      }
      if (sent.action === 'import') setLinks('');
      if (sent.action === 'video.edit') setEditing(null);
      if (sent.action === 'search') setSearchJob(result.resourceId);
      if (sent.action === 'test') {
        setTestJob(result.resourceId);
        setCreatedJob(result.resourceId);
      }
      if (['import', 'sync', 'discovery.run', 'channel.collect'].includes(sent.action))
        setCreatedJob(result.resourceId);
      if (sent.action === 'channel.explore') {
        setCreatedJob(result.resourceId);
        setExploring(null);
      }
      setSelected([]);
      const published = sent.action === 'review' && sent.decision === 'publish';
      setPublishedResult(published);
      setMessage(
        credentialConflict
          ? (sent.action === 'credential.delete'
              ? '采集 Key 已删除，采集已停用；'
              : '凭据已更新；') + '部分未保存修改与服务端最新状态冲突，已刷新基线，请核对后再保存。'
          : published
            ? skippedPublishCount > 0
              ? `发布成功：已上架 ${sent.action === 'review' ? sent.items.length : 0} 项，已跳过 ${skippedPublishCount} 项过期或不可访问资源。`
              : '发布成功，可在已发布资源中核对展示状态。'
            : sent.action === 'discovery.run'
              ? '已提交频道发现；若已有发现任务，将继续使用该任务。新增数量请查看任务实际结果。'
              : sent.action === 'failure.probe'
                ? '已提交检测，可查看故障保护状态。'
                : [
                      'import',
                      'search',
                      'sync',
                      'test',
                      'channel.collect',
                      'channel.preview',
                    ].includes(sent.action)
                  ? '操作已接收，重复来源会复用任务，可查看实际结果。'
                  : sent.action === 'credential.delete'
                    ? '采集 Key 已删除，采集已停用。'
                    : sent.action === 'channel.delete'
                      ? '频道已从资源库删除。'
                      : sent.action === 'video.delete'
                        ? '视频已从资源库删除。'
                        : sent.action === 'rules.save' && reason === '删除筛选规则'
                          ? '筛选规则已删除。'
                          : '修改已保存。',
      );
      setRevision((v) => v + 1);
      refreshAdminSummary();
      return result;
    } catch (error) {
      setUnknown(isUnknownAdminResult(error));
      if (!isUnknownAdminResult(error)) {
        pending.current = null;
        if (
          input.action.endsWith('.delete') ||
          reason === '删除筛选规则' ||
          (error instanceof AdminError && error.status === 409)
        ) {
          if (cache) resourceQueryCache.invalidate(cache.scope);
          setRevision((v) => v + 1);
        }
      }
      setFailureAction(input.action);
      setFailure(error instanceof Error ? error.message : '操作未完成，请重试。');
      return null;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const blocked = busy || unknown;
  const refresh = () => setRevision((v) => v + 1);
  function beginRule(rule: ResourceRule) {
    if (!data) return;
    ruleBase.current = { revision: data.rulesRevision, rules: data.rules };
    setRuleDraft(rule);
    setRuleText(rule.include.map((group) => group.join(' + ')).join('\n'));
    setExcludes(rule.exclude.join('\n'));
    setFailure('');
  }
  const sourcePolicy = draft?.sourcePolicy ?? {
    brands: defaultSourceBrands,
    blockedChannels: [],
    reviewedVideos: [],
  };
  function changeSetting<K extends keyof ResourceSettings>(key: K, value: ResourceSettings[K]) {
    if (!draft) return;
    const next = { ...draft, [key]: value };
    setDraft(next);
    setDirty(
      Object.values(numberDrafts).some((raw) => raw.trim() === '' || !/^-?\d+$/.test(raw.trim())) ||
        JSON.stringify(next) !== JSON.stringify(settingsBase.current),
    );
  }
  const numberFieldMeta = [
    { key: 'lookbackDays', label: '首次扫描范围（天）', min: 1, max: 365, unit: '天' },
    {
      key: 'maxChannels',
      label: '启用采集频道上限（0 不限）',
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
      unit: '个',
    },
    { key: 'syncHours', label: '新视频检查间隔（小时）', min: 1, max: 168, unit: '小时' },
    { key: 'refreshHours', label: '资料刷新间隔（小时）', min: 1, max: 168, unit: '小时' },
    { key: 'discoverHours', label: '自动发现间隔（小时）', min: 1, max: 168, unit: '小时' },
    { key: 'searchBudget', label: '每日搜索预算', min: 1, max: 10000, unit: '次/日' },
    { key: 'dataBudget', label: '每日其他请求预算', min: 1, max: 1000000, unit: '单位/日' },
    { key: 'popularLimit', label: '回溯较老视频收录上限', min: 1, max: 50, unit: '条' },
    { key: 'newChannelsPerRun', label: '每轮新增频道上限', min: 1, max: 50, unit: '个' },
    { key: 'discoveryPages', label: '每关键词搜索页数上限', min: 1, max: 10, unit: '页' },
    {
      key: 'discoverySearchReserve',
      label: '发现预留搜索次数',
      min: 0,
      max: 10000,
      unit: '次',
    },
  ] as const;
  const plannedDailyDiscovery =
    draft?.autoDiscovery && draft.queries.length
      ? discoveryLimit(theater, 'search', draft.searchBudget)
      : 0;
  function settingsNumbers(keys: readonly string[]) {
    if (!draft) return null;
    return numberFieldMeta
      .filter((field) => keys.includes(field.key))
      .map((field) => (
        <TextField
          key={field.key}
          label={field.label}
          type="number"
          min={field.min}
          max={field.max}
          step={1}
          required
          disabled={!canConfigure || blocked}
          value={
            Object.hasOwn(numberDrafts, field.key)
              ? numberDrafts[field.key]
              : String(draft[field.key])
          }
          endAction={
            <span className="resource-field-unit" aria-hidden="true">
              {field.unit}
            </span>
          }
          onChange={(event) => {
            const raw = event.target.value;
            const nextNumbers = { ...numberDrafts, [field.key]: raw };
            setNumberDrafts(nextNumbers);
            const trimmed = raw.trim();
            if (trimmed !== '' && /^-?\d+$/.test(trimmed)) {
              const parsedNumber = Number(trimmed);
              const nextDraft = { ...draft, [field.key]: parsedNumber };
              setDraft(nextDraft);
              setDirty(
                Object.values(nextNumbers).some(
                  (v) => v.trim() === '' || !/^-?\d+$/.test(v.trim()),
                ) || JSON.stringify(nextDraft) !== JSON.stringify(settingsBase.current),
              );
            } else {
              setDirty(true);
            }
          }}
        />
      ));
  }
  function updateFilter(action: () => void) {
    setPage(1);
    if (requestedVideo) patchAdminQuery({ 'ui.video': null });
    action();
  }
  function review(decision: 'publish' | 'reject' | 'unpublish', items: ResourceVideo[]) {
    if (!items.length) return;
    let targets = items;
    let skipped = 0;
    if (decision === 'publish') {
      const nowServer =
        Date.now() + (cacheMetadata ? cacheMetadata.serverTime - cacheMetadata.receivedAt : 0);
      targets = items.filter((v) => canPublishCandidate(v, nowServer));
      skipped = items.length - targets.length;
      if (!targets.length) {
        const singleReason =
          items.length === 1 ? candidatePublishBlockReason(items[0], nowServer) : null;
        setFailure(
          singleReason === 'source_restricted'
            ? '该片源已隔离，请核对厂商和来源。'
            : singleReason === 'source_unavailable'
              ? '该视频采集时来源不可访问，无法发布。'
              : singleReason === 'video_expired'
                ? '该视频已超过服务端可见期，无法发布。'
                : '所选视频均不在可见期内或来源不可访问，无法发布。',
        );
        return;
      }
    }
    void run(
      {
        action: 'review',
        decision,
        items: targets.map((v) => ({ videoId: v.id, expectedRevision: v.revision })),
      },
      '资源库' + { publish: '发布', reject: '拒绝', unpublish: '下架' }[decision],
      skipped,
    );
  }
  async function confirmRemoval(input: Input, title: string, description: string) {
    if (await confirm(description, { title, confirmLabel: '确认删除', cancelLabel: '取消' }))
      await run(input, title);
  }
  const deleteVideoButton = (video: ResourceVideo, iconOnly = false) =>
    canManage && (
      <Button
        type="button"
        size="sm"
        variant="danger"
        className={
          iconOnly
            ? 'resource-video-delete-btn resource-tile-source-btn'
            : 'resource-video-delete-btn'
        }
        disabled={blocked}
        title={iconOnly ? '删除视频' : undefined}
        aria-label={iconOnly ? '删除视频' : undefined}
        onClick={() =>
          void confirmRemoval(
            { action: 'video.delete', videoId: video.id, expectedRevision: video.revision },
            '删除视频',
            '将从资源库和客户端目录移除《' + video.title + '》，保留历史任务记录。',
          )
        }
      >
        {iconOnly ? <Trash2 size={13} aria-hidden="true" /> : '删除视频'}
      </Button>
    );
  const channelActions = (v: ResourceChannel) => (
    <ActionMenu
      label={'管理频道 ' + v.title}
      disabled={!canManage || blocked}
      actions={[
        ...(v.failureStates
          ?.filter((f) => f.canProbe)
          .map((f) => ({
            label: '检测一次',
            icon: <RefreshCw size={16} />,
            disabled: blocked,
            onSelect: () => {
              void run({ action: 'failure.probe', failureId: f.id }, '检测来源恢复');
            },
          })) ?? []),
        ...(data?.automation
          ? [
              {
                label: '探索同类频道',
                icon: <Search size={16} />,
                disabled:
                  v.sourceBlocked || !acquiring || !data.automation.enabled || v.state !== 'active',
                onSelect: () => {
                  setFailure('');
                  setExploring(v);
                },
              },
            ]
          : []),
        {
          label: data?.automation ? '检查该频道新资源' : '同步频道',
          icon: <RefreshCw size={16} />,
          disabled:
            v.sourceBlocked ||
            !acquiring ||
            v.state !== 'active' ||
            Boolean(v.failureStates?.length),
          onSelect: () => {
            void run({ action: 'sync', channelId: v.id }, '手动同步频道');
          },
        },
        {
          disabled: v.sourceBlocked && v.state !== 'active',
          label: v.state === 'active' ? (data?.automation ? '停止采集' : '暂停采集') : '恢复采集',
          icon: v.state === 'active' ? <Pause size={16} /> : <Play size={16} />,
          onSelect: () => {
            void run(
              {
                action: 'channel.update',
                channelId: v.id,
                expectedRevision: v.revision,
                state: v.state === 'active' ? 'paused' : 'active',
              },
              '调整频道采集状态',
            );
          },
        },
        {
          disabled: v.sourceBlocked && v.state === 'hidden',
          label: v.state === 'hidden' ? '显示频道' : '隐藏频道',
          icon: v.state === 'hidden' ? <Eye size={16} /> : <EyeOff size={16} />,
          onSelect: () => {
            void run(
              {
                action: 'channel.update',
                channelId: v.id,
                expectedRevision: v.revision,
                state: v.state === 'hidden' ? 'active' : 'hidden',
              },
              '调整频道可见状态',
            );
          },
        },
        {
          label: '删除频道',
          icon: <Trash2 size={16} />,
          onSelect: async () => {
            if (v.collectedCount > 0) {
              if (
                await confirm(
                  '「' +
                    v.title +
                    '」还有 ' +
                    v.collectedCount +
                    ' 条关联视频。请先在频道中处理这些视频。',
                  {
                    title: '频道暂不能删除',
                    confirmLabel: '查看关联视频',
                    cancelLabel: '取消',
                  },
                )
              )
                patchAdminQuery({ 'ui.channel': v.id });
              return;
            }
            await confirmRemoval(
              { action: 'channel.delete', channelId: v.id, expectedRevision: v.revision },
              '删除频道',
              '将移除频道「' + v.title + '」，停止该频道采集。当前关联视频为 0 条。',
            );
          },
        },
      ]}
    />
  );
  const videoSelection = (v: ResourceVideo) => (
    <Button
      size="icon"
      title={selected.includes(v.id) ? '取消选择此资源' : '选择此资源'}
      variant={selected.includes(v.id) ? 'primary' : 'secondary'}
      aria-label={'选择 ' + v.title}
      aria-pressed={selected.includes(v.id)}
      disabled={!canManage || blocked}
      onClick={() =>
        setSelected((ids) =>
          ids.includes(v.id) ? ids.filter((id) => id !== v.id) : [...ids, v.id],
        )
      }
    >
      {selected.includes(v.id) ? (
        <Check size={16} aria-hidden="true" />
      ) : (
        <Square size={16} aria-hidden="true" />
      )}
    </Button>
  );
  const pagination = (
    value: { page: number; pageSize: number; total: number } | null,
    onChange: (page: number) => void = setPage,
  ) =>
    value && (
      <Pagination
        page={value.page}
        pageSize={value.pageSize}
        total={value.total}
        disabled={busy}
        label="资源列表"
        onChange={onChange}
      />
    );
  const filter = (
    <div className="resource-filter-panel">
      <div className="resource-filters resource-sheet-filters resource-compact-filters">
        <TextField
          label="搜索资源"
          icon={<Search size={14.5} aria-hidden="true" />}
          placeholder="搜索视频标题或整理剧名…"
          value={q}
          onChange={(e) => updateFilter(() => setQ(e.target.value))}
        />
        <Select
          label="内容类型"
          value={genre}
          onChange={(e) => updateFilter(() => setGenre(e.target.value))}
        >
          <option value="">全部类型</option>
          {Object.entries(genres).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        {['published', 'candidates'].includes(section) && (
          <Select
            label="所属频道"
            value={channelId}
            disabled={channelOptions.initialLoading}
            onChange={(e) =>
              updateFilter(() => {
                if (section === 'published') setPublishedChannel(e.target.value);
                else patchAdminQuery({ 'ui.channel': e.target.value || null });
              })
            }
          >
            <option value="">全部频道</option>
            {channelOptions.data?.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channel.title}
              </option>
            ))}
          </Select>
        )}
        {section !== 'published' && (
          <Select
            label="发布状态"
            value={filterState}
            onChange={(e) =>
              updateFilter(() => {
                if (section === 'candidates') setReviewState(e.target.value);
                else setChannelFilter(e.target.value);
              })
            }
          >
            {section === 'channels' && <option value="">全部状态</option>}
            {(section === 'channels' ? [...reviewStates, 'candidate'] : reviewStates).map((v) => (
              <option value={v} key={v}>
                {states[v]}
              </option>
            ))}
          </Select>
        )}
        <Select
          label="排序"
          value={sort}
          onChange={(e) => updateFilter(() => setSort(e.target.value))}
        >
          <option value="collected">最新入库</option>
          <option value="newest">最新发布</option>
          <option value="views">播放量优先</option>
          <option value="duration">时长优先</option>
        </Select>
        <Button
          className="resource-more-filters-btn"
          aria-expanded={moreFilters}
          aria-controls="resource-advanced-filters"
          onClick={() => setMoreFilters((value) => !value)}
        >
          <SlidersHorizontal size={14.5} aria-hidden="true" />
          更多筛选
          {[minViews, minDuration, maxDuration, after, sourceHold].filter(Boolean).length > 0
            ? '（' +
              [minViews, minDuration, maxDuration, after, sourceHold].filter(Boolean).length +
              '）'
            : ''}
        </Button>
      </div>
      <div
        id="resource-advanced-filters"
        className="resource-filters resource-advanced-filters"
        hidden={!moreFilters}
      >
        {section === 'published' && (
          <Select
            label="来源管控"
            value={sourceHold}
            onChange={(e) => updateFilter(() => setSourceHold(e.target.value))}
          >
            <option value="">全部来源</option>
            <option value="review">来源待核验</option>
            <option value="blocked">来源已隔离</option>
          </Select>
        )}
        <TextField
          label="最低播放量"
          type="number"
          min={0}
          value={minViews}
          onChange={(e) => updateFilter(() => setMinViews(e.target.value))}
        />
        <TextField
          label="最短时长（秒）"
          type="number"
          min={0}
          max={86400}
          value={minDuration}
          onChange={(e) => updateFilter(() => setMinDuration(e.target.value))}
        />
        <TextField
          label="最长时长（秒）"
          hint={
            maxDuration !== '' && Number(maxDuration) <= 2400
              ? '资源均超过 40 分钟，此范围内暂无资源。'
              : undefined
          }
          type="number"
          min={0}
          max={86400}
          value={maxDuration}
          onChange={(e) => updateFilter(() => setMaxDuration(e.target.value))}
        />
        <TextField
          label="起始发布日期"
          type="date"
          value={after}
          onChange={(e) => updateFilter(() => setAfter(e.target.value))}
        />
      </div>
    </div>
  );
  function openVideo(video: ResourceVideo) {
    setFailure('');
    setEditing(video);
    setCuratedTitle(video.curatedTitle ?? '');
    setEditGenre(video.genre);
  }
  const [expiryClock, setExpiryClock] = useState(Date.now());
  const clockOffset = cacheMetadata ? cacheMetadata.serverTime - cacheMetadata.receivedAt : 0;
  const serverNowMs = Math.max(expiryClock, Date.now()) + clockOffset;
  const videoRows = (videos.data?.items ?? []).map((video) => {
    if (!video.expiresAt || Date.parse(video.expiresAt) > serverNowMs || !video.publication)
      return video;
    return {
      ...video,
      publication: {
        ...video.publication,
        visible: false,
        reasons: [...new Set([...video.publication.reasons, 'video_expired' as const])],
      },
    };
  });
  const selectedVideos = videoRows.filter((v) => selected.includes(v.id));
  const selectedPublishable = selectedVideos.filter((v) => canPublishCandidate(v, serverNowMs));
  const selectedSkipped = selectedVideos.length - selectedPublishable.length;
  const publishedOnly = section === 'published' || filterState === 'published';
  const reviewActions = publishedOnly
    ? (['unpublish'] as const)
    : section === 'candidates'
      ? (['publish'] as const)
      : (['publish', 'reject', 'unpublish'] as const);
  const pagePublishableCount = videoRows.filter((v) => canPublishCandidate(v, serverNowMs)).length;
  useEffect(() => {
    const deadlines = (videos.data?.items ?? [])
      .map((v) => Date.parse(v.expiresAt ?? '') - clockOffset)
      .filter((n) => n > Date.now());
    if (!deadlines.length) return;
    const timer = setTimeout(
      () => setExpiryClock(Date.now()),
      Math.min(2147483647, Math.max(0, Math.min(...deadlines) - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [videos.data, expiryClock, cacheMetadata]);
  return (
    <div className="resource-library-page">
      {data?.failureStates?.map((failure) => (
        <ResourceFailureInfo
          key={failure.id}
          failure={failure}
          canManage={canManage}
          blocked={blocked}
          onProbe={(failureId) => {
            void run({ action: 'failure.probe', failureId }, '检测上游恢复');
          }}
        />
      ))}
      <PageHeader
        title={resourceTitles[section]}
        description={
          {
            channels: channelId
              ? '浏览频道视频，整理资料与发布状态。'
              : data?.automation
                ? `按频道管理来源，启用采集 ${data.automation.activeChannels} / ${data.settings.maxChannels || '不限'}（历史收录 ${data.counts.channels} 个）。`
                : `按频道管理来源，已收录 ${data?.counts.channels ?? '—'} 个频道。`,
            discovery: '搜索公开视频，或导入已知频道与视频链接。',
            candidates: `系统自动审核。${reviewCriteria[theater]}。可查看排除原因、纠正误判或下架资源。`,
            published: `统一核对已发布内容，库存已发布 ${data?.counts.published ?? '—'} 项（客户端当前可见 ${data?.counts.visiblePublished ?? '—'} 项）；上架后持续展示，直至下架、隐藏或来源不可用。`,
            jobs: '跟踪搜索、导入与自动采集的执行结果。',
            settings: '统一管理采集范围、筛选规则与 YouTube 连接。',
            rankings: '客户端持续展示已上架且来源可用的资源。可切换到全库历史查看已撤显的视频。',
          }[section]
        }
        actions={
          <>
            {theaterControl}
            {section === 'channels' && !channelId && (
              <Button asChild variant="primary" disabled={!canManage}>
                <Link href="/admin/resource-library/discovery">
                  <Plus size={15} aria-hidden="true" />
                  添加频道
                </Link>
              </Button>
            )}
            {section === 'discovery' && (
              <Button asChild variant="ghost">
                <Link href="/admin/resource-library/jobs">
                  查看采集任务
                  <ArrowUpRight size={14.5} aria-hidden="true" />
                </Link>
              </Button>
            )}
            <Button
              variant={section === 'rankings' ? 'primary' : undefined}
              onClick={refresh}
              busy={status.loading}
            >
              <RefreshCw size={14.5} aria-hidden="true" />
              {section === 'rankings' ? '刷新榜单' : '刷新'}
            </Button>
          </>
        }
      />
      {status.error && (
        <Notice tone="error">
          <span>{status.error}</span>
          <Button size="sm" className="ml-auto" onClick={status.refresh}>
            重试
          </Button>
        </Notice>
      )}
      {failure &&
        (section !== 'discovery' ||
          !['search', 'import', 'discovery.run'].includes(failureAction)) && (
          <Notice tone="error">{failure}</Notice>
        )}
      {unknown && (
        <Notice tone="warning">
          <span>操作结果待核对，已保留原操作编号。</span>
          <Button
            size="sm"
            className="ml-auto"
            busy={busy}
            onClick={() => {
              if (pending.current) void run(pending.current, pending.current.reason);
            }}
          >
            重试原操作
          </Button>
        </Notice>
      )}
      {message && !failure && (
        <Notice tone="success">
          <span>{message}</span>
          {publishedResult && section !== 'published' && (
            <Button asChild variant="ghost" size="sm">
              <Link href="/admin/resource-library/published">查看已发布资源</Link>
            </Button>
          )}
          {createdJob && (
            <Button asChild variant="ghost" size="sm">
              <Link href={'/admin/resource-library/jobs?ui.job=' + createdJob}>查看该任务</Link>
            </Button>
          )}
        </Notice>
      )}
      {data?.state === 'migration_required' ? (
        <Notice tone="warning">资源库数据表尚未初始化，需要完成资源库升级。</Notice>
      ) : data && data.state !== 'ready' ? (
        <Notice>
          <span>
            {!data.credential.vaultReady
              ? '服务器尚未配置凭据加密密钥，请联系运维。'
              : !data.credential.configured
                ? '尚未连接 YouTube 数据源。请先保存 API Key 并测试连接。'
                : '采集已关闭。启用资源库后即可发现频道或导入链接。'}
          </span>
          {canConfigure && data.credential.vaultReady && (
            <Button asChild variant="secondary" size="sm" className="ml-auto">
              <Link
                href={
                  '/admin/resource-library/settings' +
                  (data.credential.configured ? '' : connectionQuery)
                }
              >
                {data.credential.configured ? '打开采集设置' : '配置 API 连接'}
              </Link>
            </Button>
          )}
        </Notice>
      ) : (
        data?.state === 'ready' &&
        canManage &&
        !data.counts.channels &&
        !data.counts.published &&
        !data.counts.candidates &&
        !data.counts.rejected &&
        ['rankings', 'channels', 'candidates', 'published', 'jobs'].includes(section) && (
          <Notice>
            <span>资源库尚无内容。可按关键词发现频道，也可导入已知的频道或视频链接。</span>
            <Button asChild variant="secondary" size="sm" className="ml-auto">
              <Link href="/admin/resource-library/discovery">前往发现与导入</Link>
            </Button>
          </Notice>
        )
      )}
      {section === 'channels' && !channelId && (
        <>
          {data && (
            <div className="story-bento-strip" role="region" aria-label="频道资源概览">
              <div className="story-bento-card">
                <span className="story-bento-icon" data-tone="emerald" aria-hidden="true">
                  <Play size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">启用采集频道</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>
                        {(data.automation?.activeChannels ?? data.counts.channels).toLocaleString(
                          'en-US',
                        )}
                      </span>
                      <span className="story-bento-fraction">
                        {' '}
                        /{' '}
                        {data.settings.maxChannels
                          ? data.settings.maxChannels.toLocaleString('en-US')
                          : '不限'}
                      </span>
                    </strong>
                    <span className="story-bento-sub">定时轮询新资源</span>
                  </div>
                </div>
              </div>
              <div className="story-bento-card">
                <span className="story-bento-icon" data-tone="teal" aria-hidden="true">
                  <FolderOpen size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">历史收录频道</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>{data.counts.channels.toLocaleString('en-US')}</span>
                      <span className="story-bento-unit">个</span>
                    </strong>
                    <span className="story-bento-sub">全库已建档来源</span>
                  </div>
                </div>
              </div>
              <div className="story-bento-card">
                <span className="story-bento-icon" data-tone="indigo" aria-hidden="true">
                  <Sparkles size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">全库已发布资源</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>{data.counts.published.toLocaleString('en-US')}</span>
                      <span className="story-bento-unit">项</span>
                    </strong>
                    <span className="story-bento-sub">
                      当前可见 {data.counts.visiblePublished?.toLocaleString('en-US') ?? '—'} 项
                    </span>
                  </div>
                </div>
              </div>
              <RejectedCount count={data.counts.rejected} />
            </div>
          )}
          <Card flush className="resource-channels-card resource-collection-sheet">
            <h2 className="sr-only">频道来源目录</h2>
            <div className="resource-unified-toolbar resource-sheet-toolbar">
              <div className="resource-filters resource-compact-filters">
                <TextField
                  label="查找频道"
                  icon={<Search size={14.5} aria-hidden="true" />}
                  value={q}
                  placeholder="搜索频道名称或简介…"
                  onChange={(e) => updateFilter(() => setQ(e.target.value))}
                />
                <Select
                  label="采集状态"
                  value={filterState}
                  onChange={(e) => updateFilter(() => setChannelFilter(e.target.value))}
                >
                  <option value="">全部频道</option>
                  {['active', 'paused', 'hidden'].map((v) => (
                    <option key={v} value={v}>
                      {states[v]}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="resource-unified-toolbar-end">
                <span className="resource-toolbar-summary" translate="no">
                  共 {channels.data?.total ?? data?.counts.channels ?? 0} 个来源
                </span>
                <Segmented
                  label="频道展示方式"
                  value={channelView}
                  onChange={setChannelView}
                  options={[
                    { value: 'gallery', label: '卡片' },
                    { value: 'table', label: '列表' },
                  ]}
                />
              </div>
            </div>
            <div
              className={
                channelView === 'table' && channels.data?.items.length
                  ? 'resource-channel-results resource-sheet-table-wrap'
                  : 'resource-channel-results resource-sheet-body'
              }
            >
              <div
                ref={channelPaging.measureRef}
                className="resource-channel-grid resource-channel-sizing"
                aria-hidden="true"
              />
              <AsyncContent
                loading={channels.loading}
                error={channels.error}
                hasData={channels.loaded}
                onRetry={channels.refresh}
              >
                {channels.data?.items.length ? (
                  channelView === 'gallery' ? (
                    <ResourceChannelGallery items={channels.data.items} actions={channelActions} />
                  ) : (
                    <DataTable
                      label="频道资源"
                      density="compact"
                      stickyActions
                      rows={channels.data.items}
                      columns={[
                        {
                          key: 'channel',
                          title: '频道',
                          width: 230,
                          render: (v) => (
                            <Link
                              className="resource-channel-name"
                              href={'/admin/resource-library/channels?ui.channel=' + v.id}
                            >
                              <Thumbnail src={v.thumbnail} title={v.title} channel />
                              <span>
                                <strong>{v.title}</strong>
                                <small>{v.id}</small>
                              </span>
                            </Link>
                          ),
                        },
                        {
                          key: 'subs',
                          title: '订阅数',
                          width: 88,
                          render: (v) => number(v.subscriberCount),
                        },
                        {
                          key: 'videos',
                          title: '公开视频 / 已收录',
                          width: 152,
                          render: (v) => `${number(v.videoCount)} / ${v.collectedCount}`,
                        },
                        {
                          key: 'published',
                          title: '客户端可见',
                          width: 112,
                          render: (v) => v.publishedCount,
                        },
                        {
                          key: 'state',
                          title: '采集状态',
                          width: 152,
                          render: (v) => (
                            <>
                              <ResourceChannelState channel={v} />
                              {v.failureStates?.[0] && (
                                <ResourceFailureInfo failure={v.failureStates[0]} compact />
                              )}
                            </>
                          ),
                        },
                        {
                          key: 'time',
                          title: '最近同步',
                          width: 148,
                          render: (v) => (v.lastScanAt ? time(v.lastScanAt) : '等待同步'),
                        },
                      ]}
                      actionWidth={88}
                      actions={channelActions}
                    />
                  )
                ) : (
                  <EmptyState
                    icon={<FolderOpen size={22} aria-hidden="true" />}
                    title="还没有收录频道"
                    description="导入频道或视频链接，或从搜索结果中收录。"
                  />
                )}
                {channels.data && (
                  <div className="resource-sheet-footer">
                    {pagination(channels.data, channelPaging.setPage)}
                  </div>
                )}
              </AsyncContent>
            </div>
          </Card>
        </>
      )}
      {section === 'channels' && channelId && (
        <div className="resource-channel-context">
          {currentChannel.data?.items[0] ? (
            <>
              <Thumbnail
                src={currentChannel.data.items[0].thumbnail}
                title={currentChannel.data.items[0].title}
                channel
              />
              <div className="resource-channel-heading">
                <h2>{currentChannel.data.items[0].title}</h2>
                <p>
                  {currentChannel.data.items[0].collectedCount} 项已收录 ·{' '}
                  {currentChannel.data.items[0].publishedCount} 项客户端可见
                </p>
              </div>
              <ResourceChannelState channel={currentChannel.data.items[0]} />
              {channelActions(currentChannel.data.items[0])}
            </>
          ) : (
            <span className="resource-muted">{currentChannel.error || '正在读取频道资料…'}</span>
          )}
        </div>
      )}
      {(section === 'published' ||
        section === 'candidates' ||
        (section === 'channels' && channelId)) && (
        <>
          {(section === 'published' || section === 'candidates') && !channelId && data && (
            <div className="story-bento-strip" role="region" aria-label="视频目录概览">
              <RejectedCount count={data.counts.rejected} />
              <div className="story-bento-card">
                <span
                  className="story-bento-icon"
                  data-tone={section === 'published' ? 'emerald' : 'teal'}
                  aria-hidden="true"
                >
                  <Eye size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">客户端当前可见</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>{data.counts.visiblePublished?.toLocaleString('en-US') ?? '—'}</span>
                      <span className="story-bento-unit">项</span>
                    </strong>
                    <span className="story-bento-sub">已上架且来源可用</span>
                  </div>
                </div>
              </div>
              <div className="story-bento-card">
                <span className="story-bento-icon" data-tone="indigo" aria-hidden="true">
                  <Sparkles size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">累计已发布库存</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>{data.counts.published.toLocaleString('en-US')}</span>
                      <span className="story-bento-unit">项</span>
                    </strong>
                    <span className="story-bento-sub">含超期自动退出目录</span>
                  </div>
                </div>
              </div>
              <div className="story-bento-card">
                <span className="story-bento-icon" data-tone="slate" aria-hidden="true">
                  <FolderOpen size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">收录频道来源</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>{data.counts.channels.toLocaleString('en-US')}</span>
                      <span className="story-bento-unit">个</span>
                    </strong>
                    <span className="story-bento-sub">
                      启用采集{' '}
                      {(data.automation?.activeChannels ?? data.counts.channels).toLocaleString(
                        'en-US',
                      )}{' '}
                      个
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
          <Card flush className="resource-video-workspace resource-collection-sheet">
            <h2 className="sr-only">{resourceTitles[section]}目录</h2>
            {filter}
            {/^[A-Za-z0-9_-]{11}$/.test(requestedVideo) && (
              <Notice>
                <span>仅查看此视频（ID：{requestedVideo}）。</span>
                <Button
                  size="sm"
                  variant="secondary"
                  className="ml-auto"
                  disabled={busy}
                  onClick={() => {
                    setPage(1);
                    setDetails(null);
                    patchAdminQuery({ 'ui.video': null });
                  }}
                >
                  查看全部
                </Button>
              </Notice>
            )}
            {section !== 'channels' && channelOptions.error && (
              <Notice tone="error">
                频道筛选加载失败。<Button onClick={channelOptions.refresh}>重试频道列表</Button>
              </Notice>
            )}
            {!publishedOnly && videoRows.length > 0 && pagePublishableCount === 0 && (
              <Notice tone="warning">
                <span>本页资源均不在可见期内或来源不可访问，无法发布。</span>
              </Notice>
            )}
            <div className="resource-bulk" data-active={selected.length > 0 || undefined}>
              {canManage && (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={blocked || !videoRows.length}
                    aria-pressed={
                      videoRows.length > 0 &&
                      videoRows.every((video) => selected.includes(video.id))
                    }
                    onClick={() =>
                      setSelected(
                        videoRows.every((video) => selected.includes(video.id))
                          ? []
                          : videoRows.map((video) => video.id),
                      )
                    }
                  >
                    {videoRows.length > 0 &&
                    videoRows.every((video) => selected.includes(video.id)) ? (
                      <CheckSquare size={15} aria-hidden="true" />
                    ) : (
                      <Square size={15} aria-hidden="true" />
                    )}
                    全选本页
                  </Button>
                  <span className="resource-bulk-count" role="status" aria-live="polite">
                    已选择 {selected.length} 项
                    {!publishedOnly && selected.length > 0 && selectedSkipped > 0
                      ? `（可发布 ${selectedPublishable.length} 项，跳过 ${selectedSkipped} 项）`
                      : ''}
                  </span>
                  <div className="resource-bulk-actions">
                    {reviewActions.map((action) => (
                      <Button
                        key={action}
                        size="sm"
                        variant={action === 'publish' ? 'primary' : 'secondary'}
                        busy={
                          busy &&
                          pending.current?.action === 'review' &&
                          pending.current.decision === action
                        }
                        disabled={
                          !selected.length ||
                          blocked ||
                          (action === 'publish' && selectedPublishable.length === 0)
                        }
                        onClick={() => review(action, selectedVideos)}
                      >
                        {{ publish: '发布所选', reject: '拒绝所选', unpublish: '下架所选' }[action]}
                      </Button>
                    ))}
                  </div>
                </>
              )}
              <div className="resource-actions resource-video-controls ml-auto">
                {section === 'channels' && channelId && (
                  <Button asChild variant="ghost" size="sm">
                    <Link href="/admin/resource-library/channels">
                      <ChevronLeft size={15} aria-hidden="true" />
                      返回频道
                    </Link>
                  </Button>
                )}
                <div className="resource-page-size">
                  <Select
                    label="每页资源数"
                    layout="inline"
                    value={videoPageSize}
                    disabled={busy}
                    onChange={(event) => updateFilter(() => setVideoPageSize(event.target.value))}
                  >
                    <option value="12">12 条</option>
                    <option value="24">24 条</option>
                    <option value="48">48 条</option>
                  </Select>
                </div>
                <Segmented
                  label="视频展示方式"
                  value={videoView}
                  onChange={setVideoView}
                  options={[
                    { value: 'gallery', label: '封面' },
                    { value: 'table', label: '列表' },
                  ]}
                />
              </div>
            </div>
            <div
              className={
                videoView === 'table' && videoRows.length
                  ? 'resource-sheet-table-wrap'
                  : 'resource-sheet-body'
              }
            >
              <AsyncContent
                loading={videos.loading}
                error={videos.error}
                hasData={videos.loaded}
                onRetry={videos.refresh}
              >
                {videoRows.length ? (
                  videoView === 'gallery' ? (
                    <ResourceVideoGallery
                      items={videoRows}
                      selectedIds={selected}
                      selection={videoSelection}
                      onEdit={openVideo}
                      actions={(video) => deleteVideoButton(video, true)}
                      canEdit={canManage && !blocked}
                      onView={setDetails}
                      showPublication={section === 'published'}
                      serverNowMs={serverNowMs}
                      onPublish={
                        section === 'candidates' ? (video) => review('publish', [video]) : undefined
                      }
                    />
                  ) : (
                    <DataTable
                      label="视频资源"
                      density="compact"
                      rows={videoRows}
                      columns={[
                        {
                          key: 'selection',
                          title: '选择',
                          width: 60,
                          render: videoSelection,
                        },
                        {
                          key: 'video',
                          title: '视频 / 内部剧名',
                          width: 320,
                          render: (v) => (
                            <div className="resource-video-title">
                              <Thumbnail src={v.thumbnail} title={v.title} />
                              <span>
                                <strong>{v.curatedTitle || v.title}</strong>
                                {v.curatedTitle && <small>YouTube 原标题：{v.title}</small>}
                                <ResourceAutomaticPublication video={v} theater={theater} />
                                <small>
                                  {v.channelTitle} · {duration(v.durationSeconds)}
                                </small>
                              </span>
                            </div>
                          ),
                        },
                        {
                          key: 'genre',
                          title: '类型 / 来源',
                          width: 110,
                          render: (v) => (
                            <span>
                              {genres[v.genre]}
                              <small className="resource-muted">
                                {v.source === 'latest'
                                  ? '最新上传'
                                  : v.source === 'backfill'
                                    ? '频道历史回溯'
                                    : v.source === 'popular'
                                      ? '近期热门'
                                      : v.source === 'discovery'
                                        ? '自动发现'
                                        : v.source === 'channel'
                                          ? '频道同步'
                                          : '链接导入'}
                              </small>
                            </span>
                          ),
                        },
                        {
                          key: 'stats',
                          title: '采集时播放量',
                          width: 124,
                          render: (v) => number(v.viewCount),
                        },
                        {
                          key: 'youtubePublishedAt',
                          title: 'YouTube 发布时间',
                          width: 190,
                          render: (v) => <ResourcePublishedTime value={v.publishedAt} />,
                        },
                        {
                          key: 'collectedAt',
                          title: '入库时间',
                          width: 190,
                          render: (v) => (
                            <time dateTime={v.collectedAt ?? undefined}>{time(v.collectedAt)}</time>
                          ),
                        },
                        {
                          key: 'rule',
                          title: '命中依据',
                          width: 180,
                          render: (v) => (
                            <span>
                              {v.matches
                                .map((m) => m.ruleName + '：' + m.terms.join(' + '))
                                .join('；') || '无规则命中记录'}
                              <small className="resource-muted">采集于 {time(v.fetchedAt)}</small>
                            </span>
                          ),
                        },
                        {
                          key: 'state',
                          title: '状态',
                          width: section === 'published' ? 212 : 118,
                          render: (v) =>
                            section === 'published' ? (
                              <ResourcePublicationState video={v} compact />
                            ) : (
                              <>
                                <State value={v.state} />
                                {v.sourceHold && (
                                  <small>
                                    {v.sourceHold === 'review' ? '来源待核验' : '来源已隔离'}
                                  </small>
                                )}
                                {!v.available && (
                                  <small className="resource-muted">来源不可访问</small>
                                )}
                                {v.available &&
                                  candidatePublishBlockReason(v, serverNowMs) ===
                                    'video_expired' && (
                                    <small className="resource-muted">已超过服务端可见期</small>
                                  )}
                              </>
                            ),
                        },
                      ]}
                      stickyActions
                      actionWidth={246}
                      actions={(v) => (
                        <div className="resource-actions">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={v.url} target="_blank" rel="noreferrer">
                              来源
                              <ArrowUpRight size={14} aria-hidden="true" />
                            </Link>
                          </Button>
                          <Button size="sm" onClick={() => setDetails(v)}>
                            查看详情
                          </Button>
                          {section !== 'published' && (
                            <Button
                              size="sm"
                              disabled={!canManage || blocked}
                              onClick={() => openVideo(v)}
                            >
                              整理
                            </Button>
                          )}
                          {deleteVideoButton(v)}
                        </div>
                      )}
                    />
                  )
                ) : (
                  <EmptyState
                    icon={<FolderOpen size={22} aria-hidden="true" />}
                    title={
                      section === 'published' ? '暂无符合条件的已发布资源' : '暂无符合条件的资源'
                    }
                    description={
                      section === 'published'
                        ? '可调整筛选条件。通过自动审核的资源会在这里展示。'
                        : '可调整发布状态、频道或其他筛选条件。'
                    }
                  />
                )}
                {videos.data && (
                  <div className="resource-sheet-footer">{pagination(videos.data)}</div>
                )}
              </AsyncContent>
            </div>
          </Card>
        </>
      )}
      {section === 'discovery' && (
        <>
          {data && (
            <div className="story-bento-strip" role="region" aria-label="发现与配额概览">
              <div className="story-bento-card">
                <span className="story-bento-icon" data-tone="emerald" aria-hidden="true">
                  <Search size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">今日搜索预算</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>{data.quota.searchUsed.toLocaleString('en-US')}</span>
                      <span className="story-bento-fraction">
                        {' '}
                        / {data.settings.searchBudget.toLocaleString('en-US')}
                      </span>
                    </strong>
                    <span className="story-bento-sub">15 分钟同词缓存</span>
                  </div>
                </div>
              </div>
              <div className="story-bento-card">
                <span className="story-bento-icon" data-tone="teal" aria-hidden="true">
                  <RefreshCw size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">今日其他请求</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>{data.quota.dataUsed.toLocaleString('en-US')}</span>
                      <span className="story-bento-fraction">
                        {' '}
                        / {data.settings.dataBudget.toLocaleString('en-US')}
                      </span>
                    </strong>
                    <span className="story-bento-sub">按太平洋时区日结</span>
                  </div>
                </div>
              </div>
              <div className="story-bento-card">
                <span className="story-bento-icon" data-tone="indigo" aria-hidden="true">
                  <FolderOpen size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">启用采集容量</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>
                        {(data.automation?.activeChannels ?? data.counts.channels).toLocaleString(
                          'en-US',
                        )}
                      </span>
                      <span className="story-bento-fraction">
                        {' '}
                        /{' '}
                        {data.settings.maxChannels
                          ? data.settings.maxChannels.toLocaleString('en-US')
                          : '不限'}
                      </span>
                    </strong>
                    <span className="story-bento-sub">
                      每轮上限 {data.settings.newChannelsPerRun} 个
                    </span>
                  </div>
                </div>
              </div>
              <div className="story-bento-card">
                <span className="story-bento-icon" data-tone="slate" aria-hidden="true">
                  <SlidersHorizontal size={16.5} strokeWidth={1.8} />
                </span>
                <div className="story-bento-body">
                  <span className="story-bento-label">启用筛选规则</span>
                  <div className="story-bento-foot">
                    <strong className="story-bento-value" translate="no">
                      <span>{data.rules.filter((rule) => rule.enabled).length}</span>
                      <span className="story-bento-unit">条</span>
                    </strong>
                    <span className="story-bento-sub">自动审核通过后发布</span>
                  </div>
                </div>
              </div>
            </div>
          )}
          <ResourceDiscovery
            data={data}
            search={search}
            target={searchTarget}
            onTargetChange={(target) => {
              setSearchTarget(target);
              setSearchJob('');
            }}
            links={links}
            onSearchChange={setSearch}
            onLinksChange={setLinks}
            onSearch={(forceRefresh = false) => {
              void run(
                {
                  action: 'search',
                  query: search,
                  target: searchTarget,
                  ...(forceRefresh ? { forceRefresh: true } : {}),
                },
                '搜索 YouTube 资源',
              );
            }}
            onImport={(values) => {
              void run({ action: 'import', links: values }, '通过链接导入资源');
            }}
            onDiscover={(continuous = false) => {
              void run(
                { action: 'discovery.run', ...(continuous ? { continuous: true } : {}) },
                continuous ? '持续发现新频道' : '主动发现新频道',
              );
            }}
            discoveryBusy={
              busy && pending.current?.action === 'discovery.run' && !pending.current.continuous
            }
            continuousBusy={
              busy &&
              pending.current?.action === 'discovery.run' &&
              Boolean(pending.current.continuous)
            }
            disabled={!canManage || !acquiring || blocked}
            searchBusy={busy && pending.current?.action === 'search'}
            importBusy={busy && pending.current?.action === 'import'}
            failure={failure}
            hasSearch={Boolean(searchJob)}
            resultCount={
              searchResult.data?.items[0]?.state === 'succeeded'
                ? (searchResult.data.items[0].channelResults?.length ??
                  searchResult.data.items[0].results.length)
                : undefined
            }
          >
            {searchJob && (
              <AsyncContent
                loading={searchResult.loading}
                error={searchResult.error}
                hasData={searchResult.loaded}
                onRetry={searchResult.refresh}
              >
                {searchResult.data?.items[0] && (
                  <>
                    <State value={searchResult.data.items[0].state} />
                    {searchResult.data.items[0].errorCode && (
                      <Notice tone="warning">
                        {errors[searchResult.data.items[0].errorCode] ??
                          '搜索未完成，请查看任务记录。'}
                      </Notice>
                    )}
                    {['queued', 'running'].includes(searchResult.data.items[0].state) && (
                      <EmptyState
                        pending
                        icon={<Search size={22} aria-hidden="true" />}
                        title="正在搜索 YouTube…"
                        description="结果会自动更新，也可在采集任务中查看进度。"
                      />
                    )}
                    {searchResult.data.items[0].channelResults && (
                      <ResourceChannelSearch
                        channels={searchResult.data.items[0].channelResults}
                        disabled={!canManage || blocked}
                        run={run}
                      />
                    )}
                    <div className="resource-result-grid">
                      {searchResult.data.items[0].results.map((v) => (
                        <article className="resource-result" key={v.id}>
                          <Thumbnail src={v.thumbnail} title={v.title} />
                          <strong>{v.title}</strong>
                          <span>{v.channelTitle}</span>
                          <small>
                            {duration(v.durationSeconds)} · {number(v.viewCount)} 次播放
                          </small>
                          <small>
                            YouTube 发布时间 <ResourcePublishedTime value={v.publishedAt} />
                          </small>
                          <div className="resource-actions">
                            <Button asChild variant="ghost" size="sm">
                              <Link href={v.url} target="_blank" rel="noreferrer">
                                来源
                                <ArrowUpRight size={14} aria-hidden="true" />
                              </Link>
                            </Button>
                            <VideoSupplementAction
                              video={v}
                              disabled={!canManage || blocked}
                              run={run}
                            />
                          </div>
                        </article>
                      ))}
                    </div>
                    {searchResult.data.items[0].state === 'succeeded' &&
                      !(
                        searchResult.data.items[0].channelResults?.length ??
                        searchResult.data.items[0].results.length
                      ) && (
                        <EmptyState
                          icon={<FolderOpen size={22} aria-hidden="true" />}
                          title={searchTarget === 'channel' ? '没有找到频道' : '没有找到视频'}
                          description="尝试调整关键词。"
                        />
                      )}
                  </>
                )}
              </AsyncContent>
            )}
          </ResourceDiscovery>
        </>
      )}
      {section === 'rankings' && (
        <ResourceRankingsPage
          videoActions={(video) => deleteVideoButton(video, true)}
          enabled={configured}
          refreshRevision={revision}
          identityScope={identityScope}
        />
      )}
      {section === 'jobs' && (
        <>
          {jobs.data && !historyKey && (
            <div className="story-bento-strip" role="region" aria-label="任务队列概览">
              {(() => {
                const list = jobs.data.items;
                const activeCount = list.filter(
                  (j) =>
                    j.state === 'running' ||
                    j.state === 'queued' ||
                    j.flow?.state === 'syncing' ||
                    j.flow?.state === 'verifying',
                ).length;
                const doneCount = list.filter(
                  (j) => j.state === 'succeeded' && j.flow?.state !== 'syncing',
                ).length;
                const attentionCount = list.filter(
                  (j) =>
                    j.state === 'failed' ||
                    j.state === 'waiting_quota' ||
                    j.flow?.state === 'failed' ||
                    j.flow?.state === 'waiting',
                ).length;
                return (
                  <>
                    <div className="story-bento-card">
                      <span className="story-bento-icon" data-tone="emerald" aria-hidden="true">
                        <FolderOpen size={16.5} strokeWidth={1.8} />
                      </span>
                      <div className="story-bento-body">
                        <span className="story-bento-label">队列来源总数</span>
                        <div className="story-bento-foot">
                          <strong className="story-bento-value" translate="no">
                            <span>{jobs.data.total.toLocaleString('en-US')}</span>
                            <span className="story-bento-unit">个</span>
                          </strong>
                          <span className="story-bento-sub">当前筛选范围</span>
                        </div>
                      </div>
                    </div>
                    <div className="story-bento-card">
                      <span className="story-bento-icon" data-tone="teal" aria-hidden="true">
                        <Play size={16.5} strokeWidth={1.8} />
                      </span>
                      <div className="story-bento-body">
                        <span className="story-bento-label">本页执行与排队</span>
                        <div className="story-bento-foot">
                          <strong className="story-bento-value" translate="no">
                            <span>{activeCount}</span>
                            <span className="story-bento-unit">项</span>
                          </strong>
                          {activeCount > 0 ? (
                            <span className="story-bento-pill" data-tone="ok">
                              <span className="story-bento-pill-dot vb-live-dot" />
                              <span>调度运行中</span>
                            </span>
                          ) : (
                            <span className="story-bento-sub">调度器空闲</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="story-bento-card">
                      <span className="story-bento-icon" data-tone="indigo" aria-hidden="true">
                        <Check size={16.5} strokeWidth={1.8} />
                      </span>
                      <div className="story-bento-body">
                        <span className="story-bento-label">本页已完成</span>
                        <div className="story-bento-foot">
                          <strong className="story-bento-value" translate="no">
                            <span>{doneCount}</span>
                            <span className="story-bento-unit">项</span>
                          </strong>
                          <span className="story-bento-sub">采集核验就绪</span>
                        </div>
                      </div>
                    </div>
                    <div className="story-bento-card">
                      <span
                        className="story-bento-icon"
                        data-tone={attentionCount > 0 ? 'amber' : 'slate'}
                        aria-hidden="true"
                      >
                        <Info size={16.5} strokeWidth={1.8} />
                      </span>
                      <div className="story-bento-body">
                        <span className="story-bento-label">本页待配额 / 需核对</span>
                        <div className="story-bento-foot">
                          <strong className="story-bento-value" translate="no">
                            <span>{attentionCount}</span>
                            <span className="story-bento-unit">项</span>
                          </strong>
                          {attentionCount > 0 ? (
                            <span className="story-bento-pill" data-tone="warn">
                              <span className="story-bento-pill-dot vb-live-dot" />
                              <span>需关注</span>
                            </span>
                          ) : (
                            <span className="story-bento-sub">0 阻塞</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          )}
          {!historyKey && jobView === 'all' && jobs.data?.historicalPublished !== undefined && (
            <p className="resource-muted tabular-nums">
              今日历史补上架 {jobs.data.historicalPublished.toLocaleString('zh-CN')} 条 ·
              已在此前入库，不计入今日有效入库
            </p>
          )}
          <Card flush className="resource-jobs-panel resource-collection-sheet">
            <Tabs
              value={jobView}
              onValueChange={(value) => {
                setJobView(value);
                setPage(1);
                patchAdminQuery({ 'ui.history': null });
              }}
            >
              <div className="resource-sheet-bar">
                <div className="resource-tabs-left">
                  <TabsList variant="line" aria-label="采集任务来源">
                    <TabsTrigger value="all">全部记录</TabsTrigger>
                    <TabsTrigger value="channel">频道任务</TabsTrigger>
                    <TabsTrigger value="video">视频补录</TabsTrigger>
                  </TabsList>
                  <p className="resource-tabs-hint">
                    {historyKey
                      ? '来源任务记录 · 包含当前任务与历史编号'
                      : jobs.data
                        ? `共 ${jobs.data.total} 个来源 · 历史任务默认折叠`
                        : jobs.error || status.error
                          ? '采集任务读取失败'
                          : '正在读取采集任务…'}
                  </p>
                </div>
                <span className="resource-muted">执行期间自动更新</span>
              </div>
              <TabsContent value={jobView}>
                {historyKey && (
                  <div className="resource-jobs-back-bar">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setPage(1);
                        patchAdminQuery({ 'ui.history': null });
                      }}
                    >
                      <ChevronLeft size={14.5} aria-hidden="true" />
                      返回来源列表
                    </Button>
                  </div>
                )}
                <div className="resource-sheet-table-wrap">
                  <AsyncContent
                    loading={jobs.loading || status.initialLoading}
                    error={jobs.error}
                    hasData={jobs.loaded}
                    onRetry={jobs.refresh}
                  >
                    {jobs.loaded && (
                      <ResourceLibraryJobs
                        items={jobs.data?.items ?? []}
                        canManage={canManage}
                        blocked={blocked}
                        requestedJob={requestedJob}
                        detail={jobDetail.data?.items[0]}
                        detailLoading={jobDetail.loading}
                        detailLoaded={jobDetail.loaded}
                        detailError={validJob ? jobDetail.error : '任务编号无效。'}
                        onRetryDetail={jobDetail.refresh}
                        onOpen={(id) => patchAdminQuery({ 'ui.job': id })}
                        onHistory={(key) => {
                          setPage(1);
                          patchAdminQuery({ 'ui.history': key });
                        }}
                        onClose={() => patchAdminQuery({ 'ui.job': null })}
                        footer={
                          jobs.data ? (
                            <div className="resource-sheet-footer">{pagination(jobs.data)}</div>
                          ) : null
                        }
                        onProbe={(failureId) => {
                          void run({ action: 'failure.probe', failureId }, '检测来源恢复');
                        }}
                        onAction={(job, action) => {
                          void run({ action, jobId: job.id, theater: job.theater }, '调整采集任务');
                        }}
                      />
                    )}
                  </AsyncContent>
                </div>
              </TabsContent>
            </Tabs>
          </Card>
        </>
      )}
      {section === 'settings' && data && draft && (
        <ResourceSettingsPanels
          dirty={dirty}
          connection={
            <Card flush className="resource-studio-card resource-connection-panel">
              <div className="resource-studio-header">
                <div className="resource-studio-heading">
                  <h2>YouTube 数据源</h2>
                  <span className="resource-studio-divider" aria-hidden="true" />
                  <p>API 凭据仅在服务器 AES-GCM 加密保存，客户端与响应永不回显明文</p>
                </div>
                <div className="resource-studio-badges">
                  <StatusLabel
                    size="compact"
                    tone={data.credential.configured ? 'success' : 'neutral'}
                  >
                    {data.credential.configured ? '凭据已配置' : '未配置'}
                  </StatusLabel>
                </div>
              </div>

              {canConfigure ? (
                <Form
                  className="resource-studio-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(
                      { action: 'credential.save', apiKey: credential },
                      '更新 YouTube 数据源凭据',
                    );
                  }}
                >
                  <section className="resource-studio-section" aria-label="连接状态与安全策略">
                    <div className="resource-section-bar">
                      <span className="resource-section-heading">连接状态与安全策略</span>
                      <span className="resource-section-caption">
                        仅读取 YouTube Data API v3 公开频道与视频元数据
                      </span>
                    </div>
                    <dl className="resource-telemetry-grid">
                      <div>
                        <dt>最近真实连接验证</dt>
                        <dd>
                          {data.credential.verifiedAt
                            ? time(data.credential.verifiedAt)
                            : '尚未通过真实 API 连接验证'}
                        </dd>
                      </div>
                      <div>
                        <dt>凭据存储安全</dt>
                        <dd>
                          {data.credential.vaultReady
                            ? '服务端主密钥已就绪（AES-GCM 加密封存）'
                            : '服务端加密主密钥待配置'}
                        </dd>
                      </div>
                      <div>
                        <dt>调用范围说明</dt>
                        <dd>公开频道与视频元数据只读访问</dd>
                      </div>
                    </dl>
                  </section>

                  <section
                    className="resource-studio-section resource-studio-section-divider"
                    aria-label="访问凭据配置"
                  >
                    <div className="resource-section-bar">
                      <span className="resource-section-heading">访问凭据配置</span>
                      <span className="resource-section-caption">
                        填写新密钥进行保存或替换；已有密钥不会回显
                      </span>
                    </div>
                    <TextField
                      label="YouTube API Key"
                      type="password"
                      icon={<KeyRound size={15} />}
                      autoComplete="new-password"
                      value={credential}
                      required
                      minLength={20}
                      maxLength={256}
                      onChange={(e) => setCredential(e.target.value)}
                      placeholder={
                        data.credential.configured
                          ? '已加密保存凭据，输入新密钥可覆盖替换'
                          : '填写新密钥进行保存或替换'
                      }
                    />
                    {!data.credential.vaultReady && (
                      <Notice tone="warning">平台加密主密钥尚未配置，不能保存 API 凭据。</Notice>
                    )}
                    {testJob && testResult.data?.items[0] && (
                      <Notice
                        tone={
                          testResult.data.items[0].state === 'succeeded'
                            ? 'success'
                            : testResult.data.items[0].state === 'failed'
                              ? 'error'
                              : 'info'
                        }
                      >
                        <span>
                          连接测试状态：
                          {states[testResult.data.items[0].state] ?? testResult.data.items[0].state}
                          {testResult.data.items[0].errorCode
                            ? ' · ' +
                              (errors[testResult.data.items[0].errorCode] ??
                                testResult.data.items[0].errorCode)
                            : testResult.data.items[0].state === 'succeeded'
                              ? ' · YouTube API 实时连接正常'
                              : ''}
                        </span>
                        <Button asChild variant="ghost" size="sm" className="ml-auto">
                          <Link href={'/admin/resource-library/jobs?ui.job=' + testJob}>
                            查看测试结果
                          </Link>
                        </Button>
                      </Notice>
                    )}
                  </section>

                  <div className="resource-settings-save resource-studio-footer">
                    <p className="resource-security-note">
                      <ShieldCheck size={15} aria-hidden="true" />
                      <span>保存或更换密钥后，建议点击「测试连接」验证服务端实时连通性。</span>
                    </p>
                    <div className="resource-credential-actions">
                      {data.credential.configured && (
                        <Button
                          type="button"
                          variant="danger"
                          className="resource-video-delete-btn"
                          disabled={blocked}
                          onClick={() =>
                            void confirmRemoval(
                              {
                                action: 'credential.delete',
                                expectedRevision: data.connectionRevision,
                              },
                              '删除采集 Key',
                              '删除后将停止 YouTube 采集，保留已入库的频道、视频及历史任务。',
                            )
                          }
                        >
                          删除采集 Key
                        </Button>
                      )}
                      <Button
                        type="button"
                        disabled={!data.credential.configured || blocked}
                        onClick={() =>
                          void run(
                            { action: 'test', videoId: 'STDIrh3YOcI' },
                            '测试 YouTube API 连接',
                          )
                        }
                      >
                        测试连接
                      </Button>
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={!data.credential.vaultReady || blocked}
                      >
                        保存凭据
                      </Button>
                    </div>
                  </div>
                </Form>
              ) : (
                <div className="resource-studio-section">
                  <p>仅超级管理员可更换 API 凭据和采集预算。</p>
                </div>
              )}
            </Card>
          }
          collection={
            <Card flush className="resource-studio-card resource-collection-panel">
              <div className="resource-studio-header">
                <div className="resource-studio-heading">
                  <h2>采集与发布</h2>
                  <span className="resource-studio-divider" aria-hidden="true" />
                  <p>
                    {data.automation
                      ? `启用采集 ${data.automation.activeChannels} / ${draft.maxChannels || '不限'} · 历史总数 ${data.automation.activeChannels + data.automation.pausedChannels} 个`
                      : '调整采集方式、频道容量、请求预算与发布流程'}
                  </p>
                </div>
                <div className="resource-studio-badges">
                  {data?.automation && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="resource-spec-trigger"
                      onClick={() => setSettingsModal('automation')}
                    >
                      <Info size={13.5} aria-hidden="true" />
                      自动审核细则
                    </Button>
                  )}
                  {data?.automation && !data.automation.enabled && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!canConfigure || blocked || dirty}
                      onClick={() =>
                        void run(
                          {
                            action: 'automation.save',
                            expectedRevision: data.automation!.revision,
                            enabled: true,
                          },
                          '启用资源库独立调度',
                        )
                      }
                    >
                      启用独立调度
                    </Button>
                  )}
                </div>
              </div>

              <Form
                className="resource-studio-form"
                onFocusCapture={(event) => {
                  const control = event.target;
                  const footer = event.currentTarget.querySelector('.resource-settings-save');
                  if (
                    control instanceof HTMLElement &&
                    control.matches('input, textarea, select, [role="combobox"]') &&
                    footer &&
                    control.getBoundingClientRect().bottom > footer.getBoundingClientRect().top - 16
                  )
                    control.scrollIntoView({ block: 'center' });
                }}
                onSubmit={(e) => {
                  e.preventDefault();
                  for (const [key, raw] of Object.entries(numberDrafts)) {
                    const trimmed = raw.trim();
                    if (trimmed === '' || !/^-?\d+$/.test(trimmed)) {
                      const label =
                        numberFieldMeta.find((f) => f.key === key)?.label ?? '数值配置项';
                      setFailure(`请填写有效的「${label}」整数。`);
                      return;
                    }
                  }
                  const cleanedQueries = normalizeLines(draft.queries);
                  const cleanedVerified = normalizeLines(
                    draft.verifiedEnglishChannels ?? [],
                    false,
                  );
                  if (cleanedQueries.length > 30) {
                    setFailure(
                      `发现关键词最多保存 30 条，去重后当前共有 ${cleanedQueries.length} 条。`,
                    );
                    return;
                  }
                  if (cleanedQueries.some((item) => item.length > 100)) {
                    setFailure('单条发现关键词长度不能超过 100 个字符。');
                    return;
                  }
                  if (cleanedVerified.some((id) => !/^UC[\w-]{22}$/.test(id))) {
                    setFailure('已核验官方频道 ID 格式无效，每行须为 UC 开头的 24 位频道标识。');
                    return;
                  }
                  if (cleanedVerified.length > 500) {
                    setFailure('已核验官方频道 ID 最多保存 500 个。');
                    return;
                  }
                  if (draft.discoverySearchReserve > draft.searchBudget) {
                    setFailure('发现预留搜索次数不能超过每日搜索预算。');
                    return;
                  }
                  const policy = {
                    brands: normalizeLines(sourcePolicy.brands),
                    blockedChannels: normalizeLines(sourcePolicy.blockedChannels, false),
                    reviewedVideos: normalizeLines(sourcePolicy.reviewedVideos, false),
                  };
                  if (policy.brands.some((item) => !/^[A-Za-z][A-Za-z0-9]{3,31}$/.test(item))) {
                    setFailure('隔离厂商请填写 4 到 32 位英文字母或数字，以字母开头。');
                    return;
                  }
                  if (policy.blockedChannels.some((item) => !/^UC[\w-]{22}$/.test(item))) {
                    setFailure('停采频道 ID 格式无效，每行须为 UC 开头的 24 位频道标识。');
                    return;
                  }
                  if (policy.reviewedVideos.some((item) => !/^[-\w]{11}$/.test(item))) {
                    setFailure('已核验视频 ID 格式无效，每行须为 11 位视频标识。');
                    return;
                  }
                  const parsed = resourceSettings.safeParse({
                    ...draft,
                    reviewMode: 'automatic',
                    queries: cleanedQueries,
                    sourcePolicy: policy,
                    verifiedEnglishChannels: cleanedVerified,
                  });
                  if (!parsed.success) {
                    const fieldLabels: Record<string, string> = {
                      maxChannels: '启用采集频道上限（0 不限）',
                      syncHours: '新视频检查间隔（1–168 小时）',
                      popularLimit: '回溯较老视频收录上限（1–50 条）',
                      newChannelsPerRun: '每轮新增频道上限（1–50 个）',
                      discoveryPages: '每关键词搜索页数上限（1–10 页）',
                      searchBudget: '每日搜索预算（1–10000）',
                      dataBudget: '每日其他请求预算（1–1000000）',
                      discoverySearchReserve: '发现预留搜索次数',
                      projectSearchLimit: 'YouTube 项目每日搜索限额',
                      projectDataLimit: 'YouTube 项目每日其他配额',
                      queries: '发现关键词词库',
                      sourcePolicy: '厂商与来源管控',
                      verifiedEnglishChannels: '已核验官方频道 ID',
                    };
                    const issueField = String(parsed.error.issues[0]?.path[0] ?? '');
                    setFailure(
                      fieldLabels[issueField]
                        ? `请检查「${fieldLabels[issueField]}」的填写范围。`
                        : '请检查同步频率、频道数量和预算范围。',
                    );
                    return;
                  }
                  const config = parsed.data;
                  void (async () => {
                    const base = settingsBase.current;
                    const globalChanged = Boolean(
                      base && connectionFields.some((k) => config[k] !== base[k]),
                    );
                    const localKeys = (Object.keys(config) as (keyof ResourceSettings)[]).filter(
                      (k) =>
                        ![
                          'searchBudget',
                          'dataBudget',
                          'projectDataLimit',
                          'projectSearchLimit',
                          'projectQuotaCheckedAt',
                        ].includes(k),
                    );
                    const localChanged =
                      !base ||
                      localKeys.some((k) => JSON.stringify(config[k]) !== JSON.stringify(base[k]));
                    if (globalChanged && localChanged) {
                      await run(
                        {
                          action: 'configuration.save',
                          expectedRevision: baseRevision,
                          expectedConnectionRevision: connectionBase.current,
                          settings: config,
                        },
                        '保存资源库与全局配额设置',
                      );
                    } else if (globalChanged) {
                      await run(
                        {
                          action: 'connection.save',
                          expectedRevision: connectionBase.current,
                          searchBudget: config.searchBudget,
                          dataBudget: config.dataBudget,
                          projectDataLimit: config.projectDataLimit,
                          projectSearchLimit: config.projectSearchLimit,
                        },
                        '保存全局配额',
                      );
                    } else {
                      await run(
                        {
                          action: 'settings.save',
                          expectedRevision: baseRevision,
                          settings: config,
                        },
                        '保存资源库设置',
                      );
                    }
                  })();
                }}
              >
                <section className="resource-studio-section" aria-label="采集方式">
                  <div className="resource-section-bar">
                    <span className="resource-section-heading">采集方式与自动审核</span>
                    <span className="resource-section-caption">
                      最新上传列表独立检查（不占搜索配额）
                    </span>
                  </div>

                  <div className="resource-studio-grid">
                    <Select
                      label="资源库开关"
                      disabled={!canConfigure || blocked}
                      value={draft.enabled ? 'on' : 'off'}
                      onChange={(e) => changeSetting('enabled', e.target.value === 'on')}
                    >
                      <option value="off">关闭</option>
                      <option value="on">启用</option>
                    </Select>
                    <Select
                      label="定时发现"
                      disabled={!canConfigure || blocked}
                      value={draft.autoDiscovery ? 'on' : 'off'}
                      onChange={(e) => changeSetting('autoDiscovery', e.target.value === 'on')}
                    >
                      <option value="on">开启</option>
                      <option value="off">关闭</option>
                    </Select>
                    <div className="resource-section-title-group">
                      <span className="resource-section-heading">自动审核通过后发布</span>
                      <span className="resource-section-caption">{reviewCriteria[theater]}。</span>
                    </div>
                  </div>
                </section>

                <section
                  className="resource-studio-section resource-studio-section-divider"
                  aria-label="频道与同步"
                >
                  <div className="resource-section-bar">
                    <div className="resource-section-title-group">
                      <span className="resource-section-heading">频道容量与同步调度</span>
                      <span className="resource-section-caption">
                        当前生效轮询间隔：每 {data.settings.syncHours} 小时
                        {theater === 'en'
                          ? `，近 7 天有合格更新的频道每 ${activeEnglishScanHours(data.settings.syncHours)} 小时检查一次，连续无更新的低产频道延长至至少 48 或 72 小时`
                          : '（可设 1–168 小时）'}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="resource-spec-trigger"
                      onClick={() => setSettingsModal('retention')}
                    >
                      <Info size={13.5} aria-hidden="true" />
                      采集范围与保留说明
                    </Button>
                  </div>

                  <div className="resource-studio-grid">
                    {settingsNumbers([
                      'maxChannels',
                      'syncHours',
                      'popularLimit',
                      'newChannelsPerRun',
                      'discoveryPages',
                    ])}

                    <div className="ui-field resource-inline-field" aria-label="频道扩充建议">
                      <span className="resource-inline-label">频道扩充建议预设</span>
                      <div className="resource-inline-control" data-tone="accent">
                        <span className="resource-inline-summary">
                          <Sparkles size={14} aria-hidden="true" />
                          <span>
                            容量 ≥100 · 每轮 ≥15 · 补齐词库
                            {theater === 'en' && draft.syncHours === 24
                              ? ' · 间隔改为 12 小时'
                              : ''}
                          </span>
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="resource-inline-btn"
                          disabled={!canConfigure || blocked}
                          onClick={() => {
                            const existing = normalizeLines(draft.queries);
                            if (existing.length > 30) {
                              setFailure(
                                `当前发现关键词已填写 ${existing.length} 条（上限 30 条），请先精简后再应用扩充建议。`,
                              );
                              return;
                            }
                            const suggestions =
                              theater === 'zh' ? expansionQueries : englishDiscoveryQueries;
                            const mergedQueries = normalizeLines([
                              ...existing,
                              ...suggestions,
                            ]).slice(0, Math.max(existing.length, 30));
                            setFailure('');
                            if (existing.length === 30)
                              setMessage(
                                '发现关键词已满 30 条，已更新容量与预留建议，现有词库保持不变。',
                              );
                            const next = {
                              ...draft,
                              ...(theater === 'en' && draft.syncHours === 24
                                ? { syncHours: 12 }
                                : {}),
                              maxChannels:
                                draft.maxChannels === 0 ? 0 : Math.max(draft.maxChannels, 100),
                              newChannelsPerRun: Math.max(draft.newChannelsPerRun, 15),
                              discoveryPages: Math.max(draft.discoveryPages, 2),
                              discoverySearchReserve: Math.max(
                                draft.discoverySearchReserve,
                                Math.min(10, draft.searchBudget),
                              ),
                              queries: mergedQueries,
                            };
                            setNumberDrafts((prev) => {
                              const copy = { ...prev };
                              if (theater === 'en' && draft.syncHours === 24) delete copy.syncHours;
                              delete copy.maxChannels;
                              delete copy.newChannelsPerRun;
                              delete copy.discoveryPages;
                              delete copy.discoverySearchReserve;
                              return copy;
                            });
                            setDraft(next);
                            setDirty(JSON.stringify(next) !== JSON.stringify(settingsBase.current));
                          }}
                        >
                          应用频道扩充建议
                        </Button>
                      </div>
                    </div>
                  </div>
                </section>

                <section
                  className="resource-studio-section resource-studio-section-divider"
                  aria-label="每日采集预算"
                >
                  <div className="resource-section-bar">
                    <div className="resource-section-title-group">
                      <span className="resource-section-heading">每日采集预算与实时配额</span>
                      <span className="resource-section-caption">
                        按太平洋时区（PT）分日限制本模块请求量，保护 Google Cloud 项目总配额
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="resource-spec-trigger"
                      onClick={() => setSettingsModal('quota')}
                    >
                      <Info size={13.5} aria-hidden="true" />
                      配额与测算说明
                    </Button>
                  </div>

                  <div className="resource-studio-grid">
                    {settingsNumbers(['searchBudget', 'dataBudget', 'discoverySearchReserve'])}

                    <TextField
                      label="YouTube 项目每日搜索限额"
                      type="number"
                      min={1}
                      max={1000000000}
                      value={draft.projectSearchLimit ?? ''}
                      placeholder="待核对（默认 100）…"
                      disabled={!canConfigure || blocked}
                      endAction={
                        <span className="resource-field-unit" aria-hidden="true">
                          次/日
                        </span>
                      }
                      onChange={(event) =>
                        changeSetting(
                          'projectSearchLimit',
                          event.target.value === '' ? null : Number(event.target.value),
                        )
                      }
                    />
                    <TextField
                      label="YouTube 项目每日其他配额"
                      type="number"
                      min={1}
                      max={1000000000}
                      value={draft.projectDataLimit ?? ''}
                      placeholder="待核对（默认 10,000）…"
                      disabled={!canConfigure || blocked}
                      endAction={
                        <span className="resource-field-unit" aria-hidden="true">
                          单位/日
                        </span>
                      }
                      onChange={(event) =>
                        changeSetting(
                          'projectDataLimit',
                          event.target.value === '' ? null : Number(event.target.value),
                        )
                      }
                    />

                    <div className="ui-field resource-inline-field">
                      <span className="resource-inline-label">定时发现搜索上限</span>
                      <div
                        className="resource-inline-control"
                        data-tone={plannedDailyDiscovery > draft.searchBudget ? 'warning' : 'ready'}
                      >
                        <span className="resource-inline-summary">
                          <span className="resource-status-dot" aria-hidden="true" />
                          <span>
                            上限 <strong>{plannedDailyDiscovery}</strong> 次/日
                          </span>
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="resource-inline-link"
                          onClick={() => setSettingsModal('quota')}
                        >
                          查看测算依据
                        </Button>
                      </div>
                    </div>

                    <div className="resource-meter-cell">
                      <div className="resource-meter-head">
                        <span>今日搜索已用</span>
                        <strong>
                          {data.quota.searchUsed} / {data.settings.searchBudget}
                        </strong>
                      </div>
                      <ProgressBar
                        value={data.quota.searchUsed}
                        max={data.settings.searchBudget}
                        label="本模块今日搜索使用量"
                      />
                    </div>
                    <div className="resource-meter-cell">
                      <div className="resource-meter-head">
                        <span>今日其他请求已用</span>
                        <strong>
                          {data.quota.dataUsed} / {data.settings.dataBudget}
                        </strong>
                      </div>
                      <ProgressBar
                        value={data.quota.dataUsed}
                        max={data.settings.dataBudget}
                        label="本模块今日其他请求使用量"
                      />
                    </div>
                    <div className="resource-meter-cell resource-meter-meta">
                      <div className="resource-meter-head">
                        <span>配额统计周期（PT）</span>
                        <strong>{data.quota.date}</strong>
                        {(['zh', 'en', 'global'] as const).map((scope) => (
                          <span key={scope}>
                            {scope === 'zh' ? '中文' : scope === 'en' ? '英文' : '全局'} · 搜索{' '}
                            {data.quota.usage.find(
                              (r) => r.scope === scope && r.bucket === 'search',
                            )?.used ?? 0}{' '}
                            / 数据{' '}
                            {data.quota.usage.find((r) => r.scope === scope && r.bucket === 'data')
                              ?.used ?? 0}
                          </span>
                        ))}
                      </div>
                      <span className="resource-meter-note">
                        {data.settings.projectQuotaCheckedAt
                          ? '项目限额核对于 ' + time(data.settings.projectQuotaCheckedAt)
                          : '官方默认参考：搜索 100 · 其他 10,000'}
                      </span>
                    </div>
                  </div>

                  {((draft.projectSearchLimit !== null &&
                    draft.searchBudget > draft.projectSearchLimit) ||
                    (draft.projectDataLimit !== null &&
                      draft.dataBudget > draft.projectDataLimit)) && (
                    <Notice>
                      本模块预算高于填写的项目限额，请核对预算；项目可能还有其他应用共用额度。
                    </Notice>
                  )}
                </section>

                <section
                  className="resource-studio-section resource-studio-section-divider"
                  aria-label="厂商与来源管控"
                >
                  <div className="resource-section-bar">
                    <div className="resource-section-title-group">
                      <span className="resource-section-heading">厂商与来源管控</span>
                      <span className="resource-section-caption">
                        仅对本剧场生效，每行一项。保存后同步复核存量，保留手动下架和隐藏记录。
                      </span>
                    </div>
                  </div>
                  <div className="resource-studio-grid">
                    {(
                      [
                        [
                          'brands',
                          '隔离厂商',
                          '最多 40 家，仅填英文或数字。提及厂商的片源暂不展示。',
                        ],
                        [
                          'blockedChannels',
                          '停采频道 ID',
                          '最多 500 个。停采该频道，并隔离已有片源。',
                        ],
                        [
                          'reviewedVideos',
                          '已核验视频 ID',
                          '最多 500 个。仅解除单片提及误判，不能覆盖停采或明确的权属声明。',
                        ],
                      ] as const
                    ).map(([key, label, help]) => (
                      <div key={key}>
                        <TextArea
                          label={label}
                          rows={8}
                          spellCheck={false}
                          autoComplete="off"
                          disabled={!canConfigure || blocked}
                          value={sourcePolicy[key].join('\n')}
                          onChange={(e) =>
                            changeSetting('sourcePolicy', {
                              ...sourcePolicy,
                              [key]: e.target.value.split('\n'),
                            })
                          }
                        />
                        <span className="resource-section-caption">{help}</span>
                      </div>
                    ))}
                  </div>
                  <span className="resource-section-caption">
                    解除隔离不代表已取得授权，请另行核对视频及配乐的使用权。
                  </span>
                </section>

                <section
                  className="resource-studio-section resource-studio-section-divider"
                  aria-label="发现关键词词库"
                >
                  <div className="resource-section-bar">
                    <div className="resource-section-title-group">
                      <span className="resource-section-heading">发现关键词词库</span>
                      <span className="resource-section-caption">
                        每行一个查询词，定时发现与持续发现将轮询检索并核验新频道。
                        {theater === 'en' &&
                          '英文定时发现轮换美国、英国、加拿大、澳大利亚、新加坡、菲律宾，每 3 小时最多搜索 3 次视频和 1 次频道。'}
                      </span>
                    </div>
                    <StatusLabel size="compact">
                      共 {draft.queries.filter((item) => item.trim()).length} 组查询词
                    </StatusLabel>
                  </div>
                  {theater === 'en' && (
                    <TextArea
                      label="已核验英文频道 ID（每行一个，缺少音轨标注时辅助判断英文剧情标题）"
                      disabled={!canConfigure || blocked}
                      value={(draft.verifiedEnglishChannels ?? []).join('\n')}
                      onChange={(e) =>
                        changeSetting('verifiedEnglishChannels', e.target.value.split('\n'))
                      }
                    />
                  )}
                  <TextArea
                    label="自动发现关键词"
                    layout="hidden"
                    rows={3}
                    placeholder={
                      theater === 'en'
                        ? '每行填写一个英文发现查询词，例如：vertical drama full movie'
                        : '每行填写一个发现查询词，例如：短剧 全集'
                    }
                    disabled={!canConfigure || blocked}
                    value={draft.queries.join('\n')}
                    onChange={(e) => changeSetting('queries', e.target.value.split('\n'))}
                  />
                </section>

                <div className="resource-settings-save resource-studio-footer">
                  <p className="resource-security-note">
                    <ShieldCheck size={15} aria-hidden="true" />
                    <span>
                      {dirty ? '设置尚未保存' : '采集设置已与服务器同步'} · 配额日 {data.quota.date}
                    </span>
                  </p>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={!canConfigure || !dirty || blocked}
                  >
                    保存采集设置
                  </Button>
                </div>
              </Form>
            </Card>
          }
          rules={
            <Card flush className="resource-studio-card resource-rules-card">
              <div className="resource-studio-header">
                <div className="resource-studio-heading">
                  <h2>短剧筛选规则</h2>
                  <span className="resource-studio-divider" aria-hidden="true" />
                  <p>每组关键词同时满足，不同组满足任一组；排除词仅匹配标题</p>
                </div>
                <div className="resource-studio-badges">
                  <StatusLabel size="compact">共 {data.rules.length} 条规则</StatusLabel>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!canManage || blocked}
                    onClick={() => {
                      const defaultTerm = theater === 'en' ? 'full movie' : '短剧';
                      beginRule({
                        id: crypto.randomUUID(),
                        name: '',
                        genre: 'live_action',
                        enabled: false,
                        field: 'title_description',
                        include: [[defaultTerm]],
                        exclude: [],
                        minDuration: null,
                        maxDuration: null,
                        minViews: null,
                      });
                      setRuleText('');
                      setExcludes('');
                    }}
                  >
                    <Plus size={15} aria-hidden="true" />
                    新增规则
                  </Button>
                </div>
              </div>
              <div className="resource-studio-section">
                <ResourceRuleCards
                  rules={data.rules}
                  canEdit={canManage && !blocked}
                  onEdit={beginRule}
                  onDelete={(rule) =>
                    void confirmRemoval(
                      {
                        action: 'rules.save',
                        expectedRevision: data.rulesRevision,
                        rules: data.rules.filter((item) => item.id !== rule.id),
                      },
                      '删除筛选规则',
                      '将删除「' + rule.name + '」。已审核视频的发布状态保持原样。',
                    )
                  }
                />
              </div>
            </Card>
          }
        />
      )}

      {settingsModal === 'automation' && data && draft && (
        <Modal
          title="自动审核细则"
          description="自动采集与视频补录使用相同的审核规则。通过后自动发布，未通过则自动排除并记录原因。"
          wide
          onClose={() => setSettingsModal(null)}
        >
          <div className="modal-body resource-spec-modal-body">
            <div className="resource-spec-cards">
              <div>
                <strong>{theater === 'en' ? '英文剧场' : '中文剧场'}分类规则</strong>
                <p>{reviewCriteria[theater]}。同一视频可以命中多个分类。</p>
              </div>
              <div>
                <strong>视频资料与时长</strong>
                <p>视频须公开可访问，标题和封面齐全，时长超过 40 分钟。直播和 Shorts 不收录。</p>
              </div>
              <div>
                <strong>审核记录</strong>
                <p>
                  在「审核记录」查看未通过的资源和排除原因。管理员可纠正误判，也可主动下架已发布资源。
                </p>
              </div>
              <div>
                <strong>频道容量与暂停机制</strong>
                <p>
                  暂停或隐藏的频道不占用采集容量（当前启用 {data.automation?.activeChannels ?? 0} /{' '}
                  {draft.maxChannels || '不限'}）。设为 0 时不限制启用数量。
                </p>
              </div>
            </div>
          </div>
          <div className="modal-footer">
            <Button variant="primary" onClick={() => setSettingsModal(null)}>
              我知道了
            </Button>
          </div>
        </Modal>
      )}

      {settingsModal === 'retention' && (
        <Modal
          title="采集范围与入库保留规则"
          description="平衡最新剧集时效性与 API 配额消耗，保留已入库历史决策。"
          onClose={() => setSettingsModal(null)}
        >
          <div className="modal-body resource-spec-modal-body">
            <div className="resource-spec-cards">
              <div>
                <strong>采集时间窗口</strong>
                <p>
                  增量巡检从上次完整扫描接续，覆盖 3 至 30 天。首次或恢复回溯最多扫描 3
                  页，较老视频按播放门槛收录。中文剧场每小时检查可用关键词，英文剧场每 3
                  小时轮换最多 4
                  组搜索，交替按相关性、最新发布和频道检索，每组只看首页。同一搜索完成后 24
                  小时内不重复调度。
                </p>
              </div>
              <div>
                <strong>资源展示规则</strong>
                <p>
                  已入库视频不重复采集；上架后不限展示天数。手动下架、隐藏频道或来源不可用时，客户端停止展示。
                </p>
              </div>
            </div>
            <div className="resource-spec-callout">
              <p>
                同步周期默认从上一次扫描完成后开始计时；当当日配额预算耗尽或队列繁忙时会自动顺延执行。
              </p>
            </div>
          </div>
          <div className="modal-footer">
            <Button variant="primary" onClick={() => setSettingsModal(null)}>
              我知道了
            </Button>
          </div>
        </Modal>
      )}

      {settingsModal === 'quota' && data && draft && (
        <Modal
          title="配额预算与每日消耗测算说明"
          description="按太平洋时区（PT）切分配额日；模块预算仅约束本服务，不代表 Google Cloud 项目实时余额。"
          wide
          onClose={() => setSettingsModal(null)}
        >
          <div className="modal-body resource-spec-modal-body">
            <div className="resource-spec-cards">
              <div>
                <strong>当前配置的发现搜索上限</strong>
                <p>
                  定时发现与持续发现共享本场每日搜索子预算，上限 {plannedDailyDiscovery}{' '}
                  次。巡检与首次回溯使用资料额度，手动热门预览单独使用搜索额度。
                </p>
              </div>
              <div>
                <strong>发现预留释放机制</strong>
                <p>
                  「发现预留搜索次数」包含在每日搜索总预算内；当日发现任务完成后自动释放未用完的预留额度供其他任务使用。
                </p>
              </div>
            </div>
            <div className="resource-spec-callout">
              <p>
                项目限额核对状态：
                {data.settings.projectQuotaCheckedAt
                  ? '最近人工核对于 ' + time(data.settings.projectQuotaCheckedAt)
                  : '尚未人工核对（YouTube 官方默认参考为搜索 100 次/日、其他接口 10,000 单位/日）'}
                。
              </p>
              <div className="resource-actions">
                <Button asChild variant="secondary" size="sm">
                  <Link
                    href="https://console.cloud.google.com/apis/api/youtube.googleapis.com/quotas"
                    target="_blank"
                    rel="noreferrer"
                  >
                    打开 Google Cloud 配额页
                    <ArrowUpRight size={13.5} aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="ghost" size="sm">
                  <Link
                    href="https://developers.google.com/youtube/v3/determine_quota_cost"
                    target="_blank"
                    rel="noreferrer"
                  >
                    官方配额计费说明
                    <ArrowUpRight size={13.5} aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </div>
          </div>
          <div className="modal-footer">
            <Button variant="primary" onClick={() => setSettingsModal(null)}>
              我知道了
            </Button>
          </div>
        </Modal>
      )}

      {details && videoRows.some((video) => video.id === details.id) && (
        <ResourceVideoDetails
          video={videoRows.find((video) => video.id === details.id)!}
          onClose={() => setDetails(null)}
        />
      )}
      {editing && (
        <Drawer
          title="整理资源"
          description="原始 YouTube 资料会保留，内部剧名与分类单独保存。"
          busy={busy}
          footer={
            <Button
              type="submit"
              form="resource-video-editor"
              variant="primary"
              busy={busy}
              disabled={unknown}
            >
              保存整理
            </Button>
          }
          onClose={() => {
            void (async () => {
              await closeEditor('video');
            })();
          }}
        >
          <Form
            id="resource-video-editor"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                {
                  action: 'video.edit',
                  videoId: editing.id,
                  expectedRevision: editing.revision,
                  curatedTitle: curatedTitle || null,
                  genre: editGenre,
                },
                '整理资源信息',
              );
            }}
          >
            <div className="resource-editor-fields">
              {failure && <Notice tone="error">{failure}</Notice>}
              <div className="resource-curate-preview">
                <Thumbnail src={editing.thumbnail} title={editing.title} />
                <p>{editing.title}</p>
                <div className="resource-curate-preview-meta">
                  <span>
                    发布于 <ResourcePublishedTime value={editing.publishedAt} />
                  </span>
                  <Button asChild variant="ghost" size="sm">
                    <Link href={editing.url} target="_blank" rel="noreferrer">
                      在 YouTube 查看
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>
              <TextField
                label="内部剧名"
                maxLength={200}
                value={curatedTitle}
                onChange={(e) => setCuratedTitle(e.target.value)}
              />
              <Select
                label="资源类型"
                value={editGenre}
                onChange={(e) => setEditGenre(e.target.value as ResourceVideo['genre'])}
              >
                {Object.entries(genres).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
          </Form>
        </Drawer>
      )}
      {exploring && data && (
        <ResourceChannelExploration
          channel={exploring}
          rules={data.rules}
          busy={busy}
          unknown={unknown}
          error={failure}
          onClose={() => setExploring(null)}
          onStart={(queries) =>
            run(
              { action: 'channel.explore', channelId: exploring.id, queries },
              '基于频道探索同类来源',
            )
          }
        />
      )}
      {ruleDraft && data && (
        <Modal
          title="编辑筛选规则"
          className="resource-rule-editor"
          wide
          description="规则只筛选资源资料，不会自动修改已审核视频的发布状态。"
          closeDisabled={busy}
          onClose={() => {
            void (async () => {
              await closeEditor('rule');
            })();
          }}
        >
          <Form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = resourceRule.safeParse({
                ...ruleDraft,
                include: ruleText
                  .split('\n')
                  .filter((v) => v.trim())
                  .map((v) =>
                    v
                      .split('+')
                      .map((term) => term.trim())
                      .filter(Boolean),
                  ),
                exclude: excludes
                  .split('\n')
                  .map((v) => v.trim())
                  .filter(Boolean),
              });
              if (!parsed.success) {
                setFailure('规则无效，请检查关键词组、时长和播放量。');
                return;
              }
              void run(
                {
                  action: 'rules.save',
                  expectedRevision: ruleBase.current!.revision,
                  rules: ruleBase.current!.rules.some((v) => v.id === parsed.data.id)
                    ? ruleBase.current!.rules.map((v) =>
                        v.id === parsed.data.id ? parsed.data : v,
                      )
                    : [...ruleBase.current!.rules, parsed.data],
                },
                '更新短剧筛选规则',
              );
            }}
          >
            <div className="modal-body resource-editor-fields">
              {failure && <Notice tone="error">{failure}</Notice>}
              <FormSection title="基本信息" layout="stacked" density="compact">
                <div className="resource-rule-basic">
                  <TextField
                    label="规则名称"
                    required
                    maxLength={80}
                    placeholder={
                      theater === 'en' ? '例如：欧美真人竖屏短剧…' : '例如：真人短剧通用规则…'
                    }
                    value={ruleDraft.name}
                    onChange={(e) => setRuleDraft({ ...ruleDraft, name: e.target.value })}
                  />
                  <div className="resource-settings-grid">
                    <Select
                      label="分类"
                      value={ruleDraft.genre}
                      onChange={(e) =>
                        setRuleDraft({
                          ...ruleDraft,
                          genre: e.target.value as ResourceRule['genre'],
                        })
                      }
                    >
                      {Object.entries(genres).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </Select>
                    <Select
                      label="匹配范围"
                      value={ruleDraft.field}
                      onChange={(e) =>
                        setRuleDraft({
                          ...ruleDraft,
                          field: e.target.value as ResourceRule['field'],
                        })
                      }
                    >
                      <option value="title_description">标题和简介</option>
                      <option value="title">仅标题</option>
                    </Select>
                    <Select
                      label="规则状态"
                      value={ruleDraft.enabled ? 'on' : 'off'}
                      onChange={(e) =>
                        setRuleDraft({ ...ruleDraft, enabled: e.target.value === 'on' })
                      }
                    >
                      <option value="on">启用</option>
                      <option value="off">暂停</option>
                    </Select>
                  </div>
                </div>
              </FormSection>
              <FormSection
                title="关键词匹配"
                description="每行一组，同组同时满足；不同组满足任一组。排除词仅检查标题。"
                layout="stacked"
                density="compact"
              >
                <div className="resource-rule-keywords">
                  <TextArea
                    label="命中词组"
                    required
                    rows={5}
                    placeholder={
                      theater === 'en'
                        ? 'full movie\nshort drama + full episodes'
                        : '短剧\nAI + 漫剧'
                    }
                    hint={
                      theater === 'en'
                        ? '每行一组，同组词以 + 连接，例如 short drama + full episodes；新规则默认暂停，确认后可切换为启用。'
                        : '每行一组，同组词以 + 连接，例如 AI + 漫剧；新规则默认暂停，确认后可切换为启用。'
                    }
                    value={ruleText}
                    onChange={(e) => setRuleText(e.target.value)}
                  />
                  <TextArea
                    label="标题排除词"
                    rows={3}
                    value={excludes}
                    onChange={(e) => setExcludes(e.target.value)}
                  />
                </div>
              </FormSection>
              <FormSection
                title="附加条件"
                description="继承系统要求：大于 40 分钟。可额外限制时长和播放量。"
                layout="stacked"
                density="compact"
              >
                <div className="resource-settings-grid">
                  <TextField
                    label="最短时长（秒）"
                    aria-label="最短时长（秒，可选）"
                    type="number"
                    min={0}
                    max={86400}
                    value={ruleDraft.minDuration ?? ''}
                    onChange={(e) =>
                      setRuleDraft({
                        ...ruleDraft,
                        minDuration: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                  />
                  <TextField
                    label="最长时长（秒）"
                    aria-label="最长时长（秒，可选）"
                    type="number"
                    min={2401}
                    max={86400}
                    value={ruleDraft.maxDuration ?? ''}
                    onChange={(e) =>
                      setRuleDraft({
                        ...ruleDraft,
                        maxDuration: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                  />
                  <TextField
                    label="最低播放量"
                    aria-label="最低播放量（可选）"
                    type="number"
                    min={0}
                    value={ruleDraft.minViews ?? ''}
                    onChange={(e) =>
                      setRuleDraft({ ...ruleDraft, minViews: e.target.value || null })
                    }
                  />
                </div>
              </FormSection>
            </div>
            <div className="modal-footer">
              <Button disabled={busy} onClick={() => void closeEditor('rule')}>
                取消
              </Button>
              <Button type="submit" variant="primary" busy={busy} disabled={unknown}>
                保存筛选规则
              </Button>
            </div>
          </Form>
        </Modal>
      )}
    </div>
  );
}
