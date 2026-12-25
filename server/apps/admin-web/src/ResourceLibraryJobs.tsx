import { Link } from './shared';
import { ResourceFailureInfo } from './ResourceFailureInfo';
import { Tooltip } from '@videobuddy/platform-ui';
import type { ReactNode } from 'react';

import {
  ActionMenu,
  AsyncContent,
  Card,
  DataTable,
  EmptyState,
  MetricCard,
  Notice,
} from '@videobuddy/platform-ui';
import { Drawer } from '@videobuddy/platform-ui/components/ui/Drawer';
import {
  Clock3,
  History,
  Info,
  RotateCcw,
  X,
  Search,
  Link2,
  RefreshCw,
  Radio,
  PlugZap,
  ArrowUpRight,
} from 'lucide-react';
import type { ResourceJob } from '@videobuddy/business-contracts/resource-library-v1';
import {
  ResourceState,
  ResourceThumbnail,
  ResourcePublishedTime,
  resourceKinds,
  resourceErrors,
} from './resource-library-presentation';
import { Button } from './components/console-controls';
import { time } from './labels';

const discoveryPhases = {
  scan: '轮流检索频道与视频来源',
  verify: '核对频道历史内容',
  admit: '收录合格频道',
  batch_wait: '本批新增达到上限，稍后自动继续',
  capacity_wait: '等待频道容量',
  completed: '本次可检索分页与候选已处理完毕',
  scan_limit: '达到本任务扫描上限，部分范围尚未处理',
};

const acquisitionNames = {
  latest: '最新资源检查',
  popular: '历史热门采集',
  explore: '同类频道探索',
};

function JobResult({
  job,
  compact = false,
  metricsShown = false,
}: {
  job: ResourceJob;
  compact?: boolean;
  metricsShown?: boolean;
}) {
  if (job.kind === 'sync' && job.progress?.phase.includes(' · '))
    return (
      <span>
        {job.progress.phase} · 新增 {job.progress.addedVideos} 条资源
      </span>
    );
  if (job.failureProbe)
    return (
      <span>
        恢复检测
        {job.state === 'succeeded' ? '已完成' : job.state === 'failed' ? '未通过' : '等待执行'}
        <small className="resource-muted">采集历史与原预算保留</small>
      </span>
    );
  if (job.acquisition?.lane === 'explore')
    return (
      <span>
        新增 {job.progress?.addedChannels ?? 0} 个频道 · 视频同步待完成{' '}
        {job.acquisition.pendingSyncs} 个
        {job.acquisition.failedSyncs > 0 && ` · 同步异常 ${job.acquisition.failedSyncs} 个`}
        <small className="resource-muted">
          搜索 {job.acquisition.searchUsed}/3 · 其他请求 {job.acquisition.dataUsed}/30 · 尚未核验{' '}
          {job.acquisition.unverified} 个 · 剩余搜索词 {job.acquisition.remainingQueries} 组
        </small>
      </span>
    );
  if (job.preview) return <span>视频预览 {job.preview.items.length} 条 · 未入库</span>;
  if (job.flow?.state === 'syncing') return <span>频道已加入 · 视频同步中</span>;
  if (job.flow?.state === 'completed' && job.flow.addedVideos === 0)
    return <span>频道已加入，当前无可收录视频</span>;
  if (job.kind === 'test')
    return (
      <span>
        {job.state === 'succeeded'
          ? '连接验证通过'
          : job.state === 'failed'
            ? '连接验证失败'
            : job.state === 'cancelled'
              ? '连接验证已取消'
              : '等待连接验证结果'}
      </span>
    );
  if (job.statisticsRefresh)
    return (
      <span>
        已核对 {job.statisticsRefresh.checkedCount} 条 · 请求 {job.statisticsRefresh.requestsUsed} /{' '}
        {job.statisticsRefresh.requestLimit} 次
        <small className="resource-muted">仅更新播放量，原资料与审核保留</small>
      </span>
    );
  if (job.kind === 'refresh') return <span>历史资料刷新任务 · 已停用</span>;
  const discovery = job.progress?.discovery;
  if (discovery && metricsShown)
    return (
      <span>
        已覆盖 {discovery.processedKeywords} / {discovery.totalKeywords} 组关键词
      </span>
    );
  if (discovery)
    return (
      <span>
        已覆盖 {discovery.processedKeywords} / {discovery.totalKeywords} 组关键词 · 已检索{' '}
        {discovery.pages} 页
        <small className="resource-muted">
          新增 {job.progress!.addedChannels} 个频道 · 待处理候选 {discovery.pendingChannels} 个 ·{' '}
          {discoveryPhases[discovery.phase]}
        </small>
      </span>
    );
  if (
    job.scanned === 0 &&
    !job.progress?.completedInputs &&
    !['succeeded', 'failed', 'cancelled'].includes(job.state)
  )
    return (
      <span>{job.state === 'waiting_quota' ? '等待配额，尚未处理资源' : '尚未取得处理结果'}</span>
    );
  if (job.kind === 'search')
    return (
      <span>
        找到 {job.channelResults?.length ?? job.results.length} 条
        {job.channelResults ? '频道' : '视频'} · 尚未收录
      </span>
    );
  if (compact && job.excluded)
    return (
      <span>
        规则排除 {job.excluded} 项
        <small className="resource-muted">当时记录的结果；未记录详细原因时不作推断</small>
      </span>
    );
  if (!job.progress)
    return (
      <span>
        扫描 {job.scanned} · 命中 {job.matched} · 排除 {job.excluded}
        <small className="resource-muted">历史任务未记录新增数量</small>
      </span>
    );
  if (metricsShown)
    return (
      <span>
        暂缓 {job.progress.deferred} · 不可访问 {job.progress.unavailable}
      </span>
    );
  return (
    <span>
      新增 {job.progress.addedChannels} 个频道 · {job.progress.addedVideos} 条资源
      {!compact && (
        <small className="resource-muted">
          重复 {job.progress.duplicates} · 排除 {job.excluded} · 暂缓 {job.progress.deferred} ·
          不可访问 {job.progress.unavailable}
        </small>
      )}
    </span>
  );
}

function JobMedia({ job }: { job: ResourceJob }) {
  const items = job.sourceSummary?.items ?? [];
  const Icon = {
    search: Search,
    import: Link2,
    sync: RefreshCw,
    refresh: RefreshCw,
    discovery: Radio,
    test: PlugZap,
  }[job.kind];
  return items.length ? (
    <span
      className={'resource-job-media' + (items.length > 1 ? ' resource-job-media-multiple' : '')}
    >
      {items.slice(0, 3).map((source, index) => (
        <ResourceThumbnail
          key={source.id + index}
          src={source.thumbnail}
          title={source.title || source.id}
          channel={source.kind === 'channel'}
        />
      ))}
    </span>
  ) : (
    <span className="resource-job-symbol">
      <Icon size={20} aria-hidden="true" />
    </span>
  );
}
function JobIdentity({
  job,
  link = false,
  compact = false,
}: {
  job: ResourceJob;
  link?: boolean;
  compact?: boolean;
}) {
  const title =
    job.sourceSummary?.title || (job.channelId ? job.channelId : resourceKinds[job.kind]);
  const content = (
    <>
      <JobMedia job={job} />
      <span>
        <strong>{title}</strong>
        <small>
          {job.failureProbe
            ? '故障恢复检测'
            : job.acquisition
              ? acquisitionNames[job.acquisition.lane]
              : resourceKinds[job.kind]}{' '}
          ·{' '}
          {job.sourceSummary?.items.some((item) => !item.title)
            ? '来源资料待获取'
            : 'YouTube 资源库'}
        </small>
        {!compact &&
          job.sourceSummary?.items
            .filter((source) => source.kind === 'video')
            .map((source, index) => (
              <small key={source.id + index}>
                {job.sourceSummary!.total > 1 ? (source.title || source.id) + ' · ' : ''}
                YouTube 发布时间 <ResourcePublishedTime value={source.publishedAt} />
              </small>
            ))}
      </span>
    </>
  );
  return link ? (
    <Tooltip content={title}>
      <Link
        className="resource-job-identity"
        href={'/admin/resource-library/jobs?ui.job=' + job.id}
        aria-label={'查看任务：' + title}
      >
        {content}
      </Link>
    </Tooltip>
  ) : (
    <div className="resource-job-identity">{content}</div>
  );
}
export function ResourceLibraryJobs({
  items,
  canManage,
  blocked,
  onAction,
  onProbe,
  footer,
  requestedJob,
  detail,
  detailLoading,
  detailLoaded,
  detailError,
  onOpen,
  onClose,
  onRetryDetail,
  onHistory,
}: {
  items: ResourceJob[];
  canManage: boolean;
  blocked: boolean;
  onAction: (item: ResourceJob, action: 'job.retry' | 'job.cancel') => void;
  onProbe: (id: string) => void;
  footer: ReactNode;
  requestedJob: string;
  detail?: ResourceJob;
  detailLoading: boolean;
  detailLoaded: boolean;
  detailError: string;
  onOpen: (id: string) => void;
  onClose: () => void;
  onRetryDetail: () => void;
  onHistory: (key: string) => void;
}) {
  const channel =
    detail?.channelId ||
    detail?.sourceSummary?.items.find(
      (source) => source.kind === 'channel' && /^UC[A-Za-z0-9_-]{22}$/.test(source.id),
    )?.id;
  const singleChannelSource =
    detail?.kind === 'sync' &&
    detail.sourceSummary?.total === 1 &&
    detail.sourceSummary.items.length === 1 &&
    detail.sourceSummary.items[0].kind === 'channel' &&
    detail.sourceSummary.title ===
      (detail.sourceSummary.items[0].title || detail.sourceSummary.items[0].id)
      ? detail.sourceSummary.items[0]
      : undefined;
  const detailedCounts = Boolean(
    detail?.progress && ['sync', 'discovery', 'import'].includes(detail.kind),
  );
  return (
    <>
      {items.length ? (
        <DataTable
          density="compact"
          stickyActions
          label="资源采集任务"
          rows={items}
          columns={[
            {
              key: 'kind',
              title: '任务 / 来源',
              width: 280,
              render: (job) => (
                <div className="resource-job-source">
                  <JobIdentity job={job} link compact />
                  {job.group && job.group.historyCount > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={
                        '查看' +
                        (job.sourceSummary?.title || '该来源') +
                        '的全部任务记录（共' +
                        job.group.historyCount +
                        '条，含当前任务）'
                      }
                      title={'该来源共 ' + job.group.historyCount + ' 条任务记录，包含当前任务'}
                      onClick={() => onHistory(job.group!.key)}
                    >
                      <History size={14} aria-hidden="true" />
                      任务记录 <span>{job.group.historyCount}</span>
                    </Button>
                  )}
                </div>
              ),
            },
            {
              key: 'state',
              title: '执行状态',
              width: 120,
              render: (job) => (
                <ResourceState
                  value={
                    job.flow?.state === 'syncing' || job.flow?.state === 'verifying'
                      ? 'running'
                      : job.flow?.state === 'waiting'
                        ? 'waiting_quota'
                        : job.flow?.state === 'failed'
                          ? 'failed'
                          : job.flow?.state === 'cancelled'
                            ? 'cancelled'
                            : job.state
                  }
                />
              ),
            },
            {
              key: 'counts',
              title: '处理结果',
              width: 168,
              render: (job) => (
                <div>
                  <JobResult job={job} compact />
                  {job.group?.recentResult && job.group.recentResult.jobId !== job.id && (
                    <small className="resource-muted">
                      最近结果：扫描 {job.group.recentResult.scanned} · 收录{' '}
                      {job.group.recentResult.matched} · 排除 {job.group.recentResult.excluded}{' '}
                      <Link
                        href={'/admin/resource-library/jobs?ui.job=' + job.group.recentResult.jobId}
                      >
                        查看原记录
                      </Link>
                    </small>
                  )}
                </div>
              ),
            },
            {
              key: 'note',
              title: '执行说明',
              width: 186,
              render: (job) =>
                job.failureStates?.length ? (
                  <ResourceFailureInfo failure={job.failureStates[0]} compact />
                ) : (
                  <span>
                    {job.errorCode
                      ? (resourceErrors[job.errorCode] ?? '操作未完成，请核对后重试。')
                      : job.state === 'succeeded'
                        ? job.kind === 'test'
                          ? '连接与凭据验证完成'
                          : job.kind === 'search'
                            ? '搜索完成，可选择导入'
                            : job.flow?.state === 'syncing'
                              ? '视频同步中'
                              : job.progress?.relatedJobs.length
                                ? '频道流程请查看后续同步任务'
                                : '处理完成，可继续核对资源'
                        : job.state === 'running'
                          ? '正在采集来源资料'
                          : job.state === 'cancelled'
                            ? '任务已取消'
                            : '等待调度执行'}
                    {job.nextAttemptAt && (
                      <small className="resource-muted">下次尝试 {time(job.nextAttemptAt)}</small>
                    )}
                  </span>
                ),
            },
            {
              key: 'time',
              title: '最近更新',
              width: 124,
              render: (job) => (
                <time className="resource-job-time" dateTime={job.updatedAt}>
                  {time(job.updatedAt)
                    .split(' ')
                    .map((part, index) => (
                      <span key={index}>{part}</span>
                    ))}
                </time>
              ),
            },
          ]}
          actionWidth={76}
          actions={(job) => (
            <ActionMenu
              label={'管理' + resourceKinds[job.kind] + '任务 ' + job.id.slice(-8)}
              actions={[
                { label: '查看任务详情', icon: <Info size={16} />, onSelect: () => onOpen(job.id) },
                ...(job.failureStates?.some((f) => f.canProbe)
                  ? [
                      {
                        label: '检测一次',
                        icon: <RotateCcw size={16} />,
                        disabled: !canManage || blocked,
                        onSelect: () => onProbe(job.failureStates!.find((f) => f.canProbe)!.id),
                      },
                    ]
                  : []),
                ...(!job.failureStates?.length &&
                (job.kind !== 'refresh' || job.statisticsRefresh?.canRetry) &&
                job.errorCode !== 'RESOURCE_CHANNEL_PAUSED' &&
                ['failed', 'waiting_quota', 'cancelled'].includes(job.state)
                  ? [
                      {
                        label: '重试任务',
                        icon: <RotateCcw size={16} />,
                        disabled: !canManage || blocked,
                        onSelect: () => onAction(job, 'job.retry'),
                      },
                    ]
                  : []),
                ...(['queued', 'running', 'waiting_quota'].includes(job.state)
                  ? [
                      {
                        label: '取消任务',
                        icon: <X size={16} />,
                        disabled: !canManage || blocked,
                        onSelect: () => onAction(job, 'job.cancel'),
                      },
                    ]
                  : []),
              ]}
            />
          )}
        />
      ) : (
        <EmptyState
          icon={<Clock3 size={22} aria-hidden="true" />}
          title="暂无采集任务"
          description="搜索、导入和自动同步记录会显示在这里。"
        />
      )}
      {footer}
      {requestedJob && (
        <Drawer
          title="采集任务详情"
          footer={<Button onClick={onClose}>关闭详情</Button>}
          onClose={onClose}
          description="核对来源、实际处理结果与下一步操作。"
        >
          <AsyncContent
            loading={detailLoading}
            error={detailError}
            hasData={detailLoaded}
            onRetry={onRetryDetail}
          >
            {detail ? (
              <div className="resource-job-detail">
                <div className="resource-job-overview">
                  <JobIdentity job={detail} compact />
                  <div className="resource-job-overview-actions">
                    <ResourceState value={detail.state} compact />
                    {singleChannelSource && (
                      <Button asChild variant="ghost" size="sm">
                        <Link
                          href={singleChannelSource.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={
                            '打开来源：' + (singleChannelSource.title || singleChannelSource.id)
                          }
                        >
                          来源 <ArrowUpRight size={14} aria-hidden="true" />
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
                {detail.failureStates?.map((failure) => (
                  <ResourceFailureInfo
                    key={failure.id}
                    failure={failure}
                    canManage={canManage}
                    blocked={blocked}
                    onProbe={onProbe}
                  />
                ))}
                {detail.errorCode && (
                  <Notice tone={detail.state === 'failed' ? 'error' : 'warning'}>
                    <div className="resource-job-explanation">
                      <strong>{detail.failureStates?.length ? '历史任务结果' : '执行说明'}</strong>
                      <p>{resourceErrors[detail.errorCode] ?? '请核对任务状态后重试。'}</p>
                      <code>{detail.errorCode}</code>
                      {detail.waitingBucket && (
                        <p>
                          {detail.theater === 'en'
                            ? '英文剧场'
                            : detail.theater === 'zh'
                              ? '中文剧场'
                              : '全局'}{' '}
                          · {detail.waitingBucket === 'search' ? '搜索额度' : '数据额度'}
                        </p>
                      )}
                    </div>
                  </Notice>
                )}
                <section
                  className="resource-job-section"
                  aria-labelledby="resource-job-results-title"
                >
                  <h3 id="resource-job-results-title">处理结果</h3>
                  {detail.progress?.discovery && (
                    <>
                      <Notice
                        tone={
                          ['capacity_wait', 'scan_limit'].includes(detail.progress.discovery.phase)
                            ? 'warning'
                            : 'info'
                        }
                      >
                        {discoveryPhases[detail.progress.discovery.phase]}
                        。候选频道通过规则核对且有收录容量后才会入库；收录后的新视频由独立同步任务采集。配额不足时保留断点跨天继续，不代表已找全
                        YouTube 频道。
                      </Notice>
                      <dl className="resource-job-metrics">
                        <MetricCard
                          appearance="plain"
                          density="compact"
                          label="已完成关键词"
                          value={`${detail.progress.discovery.completedKeywords} / ${detail.progress.discovery.totalKeywords}`}
                        />
                        <MetricCard
                          appearance="plain"
                          density="compact"
                          label="已检索页数"
                          value={detail.progress.discovery.pages}
                        />
                        <MetricCard
                          appearance="plain"
                          density="compact"
                          label="待处理候选频道"
                          value={detail.progress.discovery.pendingChannels}
                        />
                        <MetricCard
                          appearance="plain"
                          density="compact"
                          label="待核验频道"
                          value={detail.progress.discovery.pendingVerification}
                        />
                      </dl>
                    </>
                  )}
                  {detail.progress && ['sync', 'discovery', 'import'].includes(detail.kind) && (
                    <dl className="resource-job-metrics">
                      <MetricCard
                        appearance="plain"
                        density="compact"
                        label="新增频道"
                        value={detail.progress.addedChannels}
                      />
                      <MetricCard
                        appearance="plain"
                        density="compact"
                        label="新增资源"
                        value={detail.progress.addedVideos}
                      />
                      <MetricCard
                        appearance="plain"
                        density="compact"
                        label="重复跳过"
                        value={detail.progress.duplicates}
                      />
                      <MetricCard
                        appearance="plain"
                        density="compact"
                        label="规则排除"
                        value={detail.excluded}
                      />
                    </dl>
                  )}
                  <div className="resource-job-result-note">
                    <JobResult job={detail} metricsShown={detailedCounts} />
                  </div>
                </section>
                {Boolean(detail.progress?.relatedJobs.length) && (
                  <div className="resource-actions">
                    后续同步：
                    {detail.progress!.relatedJobs.map((id, index) => (
                      <Button key={id} asChild variant="ghost">
                        <Link href={'/admin/resource-library/jobs?ui.job=' + id}>
                          查看同步任务 {index + 1}
                        </Link>
                      </Button>
                    ))}
                  </div>
                )}
                {!singleChannelSource && detail.sourceSummary && detail.sourceSummary.total > 0 && (
                  <Card
                    title={'任务来源 · ' + detail.sourceSummary.total + ' 项'}
                    titleAs="h3"
                    density="compact"
                  >
                    <ul className="resource-job-sources">
                      {detail.sourceSummary.items.map((source, index) => (
                        <li key={source.id + index}>
                          <ResourceThumbnail
                            src={source.thumbnail}
                            title={source.title || source.id}
                            channel={source.kind === 'channel'}
                          />
                          <span>
                            <strong>{source.title || source.id}</strong>
                            <small className="resource-muted">
                              {source.kind === 'channel' ? '频道' : '视频'}
                              {!source.title ? ' · 资料待获取' : ''}
                            </small>
                            {source.kind === 'video' && (
                              <small className="resource-muted">
                                YouTube 发布时间{' '}
                                <ResourcePublishedTime value={source.publishedAt} />
                              </small>
                            )}
                          </span>
                          <Button asChild variant="ghost" size="sm">
                            <Link
                              href={source.url}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={'打开来源：' + (source.title || source.id)}
                            >
                              来源
                              <ArrowUpRight size={14} aria-hidden="true" />
                            </Link>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
                {detail.state === 'succeeded' && (
                  <div className="resource-job-next">
                    <span className="resource-muted">下一步</span>
                    <div className="resource-actions">
                      {channel && (
                        <Button asChild size="sm">
                          <Link href={'/admin/resource-library/channels?ui.channel=' + channel}>
                            查看频道资源
                          </Link>
                        </Button>
                      )}
                      {detail.flow?.syncJobId && detail.flow.syncJobId !== detail.id && (
                        <Button asChild size="sm">
                          <Link
                            href={'/admin/resource-library/jobs?ui.job=' + detail.flow.syncJobId}
                          >
                            查看视频同步任务
                          </Link>
                        </Button>
                      )}
                      {['import', 'sync', 'discovery'].includes(detail.kind) && (
                        <Button asChild variant="ghost" size="sm">
                          <Link href="/admin/resource-library/published">查看已发布资源</Link>
                        </Button>
                      )}
                      {detail.kind === 'search' && (
                        <Button asChild size="sm">
                          <Link href="/admin/resource-library/discovery">前往发现与导入</Link>
                        </Button>
                      )}
                    </div>
                  </div>
                )}
                <section
                  className="resource-job-section"
                  aria-labelledby="resource-job-information-title"
                >
                  <h3 id="resource-job-information-title">任务信息</h3>
                  <dl className="resource-detail-grid resource-job-detail-meta">
                    <div>
                      <dt>创建时间</dt>
                      <dd>{time(detail.createdAt)}</dd>
                    </div>
                    <div>
                      <dt>最近更新</dt>
                      <dd>{time(detail.updatedAt)}</dd>
                    </div>
                    <div>
                      <dt>下次尝试</dt>
                      <dd>{detail.nextAttemptAt ? time(detail.nextAttemptAt) : '无待执行时间'}</dd>
                    </div>
                    <div className="resource-job-identifier">
                      <dt>任务编号</dt>
                      <dd>
                        <code>{detail.id}</code>
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>
            ) : (
              !detailLoading &&
              !detailError && (
                <EmptyState
                  icon={<Clock3 size={22} aria-hidden="true" />}
                  title="任务不存在或已清理"
                  description="返回任务列表查看现有记录。"
                />
              )
            )}
          </AsyncContent>
        </Drawer>
      )}
    </>
  );
}
