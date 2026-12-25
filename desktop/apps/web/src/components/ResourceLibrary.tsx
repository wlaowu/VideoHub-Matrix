import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { selectedTheater } from '../domain/channel-binding';
import type { DiscoveryBoard, Theater } from '../../../../contracts/resource-library';
import type { ReactNode } from 'react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import { ResourceUsageProvider } from './ResourceUsage';
import { CatalogProbeProvider, CatalogProbeStatus } from './CatalogProbeStatus';
import { OriginalBatchDialog } from './OriginalBatchDialog';
import { ResourceAutomation } from './ResourceAutomation';
import { Library, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import type { AccountStatus } from '../../../../contracts/publisher';
import {
  catalogFiltersSchema,
  type CatalogVideo,
  type CatalogFilters,
} from '../../../../contracts/resource-library';
import { useResourceQuery, useResourceReader } from '../hooks/useResourceLibrary';
import {
  Button,
  TextField,
  NumberField,
  DateField,
  Select,
  Pagination,
  PageHeader,
  IconButton,
} from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';
import { ResourceDetail } from './ResourceDetail';
import {
  boardDescriptions,
  ResourceDiscovery,
  resourceViews,
  type DiscoveryMetric,
} from './ResourceDiscovery';
import { ResourceVideoCard } from './ResourceVideoCard';
import { ResourceSummary } from './ResourceSummary';
import { resourceDate, resourceGenres } from './ResourcePresentation';
import '../styles/resources.css';

const empty = () => ({
  q: '',
  genre: '',
  after: '',
  before: '',
  min: '',
  max: '',
  views: '',
});
function utc(value: string, end: boolean) {
  if (!value) return undefined;
  const date = new Date(`${value}T${end ? '23:59:59.999' : '00:00:00.000'}`);
  return Number.isNaN(date.valueOf()) ? 'invalid' : date.toISOString();
}
export function ResourceLibrary({
  account,
  snapshot,
  state,
  openChannels,
  openJob,
  initialAutomatic = false,
  batchJob,
  closeBatch,
}: {
  account: AccountStatus;
  batchJob?: string;
  closeBatch?: () => void;
  snapshot?: PublisherSnapshot;
  state?: PublisherState;
  openChannels?: () => void;
  openJob?: (id: string) => void;
  initialAutomatic?: boolean;
}) {
  const scope = account.session_scope ?? '';
  const [preview, setPreview] = useState<Theater>('zh');
  const bound = snapshot?.settings?.selected_channel && snapshot.settings.selected_google_account;
  const selected = selectedTheater(snapshot?.settings);
  const youtube = account.workspace_provider === 'youtube';
  const theater = youtube ? (bound ? (selected ?? 'zh') : preview) : 'zh';
  return (
    <ResourceUsageProvider
      key={JSON.stringify([scope, theater])}
      value={
        !youtube || snapshot?.workspace_ready
          ? {
              theater,
              usage: (snapshot?.automation?.usage ?? []).filter(
                (u) => (u.theater ?? 'zh') === theater,
              ),
              snapshot,
              state,
              openJob,
              openChannels,
            }
          : { usage: [] }
      }
    >
      <ResourceLibraryScope
        theater={theater}
        theaterControl={
          youtube &&
          (bound ? (
            selected ? (
              <span className="resource-theater-badge" data-configured="true">
                <i className="resource-theater-dot" aria-hidden="true" />
                <span className="resource-theater-prefix">当前赛道</span>
                <strong>{selected === 'en' ? '英文剧场' : '中文剧场'}</strong>
              </span>
            ) : (
              <span className="resource-theater-badge is-preview">
                <i className="resource-theater-dot is-warn" aria-hidden="true" />
                <span>中文剧场预览 · 请到发布频道设置内容剧场</span>
              </span>
            )
          ) : (
            <Select
              label="预览剧场"
              value={theater}
              onValueChange={(v) => {
                if (v === 'zh' || v === 'en') setPreview(v);
              }}
            >
              <option value="zh">中文剧场</option>
              <option value="en">英文剧场</option>
            </Select>
          ))
        }
        account={account}
        scope={scope}
        summarySupported={snapshot?.workspace_features.includes('resource_summary_v2') ?? false}
        automation={
          snapshot && state && (!youtube || snapshot.workspace_ready) ? (
            <ResourceAutomation
              hideReview={!!batchJob}
              snapshot={snapshot}
              state={state}
              initialAutomatic={initialAutomatic}
              openChannels={openChannels}
              openJob={openJob}
            />
          ) : null
        }
      />
      {batchJob && closeBatch && snapshot && state && (
        <OriginalBatchDialog
          key={JSON.stringify([scope, batchJob])}
          jobId={batchJob}
          snapshot={snapshot}
          state={state}
          close={closeBatch}
          openJob={openJob}
        />
      )}
    </ResourceUsageProvider>
  );
}
function ResourceLibraryScope({
  theater,
  theaterControl,
  account,
  scope,
  automation,
  summarySupported,
}: {
  account: AccountStatus;
  scope: string;
  automation: ReactNode;
  theater: Theater;
  theaterControl: ReactNode;
  summarySupported: boolean;
}) {
  const [foreground, setForeground] = useState(document.visibilityState === 'visible');
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  const [readerGeneration, setReaderGeneration] = useState(0);
  const reader = useResourceReader(
    scope,
    readerGeneration,
    account.workspace_provider === 'youtube',
    theater,
  );
  const cached = useRef(false);
  const [viewTab, setViewTab] = useState<(typeof resourceViews)[number]['id']>('all');
  const [boardPages, setBoardPages] = useState({ latest: 1, views: 1, growth7d: 1 });
  const [boardRevision, setBoardRevision] = useState(0);
  const [boardRetryMessage, setBoardRetryMessage] = useState('');
  const [selectedMetric, setSelectedMetric] = useState<DiscoveryMetric | undefined>();
  const viewTitle = resourceViews.find(({ id }) => id === viewTab)!.label;
  const tabs = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(empty),
    [q, setQ] = useState('');
  const [sort, setSort] = useState<CatalogFilters['sort']>('listed');
  const [page, setPage] = useState(1),
    [revision, setRevision] = useState(0);
  const [more, setMore] = useState(false),
    [selected, setSelected] = useState<CatalogVideo | null>(null);
  const [denial, setDenial] = useState('');
  const [unavailableIds, setUnavailableIds] = useState<ReadonlySet<string>>(() => new Set());
  const [restoreAt, setRestoreAt] = useState<{ view: typeof viewTab; revision: number } | null>(
    null,
  );
  const visibilityNotice = useRef<HTMLParagraphElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const autoWithdrawal = useRef(false);
  const invalidated = useCallback((id: string, reload = true, passive = false) => {
    autoWithdrawal.current = passive;
    setUnavailableIds((previous) => new Set([...previous, id]));
    setSelected((current) => (passive && current?.id !== id ? current : null));
    setRestoreAt(null);
    if (reload) setRevision((value) => value + 1);
  }, []);
  useEffect(() => {
    if (unavailableIds.size && !autoWithdrawal.current) visibilityNotice.current?.focus();
  }, [unavailableIds]);
  const denied = useCallback(
    (message: string) => {
      setDenial(message);
      setSelected(null);
      reader.close();
    },
    [reader],
  );
  const access = account.logged_in && !!account.access?.canStart && !!scope;
  useEffect(() => {
    // An unchanged initial keyword must not reset a page selected after mounting.
    if (draft.q === q) return;
    const timer = window.setTimeout(() => {
      setQ(draft.q);
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [draft.q, q]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (!reader.direct && !cached.current) {
        setSelected(null);
        setReaderGeneration((value) => value + 1);
      }
      setForeground(true);
    };
    const suspend = () => {
      setForeground(false);
      if (!reader.direct && !cached.current) {
        setSelected(null);
        reader.close();
      }
    };
    const visibility = () => (document.visibilityState === 'visible' ? refresh() : suspend());
    window.addEventListener('focus', refresh);
    window.addEventListener('blur', suspend);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('blur', suspend);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [reader]);
  const parsed = useMemo(
    () =>
      catalogFiltersSchema.safeParse({
        page,
        q,
        sort,
        genre: draft.genre || undefined,
        publishedAfter: utc(draft.after, false),
        publishedBefore: utc(draft.before, true),
        minDuration: draft.min === '' ? undefined : Number(draft.min),
        maxDuration: draft.max === '' ? undefined : Number(draft.max),
        minViews: draft.views || undefined,
      }),
    [page, q, sort, draft],
  );
  const board = viewTab === 'all' ? null : viewTab;
  const currentPage = board ? boardPages[board] : page;
  const viewRevision = revision + (board ? boardRevision : 0);
  const canRead = access && (foreground || reader.direct || cached.current) && !denial;
  const query = canRead
    ? board
      ? { kind: 'discovery' as const, board, page: currentPage }
      : parsed.success && draft.q === q
        ? { kind: 'videos' as const, filters: parsed.data }
        : null
    : null;
  const probeView = JSON.stringify([query, viewRevision]);
  const [refreshView, setRefreshView] = useState<string>();
  useEffect(() => {
    if (refreshView && refreshView !== probeView) setRefreshView(undefined);
  }, [refreshView, probeView]);
  const result = useResourceQuery(reader, query, viewRevision, denied, {
    active: foreground,
    detailId: !board && cached.current ? selected?.id : undefined,
  });
  const rows = result.data?.kind === 'videos' ? result.data.data : null;
  const boardRows = result.data?.kind === 'discovery' ? result.data.data : null;
  const currentRows = rows ?? boardRows;
  useEffect(() => {
    if (!result.busy) setBoardRetryMessage('');
  }, [result.busy]);
  const refreshBoard = () => {
    setRefreshView(JSON.stringify([query, viewRevision + 1]));
    setBoardRetryMessage(result.error?.message ?? '');
    setBoardRevision((value) => value + 1);
  };
  if (currentRows) cached.current = !!currentRows.cache?.supported;
  const visibleItems = rows?.items.filter((item) => !unavailableIds.has(item.id)) ?? [];
  useEffect(() => {
    if (
      !reader.direct &&
      (result.expired || (query && cached.current && !currentRows && !result.busy))
    ) {
      setSelected(null);
    }
  }, [reader.direct, result.expired, currentRows, result.busy]);
  useEffect(() => {
    if (
      !reader.direct &&
      selected &&
      currentRows &&
      !result.busy &&
      !result.error &&
      !currentRows.cache?.supported &&
      !currentRows.items.some((item) => item.id === selected.id)
    )
      invalidated(selected.id, false);
  }, [reader.direct, selected, currentRows, result.busy, result.error, invalidated]);
  useEffect(() => {
    const ids = currentRows?.cache?.unavailableIds ?? [];
    for (const id of ids) invalidated(id, false);
    if (ids.length && !board) setRevision((value) => value + 1);
  }, [currentRows?.cache?.unavailableIds, invalidated, board]);
  useEffect(() => {
    // Automatic refreshes and responses from another view cannot restore an unavailable card.
    if (
      restoreAt?.view === viewTab &&
      result.revision === restoreAt.revision &&
      currentRows &&
      !result.busy &&
      !result.error
    ) {
      setUnavailableIds(new Set());
      setRestoreAt(null);
    }
  }, [restoreAt, viewTab, result.revision, currentRows, result.busy, result.error]);
  const corrected = useRef(false);
  const changeBoardPage = (currentBoard: DiscoveryBoard, next: number) => {
    setBoardPages((pages) => ({ ...pages, [currentBoard]: next }));
    setSelected(null);
    corrected.current = false;
  };
  useEffect(() => {
    if (!currentRows || corrected.current) return;
    const last = Math.min(100000, Math.max(1, Math.ceil(currentRows.total / 20)));
    if (currentPage <= last) return;
    if (board) changeBoardPage(board, last);
    else setPage(last);
    corrected.current = true;
  }, [currentRows, currentPage, board]);
  const changeView = (next: typeof viewTab) => {
    setBoardRetryMessage('');
    setViewTab(next);
    setSelected(null);
    corrected.current = false;
  };
  const changeFields = (patch: Partial<typeof draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setPage(1);
    setSelected(null);
    corrected.current = false;
  };
  const change = (field: keyof typeof draft, value: string) => changeFields({ [field]: value });
  const resetFilters = () => {
    changeFields(empty());
    setQ('');
    setSort('listed');
    searchInput.current?.focus({ preventScroll: true });
  };
  const hasFilters = Object.values(draft).some(Boolean) || sort !== 'listed';
  const advancedFilters = [
    ...(draft.after || draft.before
      ? [
          {
            name: '发布时间',
            text: `${draft.after || '不限'} 至 ${draft.before || '不限'}`,
            clear: () => changeFields({ after: '', before: '' }),
          },
        ]
      : []),
    ...(draft.min || draft.max
      ? [
          {
            name: '视频时长',
            text: `${draft.min || '0'}–${draft.max || '不限'} 秒`,
            clear: () => changeFields({ min: '', max: '' }),
          },
        ]
      : []),
    ...(draft.views
      ? [{ name: '最低播放量', text: draft.views, clear: () => change('views', '') }]
      : []),
  ];
  const refresh = () => {
    setDenial('');
    setRefreshView(JSON.stringify([query, viewRevision + 1]));
    setRevision(revision + 1);
    setRestoreAt({ view: viewTab, revision: viewRevision + 1 });
    corrected.current = false;
  };
  const library = (
    <section className="resource-library" aria-label="资源库">
      <PageHeader
        title="短剧片源与选片中心"
        headingLabel="资源库"
        description={<CatalogProbeStatus />}
        actions={
          <>
            {theaterControl}
            <Button disabled={result.busy || !access} onClick={refresh}>
              <RefreshCw size={14} aria-hidden="true" />
              刷新资源
            </Button>
          </>
        }
      />
      {!access ? (
        <div className="notice">
          {!account.logged_in || !account.access?.canStart
            ? '请登录并开通发布业务后查看资源库。'
            : '资源库需要新版后台，请安全退出应用后重新启动。'}
        </div>
      ) : !foreground && !reader.direct && !cached.current ? (
        <p role="status" className="notice">
          返回窗口后将重新核对资源可见状态。
        </p>
      ) : (
        <>
          {!denial && (
            <ResourceSummary
              reader={reader}
              supported={summarySupported}
              active={foreground}
              revision={revision}
              denied={denied}
            />
          )}
          <section className="resource-catalog-card" aria-label="片源目录">
            {automation}
            <header className="resource-catalog-header">
              <h2 className="sr-only">片源目录</h2>
              <div className="resource-catalog-lead">
                <div ref={tabs} className="resource-view-tabs" role="tablist" aria-label="资源视图">
                  {resourceViews.map(({ id, label }, index) => (
                    <PrimitiveButton
                      key={id}
                      variant="ghost"
                      size="none"
                      id={`resource-view-${id}`}
                      type="button"
                      role="tab"
                      aria-selected={viewTab === id}
                      aria-controls="resource-catalog-panel"
                      tabIndex={viewTab === id ? 0 : -1}
                      onClick={() => changeView(id)}
                      onKeyDown={(event) => {
                        const last = resourceViews.length - 1;
                        const next =
                          event.key === 'ArrowRight'
                            ? (index + 1) % resourceViews.length
                            : event.key === 'ArrowLeft'
                              ? (index + last) % resourceViews.length
                              : event.key === 'Home'
                                ? 0
                                : event.key === 'End'
                                  ? last
                                  : null;
                        if (next === null) return;
                        event.preventDefault();
                        changeView(resourceViews[next].id);
                        tabs.current?.querySelectorAll('button')[next]?.focus();
                      }}
                    >
                      {label}
                    </PrimitiveButton>
                  ))}
                </div>
                {currentRows && !denial && (
                  <div className="resource-result-heading" aria-live="polite">
                    {currentRows.cache?.unavailableIds.length ? (
                      '正在更新资源数量…'
                    ) : (
                      <>
                        共 <span translate="no">{currentRows.total.toLocaleString('zh-CN')}</span>{' '}
                        条可见资源
                      </>
                    )}
                  </div>
                )}
              </div>
              {!board ? (
                <div className="resource-toolbar" role="group" aria-label="筛选资源">
                  <TextField
                    ref={searchInput}
                    label="搜索资源"
                    icon={<Search size={15} aria-hidden="true" />}
                    value={draft.q}
                    name="resource-search"
                    autoComplete="off"
                    maxLength={100}
                    spellCheck={false}
                    placeholder="搜索剧名、原标题或描述…"
                    onChange={(e) => change('q', e.target.value)}
                  />
                  <Select
                    label="资源类型"
                    value={draft.genre}
                    onValueChange={(selectedValue) => change('genre', selectedValue)}
                  >
                    <option value="">全部类型</option>
                    {Object.entries(resourceGenres).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                  <Select
                    label="排序"
                    value={sort}
                    onValueChange={(selectedValue) => {
                      const next = catalogFiltersSchema.shape.sort.parse(selectedValue);
                      setSort(next);
                      setPage(1);
                      setSelected(null);
                      corrected.current = false;
                    }}
                  >
                    <option value="listed">最近上架</option>
                    <option value="newest">视频最新</option>
                    <option value="views">播放量最高</option>
                    <option value="duration">时长最长</option>
                  </Select>
                  <Button
                    ref={filterToggle}
                    className="resource-filter-toggle"
                    aria-label="更多筛选"
                    aria-expanded={more}
                    aria-controls="resource-more"
                    onClick={() => setMore((v) => !v)}
                  >
                    <SlidersHorizontal size={15} aria-hidden="true" />
                    更多筛选
                    {advancedFilters.length > 0 && (
                      <span className="count-badge" aria-hidden="true">
                        {advancedFilters.length}
                      </span>
                    )}
                  </Button>
                  {hasFilters && (
                    <Button
                      variant="ghost"
                      className="resource-filter-reset"
                      onClick={resetFilters}
                    >
                      重置筛选
                    </Button>
                  )}
                </div>
              ) : (
                <div className="resource-board-tools">
                  <span>{boardDescriptions[board]}</span>
                  <IconButton
                    variant="ghost"
                    label={`刷新${viewTitle}`}
                    title={`刷新${viewTitle}`}
                    disabled={result.busy || !!denial}
                    onClick={refreshBoard}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                  </IconButton>
                </div>
              )}
            </header>
            <div
              id="resource-catalog-panel"
              role="tabpanel"
              aria-labelledby={`resource-view-${viewTab}`}
            >
              {!board && (
                <>
                  {advancedFilters.length > 0 && (
                    <div className="resource-filter-summary" aria-label="已生效高级筛选">
                      <span>已选条件</span>
                      {advancedFilters.map((filter) => (
                        <Button
                          key={filter.name}
                          className="resource-filter-chip"
                          aria-label={`清除${filter.name}筛选`}
                          onClick={() => {
                            filter.clear();
                            filterToggle.current?.focus({ preventScroll: true });
                          }}
                        >
                          <span>
                            {filter.name}：{filter.text}
                          </span>
                          <X size={13} aria-hidden="true" />
                        </Button>
                      ))}
                    </div>
                  )}
                  <div id="resource-more" className="resource-more" hidden={!more || !!denial}>
                    <fieldset className="resource-filter-group">
                      <legend>发布时间</legend>
                      <div className="resource-range-filters">
                        <DateField
                          label="视频发布开始日期"
                          value={draft.after}
                          onValueChange={(selectedValue) => change('after', selectedValue)}
                        />
                        <DateField
                          label="视频发布结束日期"
                          value={draft.before}
                          onValueChange={(selectedValue) => change('before', selectedValue)}
                        />
                      </div>
                    </fieldset>
                    <fieldset className="resource-filter-group">
                      <legend>视频时长</legend>
                      <div className="resource-range-filters">
                        <NumberField
                          label="最小时长（秒）"
                          min={0}
                          max={86400}
                          value={draft.min}
                          onValueChange={(selectedValue) => change('min', selectedValue)}
                        />
                        <NumberField
                          label="最大时长（秒）"
                          min={0}
                          max={86400}
                          value={draft.max}
                          onValueChange={(selectedValue) => change('max', selectedValue)}
                        />
                      </div>
                    </fieldset>
                    <fieldset className="resource-filter-group resource-other-filters">
                      <legend>其他条件</legend>
                      <TextField
                        label="最低播放量"
                        inputMode="numeric"
                        maxLength={15}
                        spellCheck={false}
                        value={draft.views}
                        onChange={(e) => change('views', e.target.value)}
                        hint="填写完整数字，未知播放量由服务端处理。"
                      />
                    </fieldset>
                  </div>
                  {!parsed.success && (
                    <p role="alert" className="error">
                      请检查筛选条件：开始日期不能晚于结束日期，时长为 0–86400
                      秒，最低播放量为整数。
                    </p>
                  )}
                </>
              )}
              {currentRows?.cache?.updateAvailable && !denial && (
                <div className="resource-notice" role="status">
                  <p>{board ? '榜单有更新' : '资源有更新'}</p>
                  <Button disabled={result.busy} onClick={board ? refreshBoard : refresh}>
                    {board ? '载入更新' : '载入最新资源'}
                  </Button>
                </div>
              )}
              {currentRows?.cache &&
                !denial &&
                (currentRows.cache.stale ||
                  !online ||
                  currentRows.cache.warning ||
                  result.error) && (
                  <p className="resource-notice" role="status">
                    {currentRows.cache.stale || !online || result.error
                      ? `暂未同步，上次核验 ${resourceDate(currentRows.cache.checkedAt)}。`
                      : ''}
                    {currentRows.cache.warning}
                  </p>
                )}
              {(denial || result.error || boardRetryMessage) && (
                <div className="resource-notice" role="alert">
                  <p>{denial || result.error?.message || boardRetryMessage}</p>
                  {currentRows && <span className="secondary">当前显示上次读取的资料。</span>}
                  <Button
                    disabled={!!boardRetryMessage && result.busy}
                    onClick={board && !denial ? refreshBoard : refresh}
                  >
                    {board && !denial ? '重试榜单' : '重试读取'}
                  </Button>
                </div>
              )}
              {unavailableIds.size > 0 && !denial && (
                <p ref={visibilityNotice} role="status" tabIndex={-1} className="resource-notice">
                  该资源已不可见，已移出当前列表。
                  {result.busy ? '正在更新资源数量…' : '可刷新资源以核对最新状态。'}
                </p>
              )}
              {!board &&
                result.busy &&
                (!reader.direct || !rows || result.revision === restoreAt?.revision) && (
                  <p role="status" className="resource-notice">
                    {rows ? '正在刷新资源…' : '正在读取资源…'}
                  </p>
                )}
              {rows && !denial && (
                <>
                  {visibleItems.length === 0 ? (
                    <div className="resource-empty">
                      <Library size={28} aria-hidden="true" />
                      <h2>{rows.total === 0 ? '暂无符合条件的资源' : '本页已无资源'}</h2>
                      <p className="secondary">可调整筛选条件或刷新列表。</p>
                    </div>
                  ) : (
                    <div className="resource-grid" role="list" aria-label="视频资源">
                      {visibleItems.map((item) => (
                        <div key={item.id} role="listitem">
                          <ResourceVideoCard
                            item={item}
                            imageRevision={revision}
                            view={() => {
                              setSelected(item);
                              setSelectedMetric(undefined);
                            }}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  <Pagination
                    label="资源"
                    page={page}
                    pageSize={20}
                    itemCount={visibleItems.length}
                    total={rows.total}
                    disabled={result.busy}
                    onChange={(value) => {
                      if (value <= 100000) {
                        setPage(value);
                        setSelected(null);
                        corrected.current = false;
                      }
                    }}
                  />
                </>
              )}
              {board && !denial && (
                <ResourceDiscovery
                  board={board}
                  page={currentPage}
                  title={viewTitle}
                  rows={boardRows}
                  busy={result.busy && !boardRetryMessage}
                  revision={viewRevision}
                  unavailableIds={unavailableIds}
                  changePage={(next) => {
                    if (next <= 100000) changeBoardPage(board, next);
                  }}
                  view={(item, metric) => {
                    setSelected(item);
                    setSelectedMetric(metric);
                  }}
                />
              )}
            </div>
          </section>
          {selected && !denial && (
            <ResourceDetail
              key={selected.id}
              item={selected}
              metric={selectedMetric}
              reader={reader}
              active={foreground}
              close={() => setSelected(null)}
              denied={denied}
              unavailable={(id) => invalidated(id, !reader.direct)}
              contentVersion={
                currentRows?.cache?.supported ? currentRows.cache.contentAt : undefined
              }
            />
          )}
        </>
      )}
    </section>
  );
  return (
    <CatalogProbeProvider
      view={probeView}
      refresh={refreshView === probeView}
      scope={scope}
      theater={theater}
      items={
        board
          ? (boardRows?.items.filter((item) => !unavailableIds.has(item.id)) ?? [])
          : visibleItems
      }
      foreground={foreground}
      online={online}
      ready={
        !!query &&
        result.revision === viewRevision &&
        !!currentRows &&
        !result.expired &&
        !result.error
      }
      loading={result.busy}
      invalidated={invalidated}
      denied={denied}
    >
      {library}
    </CatalogProbeProvider>
  );
}
