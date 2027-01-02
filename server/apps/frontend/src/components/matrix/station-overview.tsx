import { useState } from 'react';
import Link from 'next/link';
import { InsightHeader, useInsights } from './collection-insights';
import {
  Monitor,
  Activity,
  Clock3,
  UsersRound,
  ChevronRight,
  History,
  CheckCircle2,
  ArrowRightLeft,
  MonitorOff,
  ShieldCheck,
  CalendarDays,
  UserRoundCog,
  Clock,
  LibraryBig,
  CircleAlert,
} from 'lucide-react';
import { Select } from '@gitroom/frontend/components/matrix/ui';
import {
  type Snapshot,
  type Log,
  Status,
  active,
  labels,
  elapsed,
  time,
  Paged,
  shortId,
} from './station-data';

type Props = { data: Snapshot };
const count = (data: Snapshot) => ({
  total: data.stations.length,
  online: data.stations.filter((s) => s.online).length,
  queue: data.applications.filter((a) => a.state === 'PENDING').length,
  assigned: data.stations.reduce((n, s) => n + active(s), 0),
});

export function Metrics({ data }: Props) {
  const stats = count(data);
  const facts = [
    { title: '工作站总数', value: stats.total, Icon: Monitor, tone: 'blue' },
    { title: '在线工作站', value: stats.online, Icon: Activity, tone: 'green' },
    { title: '待审批申请', value: stats.queue, Icon: Clock3, tone: 'amber' },
    {
      title: '已分配博主',
      value: stats.assigned,
      Icon: UsersRound,
      tone: 'violet',
    },
  ];
  return (
    <section className="vh-metrics vh-box" aria-label="矩阵状态">
      {facts.map(({ title, value, Icon, tone }) => (
        <div className="vh-fact" key={title}>
          <span className="vh-symbol" data-tone={tone}>
            <Icon size={22} aria-hidden />
          </span>
          <div>
            <p>{title}</p>
            <strong>{value}</strong>
          </div>
        </div>
      ))}
    </section>
  );
}
export function Operations({ data }: Props) {
  const info = useInsights();
  const stats = count(data);
  const offline = data.stations.filter((s) => s.state === 'BOUND' && !s.online).length;
  const released = data.stations.reduce((sum, s) => sum + s.assignments.length - active(s), 0);
  const tasks = [
    {
      name: '待审批工作站',
      value: stats.queue,
      href: '/workstations#requests',
      Icon: ShieldCheck,
      tone: 'amber',
    },
    {
      name: '已释放的博主',
      value: released,
      href: '/creators?status=released',
      Icon: ArrowRightLeft,
      tone: 'blue',
    },
    {
      name: '离线工作站',
      value: offline,
      href: '/workstations?status=offline',
      Icon: MonitorOff,
      tone: 'neutral',
    },
  ];
  const todo = tasks.filter((t) => t.value > 0);
  return (
    <>
      <Metrics data={data} />
      <div className="vh-overview">
        <InsightHeader info={info} overview />
        <div className="vh-box vh-priorities">
          <section className="vh-priority-list">
            <header className="vh-headrow">
              <h2>待处理</h2>
            </header>
            {todo.length ? (
              todo.map(({ name, href, Icon, tone, value }) => (
                <Link key={name} className="vh-todo" href={href}>
                  <span className="vh-symbol" data-tone={tone}>
                    <Icon size={17} aria-hidden />
                  </span>
                  {name}
                  <b>{value}</b>
                  <ChevronRight size={16} aria-hidden />
                </Link>
              ))
            ) : (
              <div className="vh-done">
                <CheckCircle2 size={21} aria-hidden />
                暂无待处理事项
              </div>
            )}
          </section>
          <section className="vh-shortcuts">
            <header className="vh-headrow">
              <h2>常用入口</h2>
            </header>
            <div className="vh-links">
              <Link href="/launches">
                <CalendarDays size={17} aria-hidden />
                发布日历
                <ChevronRight size={15} aria-hidden />
              </Link>
              <Link href="/members">
                <UserRoundCog size={17} aria-hidden />
                成员与频道
                <ChevronRight size={15} aria-hidden />
              </Link>
              <Link href="/creators">
                <UsersRound size={17} aria-hidden />
                博主归属
                <ChevronRight size={15} aria-hidden />
              </Link>
              <Link href="/resources">
                <LibraryBig size={17} aria-hidden />
                作品资源库
                <ChevronRight size={15} aria-hidden />
              </Link>
              <Link href="/collection/issues">
                <CircleAlert size={17} aria-hidden />
                异常原单
                <ChevronRight size={15} aria-hidden />
              </Link>
              <Link href="/events">
                <History size={17} aria-hidden />
                事件记录
                <ChevronRight size={15} aria-hidden />
              </Link>
            </div>
          </section>
        </div>
        <section className="vh-box vh-active-stations">
          <header className="vh-headrow">
            <h2>工作站动态</h2>
            <Link href="/workstations">
              管理工作站 <ChevronRight size={15} aria-hidden />
            </Link>
          </header>
          {stats.total === 0 ? (
            <div className="vh-empty">
              <span className="vh-empty-icon">
                <Monitor size={30} aria-hidden />
              </span>
              <h3>暂无工作站</h3>
              <p>{stats.queue ? '有新的申请等待核准。' : '请在客户端发起首次登记申请。'}</p>
              <Link href="/workstations">
                前往工作站管理 <ChevronRight size={15} aria-hidden />
              </Link>
            </div>
          ) : (
            <div>
              {[...data.stations]
                .sort((a, b) => (b.lastSeenAt || '').localeCompare(a.lastSeenAt || ''))
                .slice(0, 6)
                .map((s) => (
                  <div className="vh-recent" key={s.workstationId}>
                    <div className="vh-name">
                      <span className="vh-symbol" data-tone={s.online ? 'green' : 'neutral'}>
                        <Monitor size={18} aria-hidden />
                      </span>
                      <div>
                        <h3>{s.displayName ?? s.deviceName}</h3>
                        <small>
                          {s.machineName ?? '机器名未知'} · {shortId(s.workstationId)} ·{' '}
                        </small>
                        <small>已分配 {active(s)} 位博主</small>
                      </div>
                    </div>
                    <Status station={s} />
                    <time title={time(s.lastSeenAt)}>{elapsed(s.lastSeenAt, data.serverTime)}</time>
                  </div>
                ))}
            </div>
          )}
        </section>
        <RecentOperations data={data} />
      </div>
    </>
  );
}

function eventName(name: string | null | undefined, id?: string) {
  if (!id) return name ?? null;
  return `${name ?? '历史名称未知'} · ${shortId(id)}`;
}
function RecentOperations({ data }: Props) {
  function describe(item: Log) {
    const name = eventName(item.displayNameSnapshot, item.workstationId);
    const target =
      item.action === 'transfer' ? eventName(item.targetDisplayNameSnapshot, item.targetId) : null;
    if (item.action.startsWith('creator'))
      return `${labels[item.action] ?? '审核博主'} · UID ${item.targetId ?? '未知'}`;
    if (item.action === 'discoverySettings') return labels.discoverySettings;
    switch (item.action) {
      case 'collectionSettings':
        return '已调整共享采集账号的限流设置';
      case 'collectionPause':
        return '已暂停共享账号的新采集请求';
      case 'collectionResume':
        return '已解除手动暂停，新增请求仍需核验';
      case 'approve':
        return name ? '已批准「' + name + '」的登记申请' : '已批准工作站登记申请';
      case 'reject':
        return '已拒绝工作站登记申请';
      case 'release':
        return `${name ?? '工作站'} 已退回博主 UID ${item.targetId ?? '未知'}`;
      case 'transfer':
        return (name || '原工作站') + ' 的任务已转派至 ' + (target || '接收工作站');
      case 'recover':
        return (name || '工作站') + ' 已恢复会话';
      case 'login':
        return (name || '工作站') + ' 已完成登记';
      case 'logout':
        return (name || '工作站') + ' 已退出';
      default:
        return (name || '工作站') + ' 已' + labels[item.action];
    }
  }
  return (
    <section className="vh-box vh-history" aria-label="最近操作">
      <header className="vh-headrow">
        <h2>最近操作</h2>
        <Link href="/events">
          全部事件 <ChevronRight size={15} aria-hidden />
        </Link>
      </header>
      {!data.history.length ? (
        <div className="vh-empty">
          <span className="vh-empty-icon">
            <History size={22} aria-hidden />
          </span>
          <h3>暂无操作记录</h3>
          <p>工作站登记、审批和分配变更会出现在这里。</p>
        </div>
      ) : (
        <ul>
          {data.history.slice(0, 3).map((item) => (
            <li key={item.id}>
              <Clock size={15} aria-hidden />
              <span>{describe(item)}</span>
              <time dateTime={item.createdAt} title={time(item.createdAt)}>
                {new Date(item.createdAt).toLocaleTimeString('zh-CN', {
                  hour12: false,
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function EventLog({ data }: Props) {
  const [selected, setSelected] = useState('');
  const rows = data.history.filter((item) => !selected || item.action === selected);
  function subject(item: Log) {
    if (item.action.startsWith('collection')) return '共享采集账号';
    if (item.action.startsWith('creator')) return `博主 UID ${item.targetId ?? '未知'}`;
    if (item.action === 'discoverySettings') return '发现设置';
    const source = eventName(item.displayNameSnapshot, item.workstationId);
    if (item.action === 'release')
      return `${source ?? '工作站'} · 博主 UID ${item.targetId ?? '未知'}`;
    const target =
      item.action === 'transfer' ? eventName(item.targetDisplayNameSnapshot, item.targetId) : null;
    return [source || '登记申请', target].filter(Boolean).join(' → ');
  }
  return (
    <section className="vh-box">
      <header className="vh-headrow">
        <div className="vh-row">
          <h2>最近 50 条操作记录</h2>
          <a className="vh-more" href="#collection-events">
            查看采集事件
          </a>
        </div>
        <Select
          label=""
          aria-label="事件类型"
          disableForm
          hideErrors
          name="events"
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">全部事件</option>
          {Object.entries(labels).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </Select>
      </header>
      {!rows.length && (
        <div className="vh-empty">
          <span className="vh-empty-icon">
            <History size={24} aria-hidden />
          </span>
          <h3>暂无匹配事件</h3>
          {selected ? (
            <p>请调整事件类型，或选择「全部事件」。</p>
          ) : (
            <p>登记、分配和设置变更后，可在这里查看操作记录。</p>
          )}
        </div>
      )}
      <Paged items={rows} disabled={false} key={selected} label="操作记录分页">
        {(item) => (
          <details className="vh-entry" key={item.id}>
            <summary>
              <span>{time(item.createdAt)}</span>
              <span>{subject(item)}</span>
              <b>{labels[item.action] ?? '操作记录'}</b>
              <span className="vh-more">事件详情</span>
            </summary>
            <div className="vh-detail vh-facts">
              <span>
                操作方 {shortId(item.actorId)}（{item.actorId}）
              </span>
              {item.workstationId && <span>工作站 {item.workstationId}</span>}
              {item.requestId && <span>申请号 {item.requestId}</span>}
              {item.previousDisplayName && <span>原名 {item.previousDisplayName}</span>}
              {item.action === 'release' && <span>退回分配 {item.assignmentId}</span>}
              {item.action === 'transfer' && item.assignmentId && (
                <span>
                  原分配 {item.assignmentId} → 接收站 {item.targetId} · 新分配 {item.replacementId}
                </span>
              )}
            </div>
          </details>
        )}
      </Paged>
    </section>
  );
}
