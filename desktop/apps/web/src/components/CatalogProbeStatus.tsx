import { createContext, useContext, type ReactNode } from 'react';
import { Activity, CircleCheck, CircleAlert } from 'lucide-react';
import { probeStatus, sourceReasons } from '../domain/source-network';
import { type CatalogProbePage, useCatalogProbes } from '../hooks/useCatalogProbes';
import { Button } from './ui/primitives/button';
import { ResourceUsageContext } from './ResourceUsage';

const description = '实时同步剧场片源目录 · 按热度飙升榜单、上架周期与频道时长规格精准选片';
const Probes = createContext<ReturnType<typeof useCatalogProbes> | 'offline' | null>(null);

export function CatalogProbeProvider({
  children,
  ...props
}: CatalogProbePage & { children: ReactNode }) {
  const { snapshot, state, direct } = useContext(ResourceUsageContext);
  const authorized = !!(
    snapshot?.workspace_features.includes('catalog_probe_v1') &&
    snapshot.account.workspace_provider === 'youtube' &&
    snapshot.workspace_ready &&
    props.scope &&
    snapshot.account.session_scope === props.scope &&
    !state?.readError
  );
  const occupied = !!(
    state?.busy ||
    direct?.startingId ||
    snapshot?.background_work.tasks ||
    snapshot?.automation?.preparing
  );
  const probes = useCatalogProbes(props, authorized, occupied, snapshot?.settings?.proxy);
  const value = !authorized || !props.foreground ? null : !props.online ? 'offline' : probes;
  return <Probes.Provider value={value}>{children}</Probes.Provider>;
}

export function CatalogProbeStatus() {
  const probes = useContext(Probes);
  if (probes === 'offline') return '当前离线，暂不检测片源';
  if (!probes?.ids.length) return description;
  if (!probes.started) {
    return (
      <span className="catalog-probe">
        <span>按频道规则选片，确认启动后逐条下载。</span>
        <Button variant="link" size="none" disabled={!probes.canStart} onClick={probes.start}>
          <Activity aria-hidden="true" size={14} />
          检测本页
        </Button>
      </span>
    );
  }
  const { results, ids, limited } = probes;
  const checked = ids.filter((id) => results.has(id));
  const readable = checked.filter((id) => results.get(id)?.source === 'ok').length;
  const challenges = checked.filter((id) => results.get(id)?.source === 'bot_challenge').length;
  const other = checked.length - readable - challenges;
  const done = checked.length === ids.length;
  const Icon = !done ? Activity : readable === ids.length ? CircleCheck : CircleAlert;
  const first = results.get(checked[0]);
  const sameSite = first && checked.every((id) => results.get(id)?.youtube === first.youtube);
  return (
    <span role="status" aria-label="本页片源检测" aria-live="polite" className="catalog-probe">
      <span
        className="catalog-probe-result"
        data-tone={!done ? 'pending' : other || challenges ? 'warning' : 'success'}
      >
        <Icon aria-hidden="true" size={14} />
        已检测 {checked.length} / {ids.length}
      </span>
      {limited ? (
        <span>请求频率受限，已暂停</span>
      ) : (
        sameSite && <span>YouTube {probeStatus[first.youtube]}</span>
      )}
      <span>资料可读 {readable}</span>
      {challenges > 0 && <span>人机验证 {challenges}</span>}
      {other > 0 && <span>其他异常 {other}</span>}
      <span>未测试下载</span>
      {!done && !limited && (
        <Button variant="link" size="none" onClick={probes.stop}>
          停止检测
        </Button>
      )}
    </span>
  );
}

export function CatalogProbeBadge({ id }: { id: string }) {
  const probes = useContext(Probes);
  if (!probes || probes === 'offline' || !probes.started || !probes.ids.includes(id)) return null;
  const report = probes.results.get(id);
  const pending = report === undefined;
  const active = probes.active === id;
  const label = pending
    ? active
      ? '检测中'
      : probes.limited
        ? '已暂停'
        : '待检测'
    : !report
      ? '检测未完成'
      : report.source === null
        ? '站点' + probeStatus[report.youtube]
        : report.source === 'ok'
          ? '资料可读'
          : sourceReasons[report.source];
  return (
    <span
      className="catalog-card-probe"
      data-tone={
        pending ? (active ? 'active' : 'waiting') : report?.source === 'ok' ? 'success' : 'warning'
      }
      title={report?.cached ? label + ' · 复用 10 分钟内的检测结果，刷新资源后可重新检测' : label}
    >
      {report?.cached && '上次 · '}
      {label}
    </span>
  );
}
