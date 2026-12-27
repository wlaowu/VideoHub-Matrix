'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  CheckCheck,
  CircleAlert,
  Clock3,
  History,
  Monitor,
  PanelTop,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { Button, Table } from '@gitroom/frontend/components/matrix/ui';
import styles from './recovery.module.css';

type Job = { id: string; done: number; reported: number; fault: string | null; sent: number };
type Snapshot = {
  beat: number;
  offline: boolean;
  active: boolean;
  packets: number;
  jobs: Job[];
  events: { at: number; label: string }[];
  holds: { scope: string; reason: string; until: string | null }[];
};
const clock = (time: number) => new Date(time).toLocaleTimeString('zh-CN', { hour12: false });
const jobState = (j: Job) => (j.done ? '已完成' : j.reported && j.fault ? '待核账' : '处理中');
const reasons: Record<string, string> = {
  '402': '账号余额不足',
  '403': '发现接口权限受限',
  '429': '发现接口限流',
};

function useSnapshot() {
  const [data, setData] = useState<Snapshot>();
  const [stale, setStale] = useState(false);
  const [warning, setWarning] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const writing = useRef(false);
  async function refresh(action?: 'balance' | 'restore') {
    if (writing.current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (action) {
      writing.current = true;
      setBusy(true);
      setWarning('');
    }
    try {
      const result = await fetch('/api/workstation' + (action ? '?action=' + action : ''), {
        method: action ? 'POST' : 'GET',
        cache: 'no-store',
        headers: { 'x-matrix-csrf': '1' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      });
      if (!result.ok) throw Error();
      const value = await result.json();
      if (!controller.signal.aborted) {
        setData(value);
        setStale(false);
      }
    } catch {
      if (!controller.signal.aborted) {
        if (action) setWarning('操作未确认，请核对原单和最新限制。');
        else setStale(true);
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (action) {
        writing.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!request.current) void refresh();
    }, 1500);
    return () => {
      clearInterval(timer);
      request.current?.abort();
    };
  }, []);
  return { data, stale, busy, warning, refresh };
}

export default function RecoveryConsole() {
  const { data, stale, busy, warning, refresh } = useSnapshot();
  const [filter, setFilter] = useState('全部');
  const jobs = data?.jobs ?? [];
  const rows = jobs.filter((j) => filter === '全部' || jobState(j) === filter);
  const online = data && !data.offline && Date.now() - data.beat < 4500;
  const hold = data?.holds[0];
  const metrics = [
    { title: '接口请求', icon: ArrowDownToLine, n: data?.packets },
    { title: '已完成', icon: CheckCheck, n: jobs.filter((j) => j.done).length },
    { title: '处理中', icon: Clock3, n: jobs.filter((j) => jobState(j) === '处理中').length },
    { title: '待核账', icon: CircleAlert, n: jobs.filter((j) => jobState(j) === '待核账').length },
  ];
  return (
    <main data-matrix-theme="emerald" className={styles.shell}>
      <header className={styles.header}>
        <div>
          <PanelTop size={24} />
          <b>VideoHub Matrix</b>
          <span>运营管理台</span>
          <small>开发环境 · 模拟采集</small>
        </div>
      </header>
      <div className={styles.content}>
        <div className={styles.heading}>
          <div>
            <h1>工作站与采集</h1>
            <p>查看工作站上报进度，按服务端限制处理异常。</p>
          </div>
          <Button secondary disabled={busy} onClick={() => void refresh()}>
            <RefreshCw size={15} />
            刷新状态
          </Button>
        </div>
        {(warning || stale) && (
          <p className={styles.alert} role="alert">
            {stale ? '调试服务未连接，当前数据可能已过期。请检查本机服务。' : warning}
          </p>
        )}
        <section className={styles.strip} aria-label="采集概况">
          {metrics.map((m) => (
            <div key={m.title}>
              <m.icon size={19} />
              <span>{m.title}</span>
              <strong>{data ? m.n : '—'}</strong>
            </div>
          ))}
        </section>
        <div className={styles.grid}>
          <section className={styles.panel}>
            <div className={styles.heading}>
              <h2>
                采集原单 <small>{rows.length} 条</small>
              </h2>
              <div className={styles.filters}>
                {['全部', '处理中', '待核账', '已完成'].map((name) => (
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
                  <tr key={j.id}>
                    <td>
                      <b>{j.id}</b>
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
          <aside>
            <section className={styles.panel}>
              <h2>
                <Monitor size={19} />
                WS-01{' '}
                <span
                  role="status"
                  className={styles.tag}
                  data-state={online && !stale ? '已完成' : '处理中'}
                >
                  {stale ? '状态未知' : !data ? '正在连接' : online ? '心跳正常' : '心跳中断'}
                </span>
              </h2>
              <p>最近心跳　{data?.beat ? clock(data.beat) : '—'}</p>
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
                        disabled={stale || data?.active || busy || !online}
                        onClick={() => void refresh(hold.reason === '402' ? 'balance' : 'restore')}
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
                <p>待核账原单保留证据，恢复后不重复发送。</p>
              </div>
            </section>
            <section className={styles.panel}>
              <h2>
                <History size={18} />
                最近事件
              </h2>
              <ol className={styles.events}>
                {data?.events.slice(0, 8).map((event, i) => (
                  <li key={i}>
                    <time>{clock(event.at)}</time>
                    {event.label}
                  </li>
                ))}
              </ol>
            </section>
          </aside>
        </div>
        <footer>
          <Activity size={15} /> 自动同步 · 只连接本机隔离环境
        </footer>
      </div>
    </main>
  );
}
