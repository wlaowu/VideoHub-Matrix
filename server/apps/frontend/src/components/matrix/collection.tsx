'use client';
import Link from 'next/link';
import useSWR from 'swr';
import {
  Activity,
  Wallet,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Coins,
  RefreshCw,
} from 'lucide-react';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { isMatrixAdmin } from '@gitroom/frontend/matrix/web';
import {
  AccessDeniedState,
  Button,
  MatrixLoadingState,
  ReadFailure,
  StatusBadge,
} from '@gitroom/frontend/components/matrix/ui';
import {
  type View,
  type Snapshot,
  collectionPath,
  refreshOptions,
  loadSnapshot,
  providers,
  warnings,
  money,
  date,
  endpoints,
  causes,
} from './collection-data';
import { CollectionOrders } from './collection-orders';
import { CollectionPolicy } from './collection-policy';
import './stations.css';
import './collection.css';

export { DiscoveryPanel } from './collection-discovery';

const titles = {
  orders: '采集原单',
  issues: '异常原单',
  usage: '消费统计',
  settings: '采集设置',
};

export function CollectionPage({ view = 'orders' }: { view?: View }) {
  const user = useUser();
  if (!isMatrixAdmin(user))
    return <AccessDeniedState title="无法管理采集" description="当前账号没有采集管理权限。" />;
  return <CollectionRead view={view} />;
}

function CollectionRead({ view }: { view: View }) {
  const read = useFetch();
  const { data, error, mutate, isValidating } = useSWR<Snapshot>(
    collectionPath,
    () => loadSnapshot(read),
    refreshOptions,
  );
  const reload = () => mutate();
  const refresh = (
    <Button
      secondary
      aria-busy={isValidating}
      disabled={isValidating}
      onClick={() => void reload()}
    >
      <RefreshCw size={15} aria-hidden className={isValidating ? 'vh-refreshing' : undefined} />
      刷新采集
    </Button>
  );
  if (error)
    return (
      <ReadFailure
        heading={titles[view]}
        description="采集状态无法核实，已隐藏记录。"
        label="刷新采集"
        busy={isValidating}
        onRetry={() => void reload()}
      />
    );
  if (!data) return <MatrixLoadingState heading={titles[view]} label="正在读取采集记录…" />;
  const ready = data.configuration === 'READY';
  return (
    <section className="vh-flow vh-source">
      <header className="vh-heading">
        <div className="vh-row">
          <h1>{titles[view]}</h1>
          <StatusBadge state={ready ? data.provider : 'offline'}>
            {providers[data.provider]}
          </StatusBadge>
        </div>
        <div className="vh-row">
          {view === 'orders' ? (
            <Link href="/creators">博主归属</Link>
          ) : (
            <Link href="/collection">采集原单</Link>
          )}
          {view === 'settings' && refresh}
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
          {view !== 'settings' && refresh}
        </div>
      ) : view === 'settings' ? (
        <CollectionPolicy data={data} reload={reload} />
      ) : (
        <>
          {view !== 'issues' && <Summary data={data} />}
          <CollectionOrders read={read} view={view} reload={reload} refreshing={isValidating} />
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
    <div className="vh-box vh-collection-overview">
      <section className="vh-metrics" aria-label="采集统计">
        {[
          {
            Icon: Activity,
            title: '本矩阵已放行',
            value: stats.dispatched,
            tone: 'blue',
          },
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
            Icon: Wallet,
            title: '共享账号余额',
            value: money(account.balanceUsdMicros),
            tone: attention ? 'amber' : 'green',
          },
        ].map(({ Icon, title, value, tone }) => (
          <div key={title} className="vh-fact">
            <span className="vh-symbol" data-tone={tone}>
              <Icon size={20} aria-hidden />
            </span>
            <div>
              <p>{title}</p>
              <strong>{value}</strong>
            </div>
          </div>
        ))}
      </section>
      <section className="vh-config">
        <div className="vh-row">
          <h2>采集配置</h2>
          <StatusBadge state={attention ? 'restricted' : 'normal'}>
            {account.paused ? '账号已暂停' : warnings[account.warning]}
          </StatusBadge>
          <span className="vh-muted">余额最近成功更新　{date(account.lastSuccess)}</span>
          <Link className="vh-policy-link" href="/collection/settings">
            管理设置 <ChevronRight size={14} />
          </Link>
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
    </div>
  );
}
