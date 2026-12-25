import { Link } from './shared';
import { useEffect, useState, type ReactNode } from 'react';
import {
  AsyncContent,
  Card,
  EmptyState,
  Modal,
  Notice,
  Pagination,
  RankBadge,
  Select,
  StatusLabel,
} from '@videobuddy/platform-ui';
import {
  ChartNoAxesCombined,
  Compass,
  FolderCheck,
  Info,
  ListFilter,
  Search,
  Library,
} from 'lucide-react';
import { KeyFacts } from './components/console-content';
import { Button, TextField } from './components/console-controls';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/ui/tabs';
import { useResourceApi } from './resource-library-api';
import { useResourceQuery } from './useResourceQuery';
import { useWorkspaceSection } from './useWorkspaceSection';
import { ResourceVideoGallery } from './ResourceLibraryCollections';
import { ResourceVideoDetails } from './ResourceVideoDetails';
import { resourceErrors } from './resource-library-presentation';
import type {
  RankedVideo,
  ResourceRankings,
  ResourceVideo,
} from '@videobuddy/business-contracts/resource-library-v1';

const stateLabels: Record<string, string> = {
  idle: '等待每日核对',
  queued: '排队核对中',
  running: '正在核对播放量',
  waiting_quota: '等待配额恢复',
  succeeded: '今日已核对',
  failed: '本轮核对未完成',
  cancelled: '核对已取消',
  disabled: '采集已暂停',
  paused: '核对额度不足',
  waiting_acquisition: '等待采集完成',
};

// A fresh visibility check alone does not mean the ranking has changed.
function rankingContent(items: RankedVideo[]) {
  return JSON.stringify(items, (key, value) => (key === 'checkedAt' ? undefined : value));
}

export function ResourceRankingsPage({
  enabled,
  refreshRevision,
  identityScope = '',
  videoActions,
}: {
  enabled: boolean;
  refreshRevision: number;
  identityScope?: string;
  videoActions?: (video: ResourceVideo) => ReactNode;
}) {
  const [board, setBoard] = useWorkspaceSection('资源库榜单类型', 'latest', [
    'latest',
    'views',
  ] as const);
  const api = useResourceApi();
  const [range, setRange] = useState('visible');
  const [period, setPeriod] = useState('');
  const [q, setQ] = useState('');
  const [genre, setGenre] = useState('');
  const [size, setSize] = useState('24');
  const [page, setPage] = useState(1);
  const [manual, setManual] = useState(0);
  const [poll, setPoll] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<'daily-spec' | 'stats-spec' | null>(null);

  const days = period || (board === 'latest' ? '3' : '30');
  const params = { board, days, page: String(page), pageSize: size, q, genre, scope: range };
  const scope = identityScope + ':rankings:' + JSON.stringify(params),
    manualKey = refreshRevision + ':' + manual,
    revision = manualKey + ':' + poll;
  const query = useResourceQuery((signal) => api.rankings(params, signal), scope, revision, {
    enabled,
  });
  const [accepted, setAccepted] = useState<{
    scope: string;
    manualKey: string;
    data: ResourceRankings;
  } | null>(null);
  useEffect(() => {
    if (
      query.data &&
      !query.loading &&
      query.settledRevision === revision &&
      (accepted?.scope !== scope ||
        accepted.manualKey !== manualKey ||
        accepted.data.items.some(
          (item) =>
            !query.data?.items.some(
              (current) =>
                current.id === item.id &&
                current.publication?.visible === item.publication?.visible,
            ),
        ))
    )
      setAccepted({ scope, manualKey, data: query.data });
  }, [query.data, query.loading, query.settledRevision, revision, scope, manualKey, accepted]);
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (document.visibilityState === 'visible' && !query.loading) setPoll((n) => n + 1);
    };
    if (!query.loading && query.loaded && document.visibilityState === 'visible')
      timer = setTimeout(check, 60000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [enabled, scope, revision, query.loading, query.loaded]);
  const data = query.loaded ? (accepted?.scope === scope ? accepted.data : query.data) : null;
  const details = data?.items.find((item) => item.id === detailId);
  useEffect(() => {
    if (detailId && !details) setDetailId(null);
  }, [detailId, details]);
  const changed = Boolean(
    data &&
    query.data &&
    !query.loading &&
    (rankingContent(data.items) !== rankingContent(query.data.items) ||
      data.total !== query.data.total),
  );
  const statistics = query.loaded ? query.data?.statistics : undefined;
  const daily = query.loaded ? query.data?.daily : undefined;
  const overview = daily?.overview;
  const change = (action: () => void) => {
    setPage(1);
    action();
  };
  const retry = () => setManual((n) => n + 1);

  return (
    <>
      {daily && overview && (
        <div
          className="story-bento-strip resource-ranking-metrics"
          role="region"
          aria-label="今日采集统计"
        >
          {(
            [
              [
                '今日新发现',
                daily.discovered,
                !daily.complete,
                overview.unresolved
                  ? `核验中 ${overview.unresolved.toLocaleString('zh-CN')} 条`
                  : overview.closedWithoutDecision
                    ? `已结束未入库 ${overview.closedWithoutDecision.toLocaleString('zh-CN')} 条`
                    : '按视频去重',
                Compass,
                'emerald',
                false,
              ],
              [
                '今日有效入库',
                overview.effective,
                false,
                '今日新增且在架',
                FolderCheck,
                'teal',
                false,
              ],
              [
                '今日自动排除',
                daily.excluded,
                !daily.complete,
                '今日发现中已排除',
                ListFilter,
                'indigo',
                false,
              ],
              ['客户端可见', overview.available, false, '', Library, 'slate', true],
            ] as const
          ).map(([label, value, lowerBound, hint, Icon, tone, showSpec]) => (
            <div key={label} className="story-bento-card">
              <span className="story-bento-icon" data-tone={tone} aria-hidden="true">
                <Icon size={16.5} strokeWidth={1.8} />
              </span>
              <div className="story-bento-body">
                <span className="story-bento-label">{label}</span>
                <div className="story-bento-foot">
                  <strong className="story-bento-value" translate="no">
                    {value === null ? (
                      '—'
                    ) : (
                      <>
                        <span>{`${lowerBound ? '≥ ' : ''}${value.toLocaleString('en-US')}`}</span>
                        <span className="story-bento-unit">条</span>
                      </>
                    )}
                  </strong>
                  {showSpec ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="resource-spec-trigger"
                      onClick={() => setActiveModal('daily-spec')}
                    >
                      <Info size={13} aria-hidden="true" />
                      统计口径
                    </Button>
                  ) : (
                    <span className="story-bento-sub">{hint}</span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Card flush className="resource-ranking-panel resource-collection-sheet">
        <h2 className="sr-only">榜单资源目录</h2>
        <Tabs
          value={board}
          onValueChange={(value) =>
            change(() => {
              setBoard(value);
              setPeriod('');
            })
          }
        >
          <div className="resource-sheet-bar">
            <div className="resource-tabs-left">
              <TabsList variant="line" aria-label="资源榜单">
                <TabsTrigger value="latest">最新</TabsTrigger>
                <TabsTrigger value="views">播放量榜</TabsTrigger>
              </TabsList>
              <p className="resource-tabs-hint">
                {board === 'latest' ? '按 YouTube 发布时间倒序' : '按累计播放量快照排序'} ·
                {range === 'visible' ? '仅客户端可见' : '含撤显及已下架资源'}
              </p>
            </div>

            {statistics && (
              <div className="resource-ranking-pill-bar">
                <StatusLabel
                  appearance="inline"
                  tone={
                    statistics.state === 'succeeded'
                      ? 'success'
                      : ['failed', 'waiting_quota'].includes(statistics.state)
                        ? 'warning'
                        : 'neutral'
                  }
                  pending={statistics.state === 'running'}
                >
                  {stateLabels[statistics.state] ?? '等待核对'}
                </StatusLabel>
                <span className="resource-ranking-pill-divider" aria-hidden="true" />
                <span className="resource-ranking-pill-metric">
                  本剧场 <strong>{statistics.requestsUsed}</strong>/{statistics.requestLimit} 次
                </span>
                <span className="resource-ranking-pill-metric">
                  双剧场 <strong>{statistics.projectRequestsUsed}</strong>/
                  {statistics.projectRequestLimit} 次
                </span>
                <span className="resource-ranking-pill-metric">
                  已核对 <strong>{statistics.checkedCount}</strong> 条
                </span>
                {statistics.jobId && (
                  <Button asChild variant="ghost" size="sm" className="resource-spec-trigger">
                    <Link href={'/admin/resource-library/jobs?ui.job=' + statistics.jobId}>
                      核对任务
                    </Link>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="resource-spec-trigger"
                  onClick={() => setActiveModal('stats-spec')}
                >
                  <Info size={13.5} aria-hidden="true" />
                  核对说明
                </Button>
              </div>
            )}
          </div>

          <TabsContent value={board}>
            <div className="resource-filters resource-sheet-filters resource-compact-filters">
              <TextField
                label="搜索资源"
                icon={<Search size={14.5} aria-hidden="true" />}
                placeholder="搜索视频名称或整理后的剧名…"
                value={q}
                onChange={(e) => change(() => setQ(e.target.value))}
              />
              <Select
                label="资源类型"
                value={genre}
                onChange={(e) => change(() => setGenre(e.target.value))}
              >
                <option value="">全部类型</option>
                <option value="live_action">真人短剧</option>
                <option value="animation">动漫</option>
                <option value="ai_animation">AI 真人剧</option>
              </Select>
              <Select
                label="发布时间范围"
                value={days}
                onChange={(e) => change(() => setPeriod(e.target.value))}
              >
                <option value="1">原片发布近 1 天</option>
                <option value="3">原片发布近 3 天</option>
                <option value="7">原片发布近 7 天</option>
                <option value="30">原片发布近 30 天</option>
              </Select>
              <Select
                label="资源范围"
                value={range}
                onChange={(e) => change(() => setRange(e.target.value))}
              >
                <option value="visible">客户端可见</option>
                <option value="history">全库历史</option>
              </Select>
              <Select
                label="每页资源数量"
                value={size}
                onChange={(e) => change(() => setSize(e.target.value))}
              >
                <option value="12">12 条/页</option>
                <option value="24">24 条/页</option>
                <option value="48">48 条/页</option>
              </Select>
            </div>

            <div className="resource-sheet-body">
              {statistics?.errorCode && (
                <Notice tone="warning">
                  {statistics.errorCode === 'RESOURCE_MODULE_BUDGET'
                    ? '采集与播放量核对共用的“其他请求预算”已用完，等待下一配额日。上方仅统计播放量核对请求，并非共享预算用量。'
                    : (resourceErrors[statistics.errorCode] ?? '本轮核对尚未完成，原有数据保留。')}
                </Notice>
              )}
              {changed && (
                <Notice>
                  榜单数据有更新，当前浏览位置已保留。
                  <Button
                    size="sm"
                    className="ml-auto"
                    onClick={() => {
                      if (query.data) setAccepted({ scope, manualKey, data: query.data });
                    }}
                  >
                    更新榜单
                  </Button>
                </Notice>
              )}

              <AsyncContent
                loading={query.loading}
                error={query.error}
                hasData={query.loaded}
                onRetry={retry}
              >
                {data?.items.length ? (
                  <div className="resource-video-workspace">
                    <ResourceVideoGallery
                      items={data.items}
                      showPublication
                      compact
                      selection={
                        board === 'views'
                          ? (video) => (
                              <RankBadge rank={data.items.find((v) => v.id === video.id)!.rank} />
                            )
                          : undefined
                      }
                      canEdit={false}
                      onView={(video) => setDetailId(video.id)}
                      actions={(video) => (
                        <>
                          {video.state === 'published' && (
                            <Button asChild variant="ghost" size="sm">
                              <Link href={'/admin/resource-library/published?ui.video=' + video.id}>
                                已发布库
                              </Link>
                            </Button>
                          )}
                          {videoActions?.(video)}
                        </>
                      )}
                    />
                  </div>
                ) : (
                  <EmptyState
                    icon={<ChartNoAxesCombined />}
                    title="当前范围暂无资源"
                    description="可切换资源范围或调整原片发布时间。浏览榜单不会触发采集。"
                  />
                )}
                {data && (
                  <div className="resource-sheet-footer">
                    <Pagination
                      label="资源榜单"
                      page={page}
                      pageSize={Number(size)}
                      total={data.total}
                      disabled={query.loading}
                      unit="条"
                      onChange={setPage}
                    />
                  </div>
                )}
              </AsyncContent>
            </div>
          </TabsContent>
        </Tabs>

        {daily && overview && activeModal === 'daily-spec' && (
          <Modal
            title="今日采集统计口径"
            description={`统计区间：北京时间 ${daily.date} 00:00 至次日 00:00 · 按视频去重计算`}
            wide
            onClose={() => setActiveModal(null)}
          >
            <div className="modal-body resource-spec-modal-body">
              <div className="resource-spec-cards">
                <div>
                  <strong>今日新发现</strong>
                  <p>本剧场今天首次记录的视频。跨天重复扫描不计新增，部分视频尚在核验中。</p>
                </div>
                <div>
                  <strong>今日有效入库</strong>
                  <p>今天首次入库且仍符合展示条件的视频。可包含此前发现、今天才入库的视频。</p>
                </div>
                <div>
                  <strong>今日自动排除</strong>
                  <p>
                    今天新发现且最后一次自动审核未通过的视频。含未入库的排除记录，纠正上架后不再计入。
                  </p>
                </div>
                <div>
                  <strong>客户端可见</strong>
                  <p>
                    本剧场已上架、来源可用且频道未隐藏的视频，不限入库时间。切换全库历史或筛选原片发布时间，只影响榜单列表。
                  </p>
                </div>
              </div>
              <div className="resource-spec-callout">
                <KeyFacts
                  items={[
                    {
                      label: '已结束未入库',
                      value: `${overview.closedWithoutDecision.toLocaleString('zh-CN')} 条`,
                    },
                    { label: '核验中', value: `${overview.unresolved.toLocaleString('zh-CN')} 条` },
                    {
                      label: '今日历史补上架',
                      value: `${overview.historicalPublished.toLocaleString('zh-CN')} 条`,
                    },
                  ]}
                />
                <p>
                  已结束未入库指任务结束时未取得审核结果的视频，不计入自动排除，无需人工审核。历史补上架指今天上架、此前已入库的视频，可在「采集任务」查看数量。
                </p>
                {daily.discoveryStats && (
                  <>
                    <p>
                      今日新收录频道 {daily.discoveryStats.newChannels} 个，今日入库仍隔离{' '}
                      {daily.discoveryStats.held} 条。
                    </p>
                    {daily.discoveryStats.byQuery.length > 0 && (
                      <details>
                        <summary>定时搜索产出（按启动日汇总）</summary>
                        <p>
                          仅计已结算的搜索页。入库含待核验片源，不含后续频道同步。重复命中按次数统计。
                        </p>
                        {daily.discoveryStats.byQuery.map((q) => (
                          <p key={q.query}>
                            <strong>{q.query}</strong>
                            <br />
                            搜索 {q.searches} 次 · 新频道 {q.addedChannels} 个 · 入库{' '}
                            {q.addedVideos} 条 · 重复 {q.duplicates} 次
                          </p>
                        ))}
                      </details>
                    )}
                  </>
                )}
                {!daily.complete && (
                  <p>
                    从{' '}
                    {new Date(daily.trackingStartedAt).toLocaleString('zh-CN', {
                      timeZone: 'Asia/Shanghai',
                      hour12: false,
                    })}{' '}
                    开始记录明细，标有「≥」的数字为已记录的下限。
                  </p>
                )}
                <p>
                  发现和排除按首次发现日统计，有效入库按首次入库日统计，三项不能直接相加减。采集配额按太平洋时间重置。
                </p>
              </div>
            </div>
            <div className="modal-footer">
              <Button variant="primary" onClick={() => setActiveModal(null)}>
                我知道了
              </Button>
            </div>
          </Modal>
        )}

        {activeModal === 'stats-spec' && (
          <Modal
            title="播放量核对与子额度说明"
            description="榜单播放量为定期核对的累计快照，浏览与切换榜单不会触发外部采集。"
            onClose={() => setActiveModal(null)}
          >
            <div className="modal-body resource-spec-modal-body">
              <div className="resource-spec-cards">
                <div>
                  <strong>共享预算子上限</strong>
                  <p>
                    双剧场每天合计最多核对 120 次。中文剧场分配 90 次，英文剧场分配 15 次，另有 15
                    次共享。各剧场上限会随共享额度使用情况变化，也受每日其他请求预算的 5% 限制。
                  </p>
                </div>
                <div>
                  <strong>按批核验公开状态</strong>
                  <p>
                    每批最多核对 50
                    条。核对与复核计入其他请求预算，不占搜索额度。确认失效后撤显，仅缺少播放量的公开视频仍保留。预算不足时顺延核对。
                  </p>
                </div>
              </div>
              <div className="resource-spec-callout">
                <p>
                  全库历史按原片发布时间筛选，保留历史播放量快照。最近一次播放量统计时间可在「资源详情」中查看。
                </p>
              </div>
            </div>
            <div className="modal-footer">
              <Button variant="primary" onClick={() => setActiveModal(null)}>
                我知道了
              </Button>
            </div>
          </Modal>
        )}

        {details && <ResourceVideoDetails video={details} onClose={() => setDetailId(null)} />}
      </Card>
    </>
  );
}
