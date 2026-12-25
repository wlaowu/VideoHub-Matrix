import { useId, useState } from 'react';
import { Activity, ChartNoAxesCombined, ReceiptText, RefreshCw } from 'lucide-react';
import type { PublisherCreditTimeline } from '../domain/publisher-credit-trend';
import { useBillingCenter } from './PublisherBillingPrices';
import { Button, Pagination } from './ui';

function DailyChart({ data, quantity }: { data: PublisherCreditTimeline; quantity: boolean }) {
  const gradient = useId().replaceAll(':', '');
  const [selected, setSelected] = useState(data.points.length - 1);
  const [page, setPage] = useState(1);
  const dailyRows = [...data.points].reverse().slice((page - 1) * 10, page * 10);
  const field = quantity ? 'settled' : 'spent';
  const point = data.points[selected];
  const highest = Math.max(1, ...data.points.map((p) => p[field]));
  const ceiling = Math.ceil(highest / 4) * 4;
  const coordinates = data.points.map((p, i) => [
    (i * 1000) / (data.points.length - 1),
    204 - (p[field] / ceiling) * 192,
  ]);
  const path = coordinates.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
  const position = coordinates[selected];
  const ticks = [
    ...new Set([
      0,
      Math.round((data.points.length - 1) / 3),
      Math.round(((data.points.length - 1) * 2) / 3),
      data.points.length - 1,
    ]),
  ];
  return (
    <>
      <div className="billing-trend-selected" aria-live="polite" aria-atomic="true">
        <strong translate="no">{point.date}</strong>
        <span>
          消费 <b translate="no">{point.spent.toLocaleString()}</b> 积分
        </span>
        <span>
          结算 <b translate="no">{point.settled}</b> 笔
        </span>
        <span>
          故障退回 <b translate="no">{point.refunded.toLocaleString()}</b> 积分
        </span>
        <span>
          充值到账 <b translate="no">{point.recharged.toLocaleString()}</b> 积分
        </span>
      </div>
      <div className="billing-trend-canvas">
        <div className="billing-trend-y" aria-hidden="true">
          {[ceiling, ceiling / 2, 0].map((value) => (
            <span key={value}>{value.toLocaleString()}</span>
          ))}
        </div>
        <div
          className="billing-trend-plot"
          role="group"
          tabIndex={0}
          aria-label={`每日${quantity ? '结算笔数' : '消费积分'}趋势，左右方向键切换日期`}
          onKeyDown={(event) => {
            const next =
              event.key === 'ArrowLeft'
                ? selected - 1
                : event.key === 'ArrowRight'
                  ? selected + 1
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? data.points.length - 1
                      : null;
            if (next !== null) {
              event.preventDefault();
              setSelected(Math.max(0, Math.min(data.points.length - 1, next)));
            }
          }}
          onPointerMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            setSelected(
              Math.max(
                0,
                Math.min(
                  data.points.length - 1,
                  Math.round(
                    ((event.clientX - bounds.left) / bounds.width) * (data.points.length - 1),
                  ),
                ),
              ),
            );
          }}
        >
          <svg viewBox="0 0 1000 220" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.2" />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.015" />
              </linearGradient>
            </defs>
            {[12, 108, 204].map((y) => (
              <line key={y} x1="0" x2="1000" y1={y} y2={y} className="billing-chart-grid" />
            ))}
            <path d={`${path} L1000,204 L0,204 Z`} fill={`url(#${gradient})`} />
            <path d={path} className="billing-chart-line" vectorEffect="non-scaling-stroke" />
            <line
              x1={position[0]}
              x2={position[0]}
              y1="12"
              y2="204"
              className="billing-chart-cursor"
            />
          </svg>
          <span
            className="billing-chart-dot"
            style={{ left: `${position[0] / 10}%`, top: `${(position[1] / 220) * 100}%` }}
          />
        </div>
        <div className="billing-trend-x" aria-hidden="true">
          {ticks.map((i) => (
            <span key={i}>{data.points[i].date.slice(5).replace('-', '/')}</span>
          ))}
        </div>
      </div>
      <details className="billing-trend-table">
        <summary>查看每日数据</summary>
        <div>
          <table>
            <caption>北京时间，充值含套餐赠送，预占与释放不计入消费。</caption>
            <thead>
              <tr>
                <th scope="col">日期</th>
                <th scope="col">消费积分</th>
                <th scope="col">结算笔数</th>
                <th scope="col">故障退回</th>
                <th scope="col">充值到账</th>
              </tr>
            </thead>
            <tbody>
              {dailyRows.map((p) => (
                <tr key={p.date}>
                  <th scope="row" translate="no">
                    {p.date}
                  </th>
                  <td translate="no">{p.spent.toLocaleString()}</td>
                  <td translate="no">{p.settled}</td>
                  <td translate="no">{p.refunded.toLocaleString()}</td>
                  <td translate="no">{p.recharged.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination
          label="每日数据"
          page={page}
          pageSize={10}
          total={data.points.length}
          onChange={setPage}
        />
      </details>
    </>
  );
}
export function PublisherCreditTrend() {
  const billing = useBillingCenter();
  const { trend, trendState, trendDays } = billing;
  const quantity = billing.trendQuantity,
    setQuantity = billing.setTrendQuantity;
  return (
    <section className="billing-surface billing-trend" aria-label="积分使用趋势">
      <header className="billing-section-heading">
        <div>
          <h2>
            <ChartNoAxesCombined size={18} aria-hidden="true" />
            积分使用趋势
          </h2>
          <p className="hint">按日查看真实结算与充值 · 北京时间</p>
        </div>
        <div className="billing-trend-switch" role="group" aria-label="积分趋势时间范围">
          {([7, 30, 90] as const).map((days) => (
            <Button
              key={days}
              variant="ghost"
              aria-pressed={trendDays === days}
              onClick={() => void billing.readTrend(days)}
            >
              最近 {days} 天
            </Button>
          ))}
        </div>
      </header>
      <div className="billing-trend-toolbar">
        <div className="billing-trend-total">
          <span>近 {trendDays} 天消费</span>
          <strong aria-label="所选范围消费积分" translate="no">
            {trend ? trend.spent.toLocaleString() : '—'}
            <small>积分</small>
          </strong>
          <p className="hint">
            {trend
              ? `结算 ${trend.settled} 笔 · 活跃 ${trend.activeDays} 天`
              : '完整读取所选范围后展示统计'}
          </p>
        </div>
        <div className="billing-trend-switch" role="group" aria-label="趋势统计指标">
          <Button variant="ghost" aria-pressed={!quantity} onClick={() => setQuantity(false)}>
            <Activity size={15} aria-hidden="true" />
            消费积分
          </Button>
          <Button variant="ghost" aria-pressed={quantity} onClick={() => setQuantity(true)}>
            <ReceiptText size={15} aria-hidden="true" />
            结算笔数
          </Button>
        </div>
      </div>
      {trendState.busy ? (
        <div className="billing-trend-state" role="status">
          正在汇总所选时间范围的积分流水…
        </div>
      ) : trendState.error ? (
        <div className="billing-trend-state">
          <p className="error" role="alert">
            {trendState.error}
          </p>
          <Button onClick={() => void billing.readTrend()}>
            <RefreshCw size={15} aria-hidden="true" />
            重试趋势查询
          </Button>
        </div>
      ) : trend ? (
        <DailyChart key={trend.period.from} data={trend} quantity={quantity} />
      ) : (
        <p className="billing-trend-state">同步后查看当前账号的积分趋势。</p>
      )}
      {trendState.loadedAt && !trendState.busy && !trendState.error && (
        <p className="hint billing-trend-caption">
          上次读取 {new Date(trendState.loadedAt).toLocaleTimeString('zh-CN')}
          {trend?.spent === 0 ? ' · 所选范围暂无实际结算扣费' : ' · 消费与故障退积分分别统计'}
          {trendState.stale ? ' · 有待刷新内容' : ''}
        </p>
      )}
    </section>
  );
}
