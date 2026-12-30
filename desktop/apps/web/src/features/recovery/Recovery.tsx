import { inDesktopWindow } from '../../api/runtime';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  type LucideIcon,
  Activity,
  ChevronDown,
  FolderKanban,
  LayoutDashboard,
  CircleAlert,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Users,
  UserRound,
  Settings2,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Database,
  FlaskConical,
  History,
  Laptop,
  Plus,
  RotateCcw,
  Server,
  Unplug,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  Button,
  Segmented,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '../../components/ui';
import logo from '../../../../../crates/desktop-shell/icons/source.svg';
import { holdLabel, useStation, stations } from './useStation';
import { Creators } from './Creators';
import './recovery.css';

const clock = (time: number) => new Date(time).toLocaleTimeString('zh-CN', { hour12: false });
const names: Record<string, string> = {
  '402': '余额不足 · 402',
  '403': '接口受限 · 403',
  '429': '请求限流 · 429',
};
const home = {
  route: '#recovery',
  title: '总工作台',
  icon: LayoutDashboard,
  hint: '仅使用模拟片源，所有操作均不产生真实费用。',
  content: 'overview',
  section: undefined,
} as const;

type Page = {
  route: `#recovery/${string}`;
  title: string;
  icon: LucideIcon;
  hint: string;
  content: 'creators' | 'tasks' | 'issues' | 'history' | 'settings';
};

const settingsRoute = '#recovery/settings';

// A page is registered once, under its owning section. Routes and links share this tree.
const sections = [
  {
    id: 'discover',
    title: '博主管理',
    icon: Users,
    pages: [
      {
        route: '#recovery/discover',
        title: '发现博主',
        icon: Search,
        content: 'creators',
        hint: '在搜索框粘贴抖音主页链接预览账号，或用关键词发现博主。',
      },
      {
        route: '#recovery/mine',
        title: '我的博主',
        icon: UserRound,
        content: 'creators',
        hint: '仅显示归属本机的博主。采集前将再次核验分配。',
      },
      {
        route: '#recovery/creators',
        title: '全部博主',
        icon: Users,
        content: 'creators',
        hint: '查看当前矩阵的归属、来源和采集记录。',
      },
    ],
  },
  {
    id: 'tasks',
    title: '采集中心',
    icon: FolderKanban,
    pages: [
      {
        route: '#recovery/tasks',
        title: '采集任务',
        icon: ClipboardList,
        content: 'tasks',
        hint: '查看本轮所有任务的本地进度和服务端回执。',
      },
      {
        route: '#recovery/issues',
        title: '异常任务',
        icon: CircleAlert,
        content: 'issues',
        hint: '仅列出异常请求。恢复后仍保留原单证据，不重复发送。',
      },
      {
        route: '#recovery/history',
        title: '采集记录',
        icon: History,
        content: 'history',
        hint: '仅列出已入本地库且回执已确认的任务。',
      },
      {
        route: settingsRoute,
        title: '采集设置',
        icon: Settings2,
        content: 'settings',
        hint: '设置新增博主的采集方式，查看两台工作站的状态。',
      },
    ],
  },
] as const satisfies readonly {
  id: string;
  title: string;
  icon: LucideIcon;
  pages: readonly Page[];
}[];

type SectionId = (typeof sections)[number]['id'];
const views = sections.flatMap(({ id, pages }) => pages.map((page) => ({ ...page, section: id })));
type View = typeof home | (typeof views)[number];

function Navigation({ view }: { view: View }) {
  const { route: active, section: current } = view;
  const sidebar = useRef<HTMLElement>(null);
  const currentLink = useRef<HTMLAnchorElement>(null);
  const [compact, setCompact] = useState(false);
  const [closed, setClosed] = useState<SectionId[]>([]);
  const [screen] = useState(() => window.matchMedia('(max-width: 900px)'));
  const [narrow, setNarrow] = useState(screen.matches);
  // The dashboard keeps direct access to the task and recovery links on narrow screens.
  const narrowSection: SectionId = current ?? 'tasks';
  const [mobile, setMobile] = useState<SectionId | undefined>(narrowSection);
  const iconsOnly = compact && !narrow;
  const toggle = compact ? '展开导航' : '收起导航';

  useEffect(() => {
    const update = () => setNarrow(screen.matches);
    screen.addEventListener('change', update);
    update();
    return () => screen.removeEventListener('change', update);
  }, [screen]);

  // Clicking the current icon does not fire hashchange. Reopen its group on
  // layout changes too, preserving independent folds in the other group.
  useLayoutEffect(() => {
    if (narrow) setMobile(narrowSection);
    else if (!iconsOnly && current) {
      setClosed((ids) => (ids.includes(current) ? ids.filter((id) => id !== current) : ids));
    }
  }, [active, current, iconsOnly, narrow, narrowSection]);

  const visible = !current || iconsOnly || !closed.includes(current);
  useLayoutEffect(() => {
    const nav = sidebar.current;
    const link = currentLink.current;
    if (narrow || !visible || !nav || !link) return;
    // Scroll the sidebar only. Do not move the task page or its keyboard focus.
    const bounds = nav.getBoundingClientRect();
    const row = link.getBoundingClientRect();
    if (row.bottom > bounds.bottom) nav.scrollTop += row.bottom - bounds.bottom;
    else if (row.top < bounds.top) nav.scrollTop -= bounds.top - row.top;
  }, [active, iconsOnly, narrow, visible]);

  function toggleSection(id: SectionId) {
    if (narrow) setMobile((open) => (open === id ? undefined : id));
    else
      setClosed((ids) => (ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]));
  }

  const renderLink = ({ route, title, icon: Icon }: Page | typeof home) => (
    <a
      ref={active === route ? currentLink : undefined}
      key={route}
      href={route}
      title={title}
      aria-label={title}
      aria-current={active === route ? 'page' : undefined}
    >
      <Icon size={17} aria-hidden="true" />
      <span>{title}</span>
    </a>
  );
  return (
    <nav ref={sidebar} className="rc-nav" aria-label="工作站导航" data-compact={iconsOnly}>
      <div className="rc-brand">
        <img src={logo} alt="" width="36" height="36" />
        <div>
          <strong translate="no">VideoHub</strong>
          <span>视频创作与发布</span>
        </div>
      </div>
      <div className="rc-menu">
        {renderLink(home)}
        {sections.map(({ id, title, icon: Icon, pages }) => {
          const expanded = iconsOnly || (narrow ? mobile === id : !closed.includes(id));
          const panel = 'recovery-section-' + id;
          return (
            <div
              key={id}
              className="rc-section"
              data-current={current === id}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || iconsOnly || !expanded) return;
                event.preventDefault();
                event.currentTarget.querySelector('button')?.focus();
                toggleSection(id);
              }}
            >
              {!iconsOnly && (
                <Button
                  variant="navigation"
                  aria-expanded={expanded}
                  aria-controls={panel}
                  onClick={() => toggleSection(id)}
                >
                  <span className="rc-label">
                    <Icon size={18} aria-hidden="true" />
                    {title}
                    <ChevronDown size={15} aria-hidden="true" />
                  </span>
                </Button>
              )}
              <div id={panel} role="group" aria-label={title} hidden={!expanded}>
                {pages.map(renderLink)}
              </div>
            </div>
          );
        })}
      </div>
      <div className="rc-toggle">
        <Button
          density="compact"
          title={toggle}
          aria-label={toggle}
          aria-expanded={!compact}
          onClick={() => setCompact(!compact)}
        >
          {compact ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </Button>
        <span>{toggle}</span>
      </div>
    </nav>
  );
}

export default function Recovery({
  route,
  embedded = false,
}: {
  route: string;
  embedded?: boolean;
}) {
  const view = views.find((v) => v.route === route) ?? home;
  const overview = view.content === 'overview';
  const issues = view.content === 'issues';
  const history = view.content === 'history';
  const workspace = useStation(embedded);
  const {
    state: s,
    station,
    select,
    disabled,
    online,
    locked,
    blocked,
    error,
    message,
    stale,
    busy,
    run,
  } = workspace;
  const library = view.content === 'creators' || view.content === 'settings';
  const hold = s?.holds[0];
  const jobs = s?.jobs ?? [];
  const rows = issues
    ? jobs.filter((j) => j.fault && !j.done)
    : history
      ? jobs.filter((j) => j.done)
      : jobs;

  const done = jobs.filter((j) => j.done).length;
  const review = jobs.filter((j) => !j.done && j.fault && j.reported && !j.settled).length;
  const balance = hold?.reason === '402';
  const Body = embedded ? 'div' : 'main';
  return (
    <div className={embedded ? 'station-practice' : 'rc-shell'}>
      {!embedded && <Navigation view={view} />}
      <Body className="recovery">
        {embedded ? (
          <div className="station-practice-bar" role="note">
            <strong>
              <FlaskConical size={16} />
              采集演练 · {station}
            </strong>
            <span>模拟数据，不改变本机分配</span>
            <a href="#station/practice-mine">演练博主</a>
            <a href="#station/mine">返回本机分配</a>
          </div>
        ) : (
          <header>
            <strong>VideoHub Matrix</strong>
            <span>工作站 / {inDesktopWindow() ? '原生调试' : '浏览器预览'}</span>
            <small>
              <FlaskConical size={15} /> 本机隔离 · 模拟采集
            </small>
            <Segmented
              label="选择调试工作站"
              options={stations}
              value={station}
              onChange={select}
              disabled={busy}
            />
          </header>
        )}
        <div className="rc-title">
          <div>
            <h1>{embedded && route === '#recovery/mine' ? '演练博主' : view.title}</h1>
            <p>
              {!embedded && station + ' · '}
              {embedded && route === '#recovery/mine' ? '仅展示当前演练站领取的博主。' : view.hint}
            </p>
          </div>
          {!library && (
            <div className="rc-title-actions">
              {view.content === 'tasks' && (
                <a href={embedded ? '#station/settings' : settingsRoute}>调整自动采集</a>
              )}
              <Button variant="primary" disabled={blocked} onClick={run('collect')}>
                <Plus size={17} />
                新建采集
              </Button>
            </div>
          )}
        </div>
        {stale && (
          <p className="rc-warning" role="alert">
            {station} {embedded ? '演练服务暂不可用。' : '调试服务不可用或返回了不匹配的站点。'}
            已暂停操作，正在重新同步。
          </p>
        )}
        {message && (
          <p className="rc-result" role="status">
            {message}
          </p>
        )}
        {error && (
          <p className="rc-warning" role="alert">
            {error}
          </p>
        )}
        {!embedded && (
          <section className="rc-box rc-link" aria-label="工作站与服务端">
            <div>
              <Laptop />
              <div>
                <strong>桌面工作站</strong>
                <p>Rust · SQLite</p>
              </div>
            </div>
            <div className={online ? 'rc-online' : 'rc-wait'} role="status">
              <Activity size={17} />
              {!s ? '正在连接' : disabled ? '工作站已禁用' : online ? '心跳正常' : '心跳中断'}
              <ArrowRight size={17} />
            </div>
            <div>
              <Server />
              <div>
                <strong>Matrix 服务端</strong>
                <p>NestJS · PostgreSQL · Redis</p>
              </div>
            </div>
            <div className="rc-spacer">
              <Button
                density="compact"
                disabled={locked}
                onClick={run(s?.offline ? 'connect' : 'disconnect')}
              >
                {s?.offline ? <Wifi size={16} /> : <WifiOff size={16} />}
                {s?.offline ? '恢复网络' : '模拟断网'}
              </Button>
              <Button density="compact" disabled={locked || s?.offline} onClick={run('restart')}>
                <RotateCcw size={15} />
                重启工作站
              </Button>
            </div>
          </section>
        )}
        {library && !online && s && !stale && (
          <p className="rc-warning" role="status">
            {disabled ? '工作站已禁用，等待管理员启用。' : '请先恢复网络并等待工作站心跳。'}
          </p>
        )}
        {library && hold && (
          <p className="rc-warning" role="status">
            {names[hold.reason] ?? hold.reason}，{holdLabel(hold.scope)}。
            {embedded ? <a href="#station/issues">查看演练异常</a> : '请在总工作台查看恢复条件。'}
          </p>
        )}
        {library && online && !busy && !hold && blocked && view.content !== 'settings' && (
          <p role="status" className="rc-warning">
            当前操作尚未完成，请等待工作站确认。
          </p>
        )}
        {library ? (
          <Creators key={station + view.route} workspace={workspace} route={view.route} />
        ) : (
          <div className="rc-grid" data-wide={!overview && !issues}>
            <section className="rc-box rc-jobs">
              <h2>
                <ClipboardList size={19} />
                {overview
                  ? '采集任务'
                  : issues
                    ? '异常请求'
                    : history
                      ? '已确认回执'
                      : '全部任务'}{' '}
                <span>{rows.length}</span>
              </h2>
              <div className="rc-metrics" aria-label="本轮采集总计">
                {['接口请求', '已完成', '排队或处理中', '待核账'].map((text, i) => (
                  <div key={text}>
                    <p>{text}</p>
                    <b data-testid={i === 0 ? 'packets' : undefined}>
                      {s
                        ? [
                            s.packets,
                            done,
                            jobs.filter((j) => !j.done && !j.reported).length,
                            review,
                          ][i]
                        : '—'}
                    </b>
                  </div>
                ))}
              </div>
              {hold && (
                <div className="rc-warning" role="status">
                  <strong>{names[hold.reason] ?? hold.reason}</strong>
                  <p>
                    {holdLabel(hold.scope)}
                    {hold.until
                      ? '，' + clock(Date.parse(hold.until)) + ' 后等待心跳复核'
                      : '，等待服务端复核'}
                    。
                  </p>
                  {(balance || hold.reason === '403' || (hold.reason === '429' && !hold.until)) && (
                    <Button
                      density="compact"
                      disabled={locked}
                      onClick={run(balance ? 'balance' : 'restore')}
                    >
                      {balance
                        ? '模拟充值到账'
                        : hold.reason === '403'
                          ? '恢复接口权限'
                          : '复核持续限流'}
                    </Button>
                  )}
                </div>
              )}
              <div className="rc-table" tabIndex={0} role="region" aria-label="采集任务明细">
                <Table density="compact">
                  <TableHeader>
                    <TableRow>
                      <TableHead>任务编号</TableHead>
                      <TableHead>接口响应</TableHead>
                      <TableHead>本地进度</TableHead>
                      <TableHead>原单状态</TableHead>
                      <TableHead>工作站</TableHead>
                      <TableHead>博主 UID</TableHead>
                      <TableHead>本地游标</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((j) => (
                      <TableRow key={j.id}>
                        <TableCell translate="no">{j.id}</TableCell>
                        <TableCell>{j.fault ?? (j.done ? '200' : '—')}</TableCell>
                        <TableCell>
                          {j.done
                            ? '已入本地库'
                            : j.reported
                              ? '已留证'
                              : j.sent
                                ? '回执核对中'
                                : '等待执行'}
                        </TableCell>
                        <TableCell>
                          <span className={j.done ? 'rc-online' : j.fault ? 'rc-wait' : ''}>
                            {j.done
                              ? '回执确认'
                              : j.settled
                                ? '已核账'
                                : j.reported
                                  ? '等待核账'
                                  : j.sent
                                    ? '核验中'
                                    : '排队中'}
                          </span>
                        </TableCell>
                        <TableCell>{j.station ?? station}</TableCell>
                        <TableCell translate="no">{j.uid ?? '—'}</TableCell>
                        <TableCell translate="no">
                          {j.endpoint === 'mock.catalog.page' ? '—' : (j.cursor ?? '—')}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {!rows.length && (
                <div className="rc-empty">
                  <Database size={32} />
                  <strong>
                    {!s
                      ? '等待工作站连接'
                      : issues
                        ? '暂无异常任务'
                        : history
                          ? '暂无已完成任务'
                          : '暂无采集任务'}
                  </strong>
                  {overview && <p>新建一次采集，或选择异常场景观察恢复过程。</p>}
                </div>
              )}
            </section>
            {(overview || issues) && (
              <aside>
                <section className="rc-box">
                  <h2>
                    <Unplug size={18} />
                    异常演练
                  </h2>
                  <p>每次载入两条任务。首单留证核账，第二条等待恢复后再申请授权。</p>
                  <div className="rc-actions">
                    {[
                      ['402', '模拟余额不足'],
                      ['403', '模拟接口受限'],
                      ['429', '模拟限流 10 秒'],
                    ].map(([code, text]) => (
                      <Button key={code} disabled={blocked} onClick={run(code)}>
                        <span aria-hidden="true">{code}</span>
                        {text}
                        <ArrowRight size={15} />
                      </Button>
                    ))}
                  </div>
                </section>
                <section className="rc-box">
                  <h2>
                    <History size={18} />
                    最近事件
                  </h2>
                  <ol>
                    {s?.events.map((event, i) => (
                      <li key={i}>
                        <time>{clock(event.at)}</time>
                        {event.label}
                      </li>
                    ))}
                  </ol>
                </section>
              </aside>
            )}
          </div>
        )}
        {embedded ? (
          s?.offline && (
            <Button disabled={locked} onClick={run('connect')}>
              恢复演练网络
            </Button>
          )
        ) : (
          <footer>
            <CheckCircle2 size={14} /> {s?.beat ? '上次心跳 ' + clock(s.beat) : '等待心跳'} ·
            日常调试数据保存在本机，重启后沿用原任务。
          </footer>
        )}
      </Body>
    </div>
  );
}
