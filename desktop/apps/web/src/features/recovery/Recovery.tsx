import { inDesktopWindow } from '../../api/runtime';
import { useEffect, useRef, useState } from 'react';
import {
  Activity,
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
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '../../components/ui';
import logo from '../../../../../crates/desktop-shell/icons/source.svg';
import './recovery.css';

type State = {
  offline: boolean;
  beat: number;
  active: boolean;
  packets: number;
  holds: { reason: string; scope: string; until: string | null }[];
  events: { at: number; label: string }[];
  jobs: { id: string; done: number; fault: string | null; reported: number; sent: number }[];
};
const clock = (time: number) => new Date(time).toLocaleTimeString('zh-CN', { hour12: false });
const names: Record<string, string> = {
  '402': '余额不足 · 402',
  '403': '接口受限 · 403',
  '429': '请求限流 · 429',
};
function useStation() {
  const [state, setState] = useState<State>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const writing = useRef(false);
  async function refresh(action = 'state') {
    if (writing.current) return;
    const post = action !== 'state';
    if (post) {
      writing.current = true;
      setBusy(true);
      setError('');
    }
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    try {
      const response = await fetch('/__recovery/' + action, {
        signal: AbortSignal.any([current.signal, AbortSignal.timeout(post ? 30000 : 3500)]),
        method: post ? 'POST' : 'GET',
        headers: { 'x-matrix-lab': '1' },
        cache: 'no-store',
      });
      if (!response.ok) throw Error();
      const value = await response.json();
      if (value?.lab !== 'matrix-recovery-v1') throw Error();
      if (!current.signal.aborted) {
        setState(value);
        setStale(false);
      }
    } catch {
      if (!current.signal.aborted) {
        if (post) setError('操作未确认，请查看最新原单记录后再操作。');
        else setStale(true);
      }
    } finally {
      if (post) {
        writing.current = false;
        setBusy(false);
      }
      if (controller.current === current) controller.current = null;
    }
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!controller.current) void refresh();
    }, 900);
    return () => {
      clearInterval(timer);
      controller.current?.abort();
    };
  }, []);
  return { state, error, stale, busy, run: (action: string) => () => void refresh(action) };
}

const views = [
  {
    route: '#recovery',
    title: '总工作台',
    icon: LayoutDashboard,
    hint: '仅使用模拟片源，所有操作均不产生真实费用。',
  },
  {
    route: '#recovery/tasks',
    title: '采集任务',
    icon: ClipboardList,
    hint: '查看本轮所有任务的本地进度和服务端回执。',
  },
  {
    route: '#recovery/issues',
    title: '异常任务',
    icon: CircleAlert,
    hint: '仅列出异常请求。恢复后仍保留原单证据，不重复发送。',
  },
  {
    route: '#recovery/history',
    title: '采集记录',
    icon: History,
    hint: '仅列出已入本地库且回执已确认的任务。',
  },
];

function Navigation({ active }: { active: string }) {
  const [compact, setCompact] = useState(false);
  const toggle = compact ? '展开导航' : '收起导航';
  return (
    <nav className="rc-nav" aria-label="工作站导航" data-compact={compact}>
      <div className="rc-brand">
        <img src={logo} alt="" width="36" height="36" />
        <div>
          <strong translate="no">VideoHub</strong>
          <span>视频创作与发布</span>
        </div>
      </div>
      <div className="rc-menu">
        {views.map(({ route, title, icon: Icon }) => (
          <a
            key={route}
            href={route}
            aria-label={title}
            title={title}
            aria-current={route === active ? 'page' : undefined}
          >
            <Icon size={17} aria-hidden="true" />
            <span>{title}</span>
          </a>
        ))}
      </div>
      <div className="rc-upcoming">
        <strong>待接入</strong>
        <span>
          <Search size={17} />
          发现博主
        </span>
        <span>
          <UserRound size={17} />
          我的博主
        </span>
        <span>
          <Users size={17} />
          全部博主
        </span>
        <span>
          <Settings2 size={17} />
          采集设置
        </span>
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

export default function Recovery({ route }: { route: string }) {
  const view = views.find((v) => v.route === route) ?? views[0];
  const overview = view.route === '#recovery';
  const issues = view.route === '#recovery/issues';
  const history = view.route === '#recovery/history';
  const { state: s, error, stale, busy, run } = useStation();
  const online = !!s && !stale && !s.offline && Date.now() - s.beat < 4000;
  const locked = !s || stale || busy || s.active;
  const hold = s?.holds[0];
  const jobs = s?.jobs ?? [];
  const rows = issues
    ? jobs.filter((j) => j.fault && !j.done)
    : history
      ? jobs.filter((j) => j.done)
      : jobs;
  const blocked = locked || !online || !!hold || jobs.some((j) => !j.done && !j.reported);
  const done = jobs.filter((j) => j.done).length;
  const review = jobs.filter((j) => j.fault && j.reported).length;
  const balance = hold?.reason === '402';
  return (
    <div className="rc-shell">
      <Navigation active={view.route} />
      <main className="recovery">
        <header>
          <strong>VideoHub Matrix</strong>
          <span>工作站 / {inDesktopWindow() ? '原生调试' : '浏览器预览'}</span>
          <small>
            <FlaskConical size={15} /> 本机隔离 · 模拟采集
          </small>
        </header>
        <div className="rc-title">
          <div>
            <h1>{view.title}</h1>
            <p>WS-01 · {view.hint}</p>
          </div>
          <Button variant="primary" disabled={blocked} onClick={run('collect')}>
            <Plus size={17} />
            新建采集
          </Button>
        </div>
        {stale && (
          <p className="rc-warning" role="alert">
            调试服务不可用，数据可能已过期。请双击桌面上的 Matrix 热加载快捷方式。
          </p>
        )}
        {error && (
          <p className="rc-warning" role="alert">
            {error}
          </p>
        )}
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
            {!s ? '正在连接' : online ? '心跳正常' : '心跳中断'}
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
                    {s ? [s.packets, done, jobs.length - done - review, review][i] : '—'}
                  </b>
                </div>
              ))}
            </div>
            {hold && (
              <div className="rc-warning" role="status">
                <strong>{names[hold.reason] ?? hold.reason}</strong>
                <p>
                  {hold.scope === 'account' ? '账号暂停新增请求' : '仅暂停发现接口'}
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
            <div className="rc-table">
              <Table density="compact">
                <TableHeader>
                  <TableRow>
                    <TableHead>任务编号</TableHead>
                    <TableHead>接口响应</TableHead>
                    <TableHead>本地进度</TableHead>
                    <TableHead>原单状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((j) => (
                    <TableRow key={j.id}>
                      <TableCell>{j.id}</TableCell>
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
                            : j.reported
                              ? '等待核账'
                              : j.sent
                                ? '核验中'
                                : '排队中'}
                        </span>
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
        <footer>
          <CheckCircle2 size={14} /> {s?.beat ? '上次心跳 ' + clock(s.beat) : '等待心跳'} ·
          刷新页面保留本轮数据，关闭调试服务后清空。
        </footer>
      </main>
    </div>
  );
}
