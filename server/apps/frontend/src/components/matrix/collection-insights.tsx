'use client';

import Link from 'next/link';
import { StatusBadge } from '@gitroom/frontend/components/matrix/ui';
import { ArrowUpRight, ChevronRight, Clock3, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import {
  type Counts,
  type History,
  type Snapshot,
  type StationStats,
  causes,
  date,
  endpoints,
  providers,
  warnings,
} from './collection-data';
import { SourceStatus, useSourceInfo, useSourcePage } from './station-query';
import './collection-insights.css';

export function useInsights() {
  const source = useSourceInfo();
  // The per-station totals and status distribution cover the whole matrix.
  // We don't need the order table to render either, so request just one row.
  const history = useSourcePage<History>('history', {}, source.ready, 1);
  const numbers = history.data?.counts;
  const stations = new Map(
    history.data?.stations.map((station) => [station.workstationId, station]),
  );
  return { source, history, numbers, stations };
}

type Insights = ReturnType<typeof useInsights>;
const categories = [
  { name: '已确认', state: 'CONFIRMED', key: 'confirmed' },
  { name: '处理中', state: 'PENDING', key: 'pending' },
  { name: '待核实', state: 'REVIEW', key: 'review' },
  { name: '失败', state: 'FAILED', key: 'failed' },
] as const;

function Restrictions({ data }: { data: Snapshot }) {
  const { alerts, account } = data;
  if (!account) return null;
  const limited = account.paused || account.warning === 'EMPTY' || !!alerts.length;
  return (
    <div className="vh-restrictions">
      <div className="vh-source-row">
        <StatusBadge state={limited ? 'restricted' : 'normal'}>
          {account.paused
            ? '已暂停新采集'
            : account.warning === 'EMPTY'
            ? '账号余额耗尽'
            : alerts.length
            ? '存在接口或账号限制'
            : '未报告采集限制'}
        </StatusBadge>
        {account.warning !== 'NORMAL' && account.warning !== 'EMPTY' && (
          <Link href="/collection/usage">
            <TriangleAlert aria-hidden size={15} />
            {warnings[account.warning]}
            <ChevronRight size={14} aria-hidden />
          </Link>
        )}
        {limited && <span>仅影响相关新请求，已有回执仍可上报。</span>}
      </div>
      {alerts.length > 0 && (
        <ul>
          {alerts.map((a) => (
            <li key={a.scope + ':' + a.reason}>
              <Clock3 aria-hidden size={14} />
              <span>
                {a.scope === 'account' ? '共享账号' : endpoints[a.scope] ?? '相关接口'} ·{' '}
                {/^\d{3}$/.test(a.reason) ? a.reason + ' · ' : ''}
                {causes[a.reason] ?? '请求受限'} · {a.until ? '截止 ' + date(a.until) : '等待恢复'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Only mutually exclusive receipt states form the ring. A fault may also belong
// to a confirmed execution, so its link stays outside the distribution.
function ExecutionBreakdown({ counts }: { counts: Counts }) {
  const accounted = categories.reduce((sum, item) => sum + counts[item.key], 0);
  const canPlot = counts.total > 0 && accounted === counts.total;
  return (
    <div className="vh-breakdown">
      <Link href="/collection" className="vh-ring">
        <svg viewBox="0 0 112 112" aria-hidden="true" fill="none">
          <circle cx="56" cy="56" r="49" className="vh-ring-track" />
          {canPlot &&
            categories.map(({ key }, i) => {
              const start = categories.slice(0, i).reduce((sum, item) => sum + counts[item.key], 0);
              if (!counts[key]) return null;
              return (
                <circle
                  key={key}
                  cx="56"
                  cy="56"
                  r="49"
                  pathLength="100"
                  data-kind={key}
                  strokeDasharray={`${(100 * counts[key]) / counts.total} 100`}
                  strokeDashoffset={(-100 * start) / counts.total}
                />
              );
            })}
        </svg>
        <span>全部执行</span>
        <strong translate="no">{counts.total}</strong>
      </Link>
      <div className="vh-split-counts">
        {categories.map(({ name, state, key }) => (
          <Link key={state} href={'/collection?state=' + state} data-kind={key}>
            <StatusBadge state={state}>{name}</StatusBadge>
            {canPlot && (
              <svg className="vh-ratio" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden>
                <rect width="100" height="4" rx="2" fill="var(--matrix-line)" />
                <rect
                  width={(100 * counts[key]) / counts.total}
                  height="4"
                  rx="2"
                  fill="var(--segment)"
                />
              </svg>
            )}
            <strong translate="no">{counts[key]}</strong>
            <ChevronRight aria-hidden size={15} />
          </Link>
        ))}
        <Link href="/collection/issues" className="vh-fault-count">
          <span>异常原单</span>
          <strong translate="no">{counts.fault}</strong>
          <ChevronRight aria-hidden size={15} />
        </Link>
      </div>
    </div>
  );
}

export function InsightHeader({ info, overview = false }: { info: Insights; overview?: boolean }) {
  const { source, history, numbers } = info;
  const heading = overview ? '采集概况' : '共享采集状态';
  return (
    <section aria-label={heading} className="vh-box vh-insight">
      <header className="vh-headrow">
        <div className="vh-row">
          <h2>{heading}</h2>
          {source.data && (
            <StatusBadge state={source.data.provider}>
              {providers[source.data.provider]}
            </StatusBadge>
          )}
        </div>
        <div className="vh-source-row">
          <Link href="/collection/usage">
            消费统计
            <ArrowUpRight aria-hidden size={14} />
          </Link>
          <Link href="/collection/settings">
            <SlidersHorizontal aria-hidden size={14} />
            采集设置
          </Link>
        </div>
      </header>
      {source.notice ? (
        <SourceStatus error={source.error} retry={() => void source.mutate()}>
          {source.notice}
        </SourceStatus>
      ) : (
        <>
          {history.error || !numbers ? (
            <SourceStatus error={history.error} retry={() => void history.mutate()}>
              {history.error ? '采集进度暂不可用，请重新读取。' : '正在汇总执行记录…'}
            </SourceStatus>
          ) : (
            overview && (
              <div className="vh-insight-body">
                <ExecutionBreakdown counts={numbers} />
                <p className="vh-muted">
                  {numbers.total
                    ? '按本矩阵全部执行计数，异常原单可与其他状态重叠。'
                    : '暂无采集记录。工作站发起采集后，可在这里核对执行进度。'}
                  {source.data?.stats && ' 已放行 ' + source.data.stats.dispatched + ' 次。'}
                </p>
              </div>
            )
          )}
          {source.data && <Restrictions data={source.data} />}
        </>
      )}
    </section>
  );
}

export function StationProgress({ station }: { station: StationStats }) {
  const key = encodeURIComponent(station.workstationId);
  return (
    <div className="vh-station-progress">
      <div className="vh-source-row">
        <span>执行 {station.total}</span>
        {categories.map(({ name, key }) => (
          <span key={key}>
            {name} {station[key]}
          </span>
        ))}
      </div>
      <div className="vh-source-row">
        <Link href={'/collection?stationId=' + key}>
          本站原单
          <ArrowUpRight size={14} aria-hidden />
        </Link>
        <Link href={'/collection/issues?stationId=' + key}>
          本站异常 {station.fault}
          <ChevronRight size={14} aria-hidden />
        </Link>
      </div>
    </div>
  );
}
