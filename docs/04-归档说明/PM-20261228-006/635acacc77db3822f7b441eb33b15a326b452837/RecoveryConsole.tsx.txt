'use client';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  type LucideIcon,
  Activity,
  ChevronDown,
  FolderKanban,
  Settings,
  ArrowDownToLine,
  CheckCheck,
  CircleAlert,
  Clock3,
  History,
  Monitor,
  Users,
  Wallet,
  SlidersHorizontal,
  PanelTop,
  LayoutDashboard,
  ClipboardList,
  PanelLeftClose,
  PanelLeftOpen,
  CalendarDays,
  Library,
  Tv,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { Button, Table } from '@gitroom/frontend/components/matrix/ui';
import styles from './recovery.module.css';

import { useSnapshot, type Job } from './snapshot';
import { Stations, Creators } from './Ownership';
import { Finance, Orders } from './Finance';

const clock = (time: number) => new Date(time).toLocaleTimeString('zh-CN', { hour12: false });
const jobState = (j: Job) =>
  j.done ? '已完成' : j.settled ? '已核账' : j.reported && j.fault ? '待核账' : '处理中';
const reasons: Record<string, string> = {
  '402': '账号余额不足',
  '403': '发现接口权限受限',
  '429': '发现接口限流',
};

type Page = {
  hash: `#${string}`;
  title: string;
  icon: LucideIcon;
  hint: string;
};

const overviewPage = {
  hash: '#overview',
  title: '运营总览',
  icon: LayoutDashboard,
  hint: '查看工作站上报进度，按服务端限制处理异常。',
} satisfies Page;
const sections = [
  {
    id: 'matrix',
    title: '矩阵管理',
    icon: Monitor,
    pages: [
      {
        hash: '#stations',
        title: '工作站管理',
        icon: Monitor,
        hint: '核对工作站心跳和当前限制，恢复资格由服务端决定。',
      },
      {
        hash: '#creators',
        title: '博主管理',
        icon: Users,
        hint: '按博主 UID 查找来源、归属与采集成果，核对分配后手动转移。',
      },
    ],
  },
  {
    id: 'orders',
    title: '原单与费用',
    icon: FolderKanban,
    pages: [
      {
        hash: '#orders',
        title: '采集原单',
        icon: ClipboardList,
        hint: '按状态筛选工作站上报的全部采集原单。',
      },
      {
        hash: '#review',
        title: '待核账原单',
        icon: CircleAlert,
        hint: '仅列出已留证的异常原单。恢复新请求不会重新发送这些原单。',
      },
      {
        hash: '#finance',
        title: '费用管理',
        icon: Wallet,
        hint: '查看共享采集账号的预算占用，按执行编号模拟核账。金额均为美元。',
      },
    ],
  },
  {
    id: 'system',
    title: '系统管理',
    icon: Settings,
    pages: [
      {
        hash: '#settings',
        title: '采集设置',
        icon: SlidersHorizontal,
        hint: '管理两个工作站共用的预算、请求频率及采集开关。',
      },
      {
        hash: '#events',
        title: '事件记录',
        icon: History,
        hint: '按发生时间从新到旧显示本轮保留的工作站事件。',
      },
    ],
  },
] satisfies { id: string; title: string; icon: LucideIcon; pages: Page[] }[];

type View = Page & { section?: string };
const groupedViews = sections.flatMap(({ id, pages }) =>
  pages.map((page) => ({ ...page, section: id })),
);

function subscribe(refresh: () => void) {
  window.addEventListener('hashchange', refresh);
  return () => window.removeEventListener('hashchange', refresh);
}
function Navigation({ view }: { view: View }) {
  const { hash: active, section: current } = view;
  const nav = useRef<HTMLElement>(null);
  const activeLink = useRef<HTMLAnchorElement>(null);
  const [upcoming, setUpcoming] = useState(false);
  const [compact, setCompact] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);
  const [narrow, setNarrow] = useState(false);
  const [mobile, setMobile] = useState<string | undefined>(current);
  const iconsOnly = compact && !narrow;

  useLayoutEffect(() => {
    if (!window.matchMedia) return;
    const screen = window.matchMedia('(max-width: 960px)');
    const update = () => setNarrow(screen.matches);
    update();
    screen.addEventListener('change', update);
    return () => screen.removeEventListener('change', update);
  }, []);
  // Returning from icon mode can leave the hash unchanged.
  useLayoutEffect(() => {
    setMobile(current);
    if (current) {
      setClosed((previous) =>
        previous.includes(current) ? previous.filter((id) => id !== current) : previous,
      );
    }
  }, [active, current, narrow, iconsOnly]);

  const isExpanded = (id: string) => iconsOnly || (narrow ? mobile === id : !closed.includes(id));
  const visible = !current || isExpanded(current);
  useLayoutEffect(() => {
    const menu = nav.current;
    const link = activeLink.current;
    if (!menu || !link || !visible || narrow) return;
    // Only scroll the sidebar, never the page under it.
    const bounds = menu.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (item.top < bounds.top) menu.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom) menu.scrollTop += item.bottom - bounds.bottom;
  }, [active, visible, iconsOnly, narrow]);

  const toggleSection = (id: string) => {
    if (narrow) setMobile(mobile === id ? undefined : id);
    else
      setClosed((previous) =>
        previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id],
      );
  };
  const toggle = compact ? '展开导航' : '收起导航';
  const renderLink = ({ hash, title, icon: Icon }: Page) => (
    <a
      key={hash}
      ref={active === hash ? activeLink : undefined}
      href={hash}
      title={title}
      aria-label={title}
      aria-current={active === hash ? 'page' : undefined}
    >
      <Icon size={18} aria-hidden="true" />
      <span>{title}</span>
    </a>
  );
  return (
    <nav ref={nav} className={styles.nav} data-compact={iconsOnly} aria-label="运营管理导航">
      <div className={styles.menu}>
        {renderLink(overviewPage)}
        {sections.map(({ id, title, icon: Icon, pages }) => {
          const expanded = isExpanded(id);
          const panel = 'recovery-section-' + id;
          return (
            <div key={id} className={styles.section} data-current={current === id}>
              {!iconsOnly && (
                <Button
                  variant="navigation"
                  aria-expanded={expanded}
                  aria-controls={panel}
                  id={panel + '-button'}
                  onClick={() => toggleSection(id)}
                >
                  <span className={styles.label}>
                    <Icon size={18} aria-hidden="true" />
                    {title}
                    <ChevronDown size={15} aria-hidden="true" />
                  </span>
                </Button>
              )}
              <div
                id={panel}
                role="group"
                aria-label={title}
                hidden={!expanded}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || iconsOnly) return;
                  event.preventDefault();
                  document.getElementById(panel + '-button')?.focus();
                  toggleSection(id);
                }}
              >
                {pages.map(renderLink)}
              </div>
            </div>
          );
        })}
      </div>
      <div className={styles.upcoming}>
        <Button
          variant="navigation"
          aria-expanded={upcoming}
          aria-controls="recovery-upcoming"
          onClick={() => setUpcoming(!upcoming)}
        >
          <span className={styles.label}>
            待接入
            <ChevronDown size={15} aria-hidden="true" />
          </span>
        </Button>
        <div id="recovery-upcoming" hidden={!upcoming}>
          <span>
            <Library size={18} />
            共享片库
          </span>
          <span>
            <Tv size={18} />
            频道管理
          </span>
          <span>
            <CalendarDays size={18} />
            发布日历
          </span>
        </div>
      </div>
      <div className={styles.toggle}>
        <Button
          secondary
          title={toggle}
          aria-label={toggle}
          aria-expanded={!compact}
          onClick={() => {
            if (compact) activeLink.current?.focus({ preventScroll: true });
            setCompact(!compact);
          }}
        >
          {compact ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </Button>
        <span>{toggle}</span>
      </div>
    </nav>
  );
}

export default function RecoveryConsole() {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => '',
  );
  const view = groupedViews.find((v) => v.hash === hash) ?? overviewPage;
  const overview = view.hash === '#overview';
  const review = view.hash === '#review';
  const station = view.hash === '#stations';
  const events = view.hash === '#events';
  const { data, stale, busy, warning, notice, refresh, controls } = useSnapshot();
  const orders = view.hash === '#orders';
  const finance = view.hash === '#finance';
  const settings = view.hash === '#settings';
  const creators = view.hash === '#creators';
  const [filter, setFilter] = useState('全部');
  const jobs = data?.jobs ?? [];
  const selected = review ? '待核账' : filter;
  const rows = jobs.filter((j) => selected === '全部' || jobState(j) === selected);
  const online =
    data?.stations?.some((s) => !s.disabled && !s.offline && Date.now() - s.beat < 4500) ??
    (data && !data.offline && Date.now() - data.beat < 4500);
  const hold = data?.holds[0];
  const metrics = [
    { title: '接口请求', icon: ArrowDownToLine, n: data?.packets },
    { title: '已完成', icon: CheckCheck, n: jobs.filter((j) => j.done).length },
    { title: '处理中', icon: Clock3, n: jobs.filter((j) => jobState(j) === '处理中').length },
    { title: '待核账', icon: CircleAlert, n: jobs.filter((j) => jobState(j) === '待核账').length },
  ];
  return (
    <div data-matrix-theme="emerald" className={styles.shell}>
      <header className={styles.header}>
        <div>
          <PanelTop size={24} />
          <b>VideoHub Matrix</b>
          <span>运营管理台</span>
          <small>开发环境 · 模拟采集</small>
        </div>
      </header>
      <div className={styles.workspace}>
        <Navigation view={view} />
        <main className={styles.content}>
          <div className={styles.heading}>
            <div>
              <h1>{view.title}</h1>
              <p>{view.hint}</p>
            </div>
            <Button secondary disabled={busy} onClick={() => void refresh()}>
              <RefreshCw size={15} />
              刷新状态
            </Button>
          </div>
          {busy && (
            <p role="status" className={styles.notice}>
              正在提交，请等待服务端确认…
            </p>
          )}
          {warning || stale ? (
            <p className={styles.alert} role="alert">
              {warning || '调试服务未连接，当前数据可能已过期。请检查本机服务。'}
            </p>
          ) : (
            notice && (
              <p role="status" className={styles.notice}>
                {notice}
              </p>
            )
          )}
          {(overview || station || review || orders) && (
            <section className={styles.strip} aria-label="采集概况">
              {metrics.map((m) => (
                <div key={m.title}>
                  <m.icon size={19} />
                  <span>{m.title}</span>
                  <strong>{data ? m.n : '—'}</strong>
                </div>
              ))}
            </section>
          )}
          <div className={styles.grid} data-wide={!overview}>
            {creators && <Creators data={data} controls={controls} />}
            {(finance || settings) && <Finance data={data} controls={controls} edit={settings} />}
            {(overview || review || orders) && (
              <section className={styles.panel}>
                <div className={styles.heading}>
                  <h2>
                    采集原单 <small>{rows.length} 条</small>
                  </h2>
                  {!review && (
                    <div className={styles.filters}>
                      {['全部', '处理中', '待核账', '已核账', '已完成'].map((name) => (
                        <Button
                          key={name}
                          secondary={name !== filter}
                          aria-pressed={name === filter}
                          onClick={() => setFilter(name)}
                        >
                          {name}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
                <Table label="工作站采集记录" minWidth={535}>
                  <thead>
                    <tr>
                      {['任务编号', '接口响应', '工作站进度', '原单状态'].map((title) => (
                        <th key={title}>{title}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((j) => (
                      <tr key={JSON.stringify([j.station, j.id])}>
                        <td>
                          <b>{j.id}</b>
                          {j.station && <div>{j.station}</div>}
                          {j.uid && <div>UID {j.uid}</div>}
                          {j.cursor != null && <div>游标 {j.cursor}</div>}
                        </td>
                        <td>{j.fault ?? (j.done ? '200' : '—')}</td>
                        <td>
                          {j.done
                            ? '已入本地库'
                            : j.reported
                            ? '已留证'
                            : j.sent
                            ? '核对回执'
                            : '等待执行'}
                        </td>
                        <td>
                          <span className={styles.tag} data-state={jobState(j)}>
                            {jobState(j)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {!rows.length && (
                  <p className={styles.empty}>
                    {!data
                      ? '正在同步工作站…'
                      : !jobs.length
                      ? '等待客户端创建第一条采集任务。'
                      : '当前筛选条件下没有记录。'}
                  </p>
                )}
              </section>
            )}
            {(orders || finance || review) && (
              <Orders
                data={
                  review && data
                    ? {
                        ...data,
                        orders: data.orders?.filter(
                          (o) => o.state === 'REVIEW' && o.actual === null,
                        ),
                      }
                    : data
                }
                controls={controls}
              />
            )}
            {(overview || station || events || review || finance) && (
              <aside>
                {!events && (
                  <section className={styles.panel}>
                    <Stations data={data} controls={controls} manage={station} stale={stale} />
                    <div className={styles.detail}>
                      {hold ? (
                        <>
                          <h3>
                            <TriangleAlert size={17} />
                            {reasons[hold.reason] ?? hold.reason} · {hold.reason}
                          </h3>
                          <p>
                            {hold.scope === 'account' ? '暂停账号下的新请求。' : '仅暂停对应接口。'}
                            {hold.until
                              ? '等待至 ' + clock(Date.parse(hold.until)) + ' 后复核。'
                              : '解除限制后等待心跳重新核验。'}
                          </p>
                          {['402', '403', '429'].includes(hold.reason) && !hold.until && (
                            <Button
                              disabled={controls.disabled || data?.active || !online}
                              onClick={() =>
                                void controls.write({
                                  action: hold.reason === '402' ? 'balance' : 'restore',
                                })
                              }
                            >
                              {hold.reason === '402'
                                ? '模拟充值到账'
                                : hold.reason === '403'
                                ? '恢复接口权限'
                                : '复核持续限流'}
                            </Button>
                          )}
                        </>
                      ) : (
                        <h3>
                          <ShieldCheck size={18} />
                          {online && !stale ? '未收到采集限制' : '等待同步恢复资格'}
                        </h3>
                      )}
                      {data?.holds.slice(1).map((h) => (
                        <p key={JSON.stringify([h.scope, h.reason])}>
                          {h.scope} · {reasons[h.reason] ?? h.reason}{' '}
                          {h.until ? '至 ' + clock(Date.parse(h.until)) : ''}
                        </p>
                      ))}
                      <p>待核账原单保留证据，恢复后不重复发送。</p>
                    </div>
                  </section>
                )}
                {(overview || events) && (
                  <section className={styles.panel}>
                    <h2>
                      <History size={18} />
                      最近事件
                    </h2>
                    <ol className={styles.events}>
                      {data?.events.slice(0, events ? undefined : 8).map((event, i) => (
                        <li key={i}>
                          <time>{clock(event.at)}</time>
                          {event.label}
                        </li>
                      ))}
                    </ol>
                    {!data?.events.length && <p>{data ? '暂无事件' : '正在同步工作站…'}</p>}
                  </section>
                )}
              </aside>
            )}
          </div>
          <footer>
            <Activity size={15} /> 自动同步 · 只连接本机隔离环境
          </footer>
        </main>
      </div>
    </div>
  );
}
