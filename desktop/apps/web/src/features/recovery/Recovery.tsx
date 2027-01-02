import { useRef, useState } from 'react';
import { CircleAlert, ClipboardList, History, RefreshCw, Settings2 } from 'lucide-react';
import {
  Button,
  EmptyState,
  LoadingState,
  Notice,
  PageHeader,
  Pagination,
  SearchInput,
  StatusLabel,
  Surface,
  Toggle,
} from '../../components/ui';
import { endpoints, type Creator, type Job } from '../../api/collection';
import { href } from '../device/routes';
import { DiscoverySchedule } from './DiscoveryPlan';
import { Creators } from './Creators';
import type { Workspace } from './useStation';
import './recovery.css';

const headings = {
  discover: '发现博主',
  creators: '全部博主',
  tasks: '采集任务',
  issues: '异常任务',
  history: '采集记录',
  settings: '采集设置',
};
export type CollectionPageId = keyof typeof headings;
const components = {
  desktop: '客户端',
  daemon: '后台',
  sqlite: '本地库',
  network: '网络',
  server: '服务端',
  supplier: '供应商',
  disk: '磁盘',
} as const;
const healthLabels = {
  HEALTHY: '正常',
  DEGRADED: '受限',
  UNAVAILABLE: '不可用',
  UNKNOWN: '未知',
} as const;
const phase = {
  PENDING: ['处理中', 'neutral'],
  CONFIRMED: ['已确认', 'success'],
  FAILED: ['失败', 'error'],
  REVIEW: ['待核对', 'warning'],
} as const;
function fault(code: string | null) {
  switch (code) {
    case '402':
    case 'BALANCE':
      return '余额不足，等待恢复';
    case '403':
    case 'POLICY':
      return '服务受限，需核对权限';
    case '429':
    case 'RATE_LIMITED':
      return '已限流，等待恢复';
    case 'READ_TIMEOUT':
      return '读取超时，等待核对原单';
    case 'ALL_IDENTITIES_INVALID':
      return '本页作品身份全部异常，请核对接口格式';
    case 'CATALOG_NO_PROGRESS':
      return '目录未推进，已暂停';
    case 'IDENTITY_CONFLICT':
      return '身份冲突，已暂停';
    default:
      return code ? '请核对原单状态。' : '';
  }
}
function cost(micros: string | null) {
  if (micros === null) return '未知';
  const value = BigInt(micros);
  const part = String(value % 1000000n)
    .padStart(6, '0')
    .replace(/0+$/, '')
    .padEnd(2, '0');
  return '$' + value / 1000000n + '.' + part;
}
const when = (n: number) => new Date(n).toLocaleString('zh-CN', { hour12: false });
function JobRow({ job, deferred }: { job: Job; deferred: boolean }) {
  const [text, tone] = phase[job.state];
  return (
    <li className="collection-job">
      <div>
        <div className="collection-job-name">
          <strong>{endpoints[job.endpoint]}</strong>
          <span translate="no">{job.uid ? 'UID ' + job.uid : '尚无博主 UID'}</span>
        </div>
        <p>
          请求号 <bdi translate="no">{job.id}</bdi>
        </p>
      </div>
      <div className="collection-job-state">
        <StatusLabel tone={tone} waiting={job.state === 'PENDING'}>
          {deferred ? '待重新核验' : text}
        </StatusLabel>
        {deferred && <p>限制解除后，请在“我的博主”重试原任务。</p>}
        {job.fault && <p className="collection-fault">{fault(job.fault)}</p>}
      </div>
      <div>
        <span>
          预计费用 <bdi translate="no">{cost(job.estimatedUsdMicros)}</bdi>
        </span>
        <p>
          <time dateTime={new Date(job.createdAt).toISOString()} translate="no">
            {when(job.createdAt)}
          </time>
        </p>
      </div>
    </li>
  );
}
function Tasks({
  jobs,
  creators,
  page,
}: {
  jobs: Job[];
  creators: Creator[];
  page: 'tasks' | 'issues' | 'history';
}) {
  const search = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState('');
  const [selected, setPage] = useState(1);
  const term = filter.trim().toLowerCase();
  const rows = jobs
    .filter(
      (job) =>
        page === 'history' ||
        (page === 'tasks' ? job.state === 'PENDING' : ['FAILED', 'REVIEW'].includes(job.state)),
    )
    .filter((job) => job.id.toLowerCase().includes(term) || job.uid?.includes(term))
    .sort((a, b) => b.createdAt - a.createdAt);
  const ListIcon = page === 'history' ? History : page === 'issues' ? CircleAlert : ClipboardList;
  const size = 10;
  const current = Math.min(selected, Math.max(1, Math.ceil(rows.length / size)));
  return (
    <Surface flush className="collection-list">
      <div className="collection-head">
        <h2>
          <ListIcon size={18} aria-hidden="true" />
          {page === 'tasks' ? '进行中' : page === 'issues' ? '需关注' : '本站请求'}
          <span aria-live="polite" aria-atomic="true">
            {rows.length}
          </span>
        </h2>
        {(jobs.length > 0 || filter) && (
          <SearchInput
            ref={search}
            aria-label="筛选任务"
            placeholder="按 UID 或请求号筛选"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(1);
            }}
          />
        )}
      </div>
      {rows.length ? (
        <>
          <div className="collection-columns collection-job-columns" aria-hidden="true">
            <span>采集环节 / 请求号</span>
            <span>回执状态</span>
            <span>预计费用 / 时间</span>
          </div>
          <ul>
            {rows.slice((current - 1) * size, current * size).map((job) => (
              <JobRow
                key={job.id}
                job={job}
                deferred={
                  job.state === 'PENDING' &&
                  creators.some((c) => c.uid === job.uid && c.deferredRequestId === job.id)
                }
              />
            ))}
          </ul>
        </>
      ) : (
        <EmptyState
          icon={<ListIcon size={26} />}
          title={
            filter
              ? '暂无匹配记录'
              : page === 'tasks'
                ? '当前没有进行中的任务'
                : page === 'issues'
                  ? '暂无异常任务'
                  : '暂无采集记录'
          }
          description={
            filter
              ? '请调整筛选条件。'
              : page === 'issues'
                ? '待核对和失败的请求将在这里显示。'
                : '从“我的博主”发起采集，可在采集记录中查看回执。'
          }
          actions={
            filter ? (
              <Button
                density="compact"
                onClick={() => {
                  setFilter('');
                  search.current?.focus();
                  setPage(1);
                }}
              >
                清空搜索
              </Button>
            ) : (
              <a href={href(page === 'tasks' ? 'history' : 'mine')}>
                {page === 'tasks' ? '查看采集记录' : '查看我的博主'}
              </a>
            )
          }
        />
      )}
      {rows.length > size && (
        <Pagination
          label="采集记录"
          page={current}
          pageSize={size}
          total={rows.length}
          onChange={setPage}
        />
      )}
    </Surface>
  );
}
export function CollectionPage({
  workspace,
  page,
}: {
  workspace: Workspace;
  page: CollectionPageId;
}) {
  const { state, send, busy, locked, online, refresh } = workspace;
  const health = state?.local?.health;
  return (
    <>
      <PageHeader
        title={headings[page]}
        compact
        description={null}
        actions={
          <Button density="compact" disabled={!online || busy} onClick={refresh}>
            <RefreshCw size={15} />
            刷新
          </Button>
        }
      />
      {state?.truncated && page !== 'creators' && (
        <Notice tone="neutral">
          矩阵仅返回最近的部分记录。可在本机作品目录中翻阅已确认的历史。
        </Notice>
      )}
      {(health || state?.local?.policySnapshot) && (
        <section className="collection-health" aria-label="运行状态与采集策略">
          {health && (
            <dl aria-label="工作站健康状态">
              {(Object.keys(components) as Array<keyof typeof components>).map((key) => {
                const check = health.components[key];
                return (
                  <div key={key} data-health={check.state}>
                    <dt>{components[key]}</dt>
                    <dd>{healthLabels[check.state]}</dd>
                  </div>
                );
              })}
            </dl>
          )}
          {state?.local?.policySnapshot && (
            <span>
              采集策略版本 <bdi translate="no">{state.local.policySnapshot.revision}</bdi> · 环境{' '}
              {state.local.policySnapshot.environment === 'DEVELOPMENT' ? '开发' : '正式'}
            </span>
          )}
        </section>
      )}
      {!state &&
        !workspace.error &&
        (online ? (
          <LoadingState centered label="正在读取采集状态…" />
        ) : (
          <p className="collection-unavailable" role="status">
            恢复连接并核对本机权限后，即可查看采集数据。
          </p>
        ))}
      {page === 'tasks' && state?.local && (
        <DiscoverySchedule
          workspace={workspace}
          initial={state.local.plan}
          key={JSON.stringify(state.local.plan)}
        />
      )}
      {page === 'discover' || page === 'creators' ? (
        <Creators workspace={workspace} page={page} />
      ) : (
        state &&
        (page === 'settings' ? (
          <Surface className="collection-settings">
            <h2>
              <Settings2 size={18} />
              新增归属
            </h2>
            <Toggle
              label="首次添加后自动采集"
              hint="仅对本机新领取的博主生效。重复添加、查看和筛选不会触发采集。"
              checked={state.settings.autoCollect}
              disabled={locked || state.provider === 'disabled'}
              onChange={(e) => send({ action: 'settings', autoCollect: e.target.checked })}
            />
          </Surface>
        ) : (
          <Tasks jobs={state.jobs} creators={state.creators} page={page} />
        ))
      )}
    </>
  );
}
