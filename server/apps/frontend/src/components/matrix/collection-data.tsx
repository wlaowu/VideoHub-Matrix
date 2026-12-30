'use client';

import { useState } from 'react';
import useSWR from 'swr';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Coins,
  RefreshCw,
  Search,
  UsersRound,
} from 'lucide-react';
import { Button, Input, Select } from '@gitroom/frontend/components/matrix/ui';
import { Paged, shortId } from './station-data';
import './collection.css';

const sourceNames: Record<string, string> = {
  SEARCH: '关键词',
  IMPORT: '指定导入',
  HOT: '热榜',
  SIMILAR: '相似推荐',
};
const endpoints: Record<string, string> = {
  'mock.creator.profile': '身份查询',
  'mock.discovery.page': '发现博主',
  'mock.catalog.page': '作品目录',
  'mock.creator.page': '博主作品',
};
const states = { PENDING: '处理中', FAILED: '失败', CONFIRMED: '已确认', REVIEW: '待核实' };
const warnings = {
  NORMAL: '余额正常',
  EMPTY: '余额耗尽',
  LOW: '余额偏低',
  CRITICAL: '余额严重不足',
  UNKNOWN: '余额未知',
};
const providers = { mock: '模拟数据源', tikhub: 'TikHub', disabled: '数据源未启用' };
const causes: Record<string, string> = {
  NOT_SENT: '未发许可已失效',
  '401': '凭据不可用',
  '402': '余额不足',
  '403': '访问权限受限',
  '404': '未找到结果',
  '429': '请求过于频繁',
  '500': '服务异常',
  DISCONNECTED: '连接中断',
  READ_TIMEOUT: '等待回执超时',
  INVALID_PAGE: '页面数据不完整',
  UNEXPECTED_RESPONSE: '响应异常',
  IDENTITY_CONFLICT: '身份冲突',
  CATALOG_NO_PROGRESS: '目录未推进',
};
type Work = {
  workId: string;
  title: string;
  episode: number | null;
  publishedAt: string;
  durationMs: number;
  mixId: string | null;
};
type Creator = {
  uid: string;
  owner: string | null;
  sources: string[];
  lastSeen: number;
  completed: number;
  catalog?: {
    displayName: string;
    secUserId: string;
    blocked: boolean;
    screening: 'PENDING' | 'PASSED';
    status: 'UNREAD' | 'INCOMPLETE' | 'COMPLETE';
    pages: number;
    items: Work[];
    total?: number;
  };
};
type Job = {
  id: string;
  endpoint: string;
  station: string | null;
  uid: string | null;
  orderId: string;
  executionId: string;
  createdAt: number;
  state: keyof typeof states;
  sent: boolean;
  fault: string | null;
  estimatedUsdMicros: string | null;
  actualUsdMicros: string | null;
};
type Account = {
  paused: boolean;
  balanceUsdMicros: string | null;
  warning: keyof typeof warnings;
  checkedAt: number | null;
  lastSuccess: number | null;
  accountRate: number;
  endpointRate: number;
};
type Snapshot = {
  version: 1;
  configuration: 'UNCONFIGURED' | 'MISMATCH' | 'READY' | 'DISABLED';
  provider: keyof typeof providers;
  account: Account | null;
  policyVersion?: string;
  batchId?: string;
  keyVersion?: string;
  creators: Creator[];
  jobs: Job[];
  alerts: { scope: string; reason: string; until: string | null }[];
  truncated: boolean;
  stats: {
    dispatched: number;
    estimatedUsdMicros: string | null;
    actualUsdMicros: string | null;
  } | null;
};
export const collectionPath = '/matrix/collection';
type Read = (url: string, init: RequestInit) => Promise<Response>;
const date = (value: number | string | null) =>
  value === null ? '暂无记录' : new Date(value).toLocaleString('zh-CN', { hour12: false });
function money(raw: string | null) {
  if (raw == null || !/^\d+$/.test(raw)) return '—';
  const units = raw.padStart(7, '0');
  const fraction = units.slice(-6).replace(/0+$/, '');
  return '$' + units.slice(0, -6) + (fraction ? '.' + fraction : '');
}

export function CollectionRead({ read, discovery = false }: { read: Read; discovery?: boolean }) {
  const { data, error, mutate, isValidating } = useSWR<Snapshot>(
    collectionPath,
    async (path: string) => {
      const response = await read(path, { method: 'GET', cache: 'no-store' });
      if (!response.ok) throw Error('不可读取采集状态');
      const snapshot = await response.json();
      if (
        snapshot.version !== 1 ||
        !Array.isArray(snapshot.creators) ||
        !Array.isArray(snapshot.jobs)
      )
        throw Error('采集状态不可用');
      return snapshot;
    },
    {
      dedupingInterval: 0,
      revalidateOnMount: true,
      refreshInterval: 30000,
      refreshWhenHidden: false,
      shouldRetryOnError: false,
    },
  );
  const refresh = (
    <Button secondary disabled={isValidating} onClick={() => void mutate()}>
      <RefreshCw size={15} aria-hidden />
      刷新采集
    </Button>
  );
  if (error)
    return (
      <div className="vh-box vh-empty" role="alert">
        <AlertTriangle size={24} />
        采集状态无法核实，已隐藏记录。{refresh}
      </div>
    );
  if (!data) return <p role="status">正在读取采集记录…</p>;
  const ready = data.configuration === 'READY';
  return (
    <section className="vh-flow vh-source">
      <header className="vh-heading">
        <div className="vh-row">
          {discovery ? <h2>发现与作品目录</h2> : <h1>采集原单</h1>}
          <span className="vh-status" data-state={ready ? 'online' : 'offline'}>
            {providers[data.provider]}
          </span>
        </div>
        <div className="vh-row">
          {discovery ? <a href="/collection">采集原单</a> : <a href="/creators">博主归属</a>}
          {refresh}
        </div>
      </header>
      {!ready ? (
        <div className="vh-box vh-empty">
          <ClipboardList size={24} />
          <h3>
            {data.configuration === 'MISMATCH'
              ? '数据源与当前环境不一致'
              : data.configuration === 'UNCONFIGURED'
              ? '尚未配置采集策略'
              : '采集数据源已关闭'}
          </h3>
          <p>请联系管理员核对服务端配置，现有工作站和分配仍可查看。</p>
        </div>
      ) : (
        <>
          {data.truncated && (
            <p className="vh-muted">仅展示最近 100 条记录，每位博主最多展示 20 部作品。</p>
          )}
          {discovery ? (
            <Discovery creators={data.creators} />
          ) : (
            <>
              <Summary data={data} />
              <Orders jobs={data.jobs} />
            </>
          )}
        </>
      )}
    </section>
  );
}

function Summary({ data }: { data: Snapshot }) {
  const { account, stats } = data;
  if (!account || !stats) return <p role="alert">账号状态未知</p>;
  const attention = account.warning !== 'NORMAL' || account.paused || data.alerts.length > 0;
  return (
    <>
      <section className="vh-metrics vh-box" aria-label="采集统计">
        {[
          { Icon: Activity, title: '本矩阵已放行', value: stats.dispatched, tone: 'blue' },
          {
            Icon: Coins,
            title: '已知预计消费',
            value: money(stats.estimatedUsdMicros),
            tone: 'green',
          },
          {
            Icon: CheckCircle2,
            title: '已知实扣',
            value: money(stats.actualUsdMicros),
            tone: 'violet',
          },
          {
            Icon: AlertTriangle,
            title: '共享账号余额',
            value: money(account.balanceUsdMicros),
            tone: attention ? 'amber' : 'green',
          },
        ].map(({ Icon, title, value, tone }) => (
          <div key={title} className="vh-fact">
            <span className="vh-symbol" data-tone={tone}>
              <Icon size={20} />
            </span>
            <div>
              <p>{title}</p>
              <strong>{value}</strong>
            </div>
          </div>
        ))}
      </section>
      <section className="vh-box vh-config">
        <div className="vh-row">
          <h2>采集配置</h2>
          <span className="vh-status" data-state={attention ? 'APPROVED' : 'online'}>
            {account.paused ? '账号已暂停' : warnings[account.warning]}
          </span>
          <span className="vh-muted">余额最近成功更新　{date(account.lastSuccess)}</span>
        </div>
        <div className="vh-facts">
          <span>策略 {data.policyVersion}</span>
          <span>批次 {data.batchId}</span>
          <span>凭据版本 {data.keyVersion}</span>
          <span>账号每秒 {account.accountRate} 次</span>
          <span>接口每秒 {account.endpointRate} 次</span>
        </div>
        {data.alerts.map((alert) => (
          <p key={alert.scope + alert.reason} role="status">
            {alert.scope === 'account' ? '共享账号' : endpoints[alert.scope] ?? '相关接口'} ·{' '}
            {causes[alert.reason] ?? '受限'} ·{' '}
            {alert.until ? '截止 ' + date(alert.until) : '等待恢复'}
          </p>
        ))}
        <p className="vh-muted">
          放行次数按发送前复核通过的执行统计。仅汇总已确认成功页在放行时的已知单价，金额单位为美元，未知显示「—」。
        </p>
      </section>
    </>
  );
}
function Discovery({ creators }: { creators: Creator[] }) {
  const [q, setQ] = useState('');
  const visible = creators.filter((c) =>
    [c.uid, c.catalog?.displayName, c.catalog?.secUserId, c.owner].some((value) =>
      value?.includes(q.trim()),
    ),
  );
  return (
    <section className="vh-box">
      <div className="vh-headrow">
        <h3>
          发现记录<span className="vh-count">{visible.length}</span>
        </h3>
        <Input
          disableForm
          removeError
          type="search"
          label=""
          icon={<Search size={15} />}
          aria-label="查询发现记录"
          name="find"
          placeholder="昵称、UID 或工作站"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {!visible.length && (
        <div className="vh-empty">
          <UsersRound size={24} />
          {q ? '没有匹配的发现记录' : '工作站确认发现结果后在这里显示。'}
        </div>
      )}
      <Paged key={q} items={visible} label="发现记录分页" disabled={false}>
        {(c) => {
          const catalog = c.catalog;
          return (
            <article className="vh-creator" key={c.uid} aria-label={'博主 ' + c.uid}>
              <div className="vh-creator-line">
                <div>
                  <h3>{catalog?.displayName ?? '抖音用户 ' + shortId(c.uid)}</h3>
                  <small>
                    {c.sources.map((source) => sourceNames[source] ?? '其他').join('、')} ·{' '}
                    {date(c.lastSeen)}
                  </small>
                </div>
                <div>
                  <b>{c.owner ?? '未分配'}</b>
                  <small>已完成 {c.completed} 条</small>
                </div>
                {catalog && (
                  <div>
                    <span>{catalog.screening === 'PASSED' ? '初筛已通过' : '等待初筛'}</span>
                    {catalog.blocked && (
                      <span className="vh-status" data-state="DISABLED">
                        已限制采集
                      </span>
                    )}
                    <small>
                      {catalog.status === 'COMPLETE'
                        ? '目录已读完'
                        : catalog.status === 'UNREAD'
                        ? '目录未读取'
                        : '目录未读完'}
                    </small>
                  </div>
                )}
              </div>
              <details>
                <summary>
                  {catalog
                    ? '已读 ' +
                      catalog.pages +
                      ' 页 · 去重作品 ' +
                      (catalog.total ?? catalog.items.length) +
                      ' 部'
                    : '查看标识'}
                </summary>
                <div className="vh-facts">
                  <span>UID {c.uid}</span>
                  {catalog && <span>主页标识 {catalog.secUserId}</span>}
                </div>
                {catalog?.items.map((item) => (
                  <div className="vh-work-item" key={item.workId}>
                    <b>{item.title}</b>
                    <span>
                      {item.episode === null ? '分集未知' : '第 ' + item.episode + ' 集'} ·{' '}
                      {Math.round(item.durationMs / 1000)} 秒
                    </span>
                    <span>{date(item.publishedAt)}</span>
                    <small>
                      作品 {item.workId}
                      {item.mixId ? ' · 合集 ' + item.mixId : ''}
                    </small>
                  </div>
                ))}
              </details>
            </article>
          );
        }}
      </Paged>
    </section>
  );
}
function Orders({ jobs }: { jobs: Job[] }) {
  const [filter, setFilter] = useState('');
  const visible = jobs.filter(
    (j) =>
      !filter ||
      (filter === 'fault' ? j.state === 'REVIEW' || j.state === 'FAILED' : j.state === filter),
  );
  return (
    <section className="vh-box">
      <div className="vh-headrow">
        <h2>
          执行记录<span className="vh-count">{visible.length}</span>
        </h2>
        <Select
          label=""
          name="filter"
          aria-label="原单状态"
          disableForm
          hideErrors
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">全部状态</option>
          <option value="fault">仅异常</option>
          {Object.entries(states).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </div>
      {!visible.length && (
        <div className="vh-empty">
          <ClipboardList size={25} />
          {filter ? '没有匹配的原单' : '暂无原单'}
        </div>
      )}
      <Paged items={visible} key={filter} label="原单分页" disabled={false}>
        {(j) => (
          <details className="vh-entry" key={j.executionId} aria-label={'执行 ' + j.executionId}>
            <summary>
              <span>{date(j.createdAt)}</span>
              <span>
                {endpoints[j.endpoint] ?? '采集查询'} · {j.station ?? '历史工作站'}
              </span>
              <span
                className="vh-status"
                data-state={j.state === 'CONFIRMED' ? 'online' : j.fault ? 'DISABLED' : 'APPROVED'}
              >
                {states[j.state]}
              </span>
              <span className="vh-more">
                {j.fault ? causes[j.fault] ?? '异常' : '查看原单'} <ChevronRight size={14} />
              </span>
            </summary>
            <div className="vh-detail">
              <div className="vh-facts">
                <strong>
                  预计{money(j.sent && j.state === 'CONFIRMED' ? j.estimatedUsdMicros : null)}
                </strong>
                <strong>实扣{money(j.sent ? j.actualUsdMicros : null)}</strong>
                <span>{j.sent ? '已放行' : '未放行'}</span>
                {j.uid && <span>博主 {j.uid}</span>}
              </div>
              <div className="vh-facts">
                <span>原单 {j.orderId}</span>
                <span>请求 {j.id}</span>
                <span>执行 {j.executionId}</span>
              </div>
            </div>
          </details>
        )}
      </Paged>
    </section>
  );
}
