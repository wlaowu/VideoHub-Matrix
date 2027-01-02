'use client';
import { useRef, useState, type FormEvent } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { isMatrixAdmin } from '@gitroom/frontend/matrix/web';
import {
  AccessDeniedState,
  Button,
  ConfirmationDialog,
  Input,
  MatrixLoadingState,
  ReadFailure,
} from '@gitroom/frontend/components/matrix/ui';
import { RefreshCw, MonitorUp, ShieldCheck, TriangleAlert, CheckCircle2 } from 'lucide-react';
import {
  diagnostics,
  labels,
  time,
  type Application,
  type Actions,
  type Change,
  type Command,
  type DeskView,
  type Snapshot,
} from './station-data';
import { StationList, Ownership } from './station-list';
import { DiscoveryPanel } from './collection-discovery';
import { CollectionEvents } from './station-events';
import { sourceQuery } from './station-query';
import { Operations, EventLog, Metrics } from './station-overview';
import './stations.css';
import './collection.css';

const api = '/matrix/workstations';
const headings = {
  workstations: '工作站管理',
  overview: '运营总览',
  creators: '博主归属',
  events: '事件记录',
};

export function Workstations({ view = 'workstations' }: { view?: DeskView }) {
  const user = useUser();
  if (!isMatrixAdmin(user))
    return (
      <AccessDeniedState title="无法管理工作站" description="当前账号仅可访问获准的运营页面。" />
    );
  return <Management view={view} />;
}

function Management({ view }: { view: DeskView }) {
  const request = useFetch();
  const { mutate: refresh } = useSWRConfig();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const [confirm, setConfirm] = useState<Change>();
  const { data, error, mutate, isValidating } = useSWR<Snapshot>(
    api,
    async (path: string) => {
      const res = await request(path);
      if (!res.ok) throw new Error('工作站读取失败');
      return res.json();
    },
    {
      // Both routes use the same organization-scoped roster. A new device
      // can finish its challenge between approval and the next page change.
      revalidateOnMount: true,
      dedupingInterval: 0,
      refreshInterval: (snapshot) =>
        snapshot?.stations.some((s) => s.state === 'APPROVED') ? 2500 : 15000,
      refreshWhenHidden: false,
      shouldRetryOnError: false,
    },
  );
  async function send(action: Command, values: Record<string, string>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setFailure('');
    setNotice('');
    try {
      const result = await request(api + '/' + action, {
        method: 'POST',
        body: JSON.stringify(values),
      });
      if (result.ok) setNotice(labels[action] + '已完成。');
      else if (result.status === 409) {
        const error = await result.json().catch(() => null);
        if (error?.code === 'DISPLAY_NAME_TAKEN')
          setFailure(
            action === 'approve'
              ? '名称已存在。请先重命名占用该别名的工作站，再批准原申请；或拒绝申请后让原机换名申请。'
              : '名称已存在，请换一个工作站别名。',
          );
        else if (error?.code === 'PROFILE_REVISION_CONFLICT')
          setFailure('工作站别名已变更，请核对最新名称后重新编辑。');
        else setFailure('申请或归属已变化，请核对最新记录。');
      } else if (action === 'rename' && result.status === 400)
        setFailure('别名须为 1–80 个字符，不可使用空白名称、控制字符或换行。');
      else if (result.status === 429) setFailure('操作过于频繁，请稍后刷新列表。');
      else if (result.status === 403) {
        const refusal = await result.json().catch(() => null);
        setFailure(
          action === 'rename'
            ? '无权修改该工作站，请核对当前矩阵和管理员权限。'
            : action === 'approve' && refusal?.code === 'STATION_DENIED'
            ? '原工作站已禁用，本次批准未生效。'
            : '请核对操作权限和现场核对码。',
        );
      } else setFailure('操作未确认，请刷新核对结果。');
    } catch {
      setFailure('连接中断，请先核对最新记录，避免重复操作。');
    } finally {
      setConfirm(undefined);
      try {
        // Workstation controls should not wait for a slow collection query.
        void refresh(sourceQuery);
        await mutate();
      } catch {
        setFailure('无法核实最新记录，请重新加载。');
      }
      writing.current = false;
      setBusy(false);
    }
  }

  const anchor = useRef<HTMLElement | null>(null);
  if (error)
    return (
      <ReadFailure
        heading={headings[view]}
        description="无法核实权限或连接状态，已隐藏工作站数据。"
        busy={isValidating}
        onRetry={() => void mutate()}
      />
    );
  if (!data) return <MatrixLoadingState heading={headings[view]} label="正在核对工作站…" />;
  const actions: Actions = {
    disabled: busy || !!confirm,
    confirm(change) {
      if (writing.current) return;
      anchor.current = document.activeElement as HTMLElement;
      setFailure('');
      setNotice('');
      setConfirm(change);
    },
  };
  return (
    <>
      <div className="vh-heading">
        <h1>{headings[view]}</h1>
        <div className="vh-row vh-refresh">
          <span className="vh-muted">
            更新于{' '}
            {new Date(data.serverTime).toLocaleTimeString('zh-CN', {
              hour12: false,
            })}
          </span>
          <Button
            type="button"
            secondary
            aria-label="刷新列表"
            aria-busy={isValidating}
            disabled={busy || isValidating || !!confirm}
            onClick={() => {
              setFailure('');
              setNotice('');
              void mutate();
              void refresh(sourceQuery);
            }}
          >
            <RefreshCw
              size={15}
              aria-hidden
              className={isValidating ? 'vh-refreshing' : undefined}
            />
            刷新列表
          </Button>
        </div>
      </div>
      {(notice || failure) && (
        <div className="vh-feedback" data-failed={!!failure} role={failure ? 'alert' : 'status'}>
          {failure ? <TriangleAlert size={17} /> : <CheckCircle2 size={17} />}
          <span>{failure || notice}</span>
          <Button
            variant="quiet"
            onClick={() => {
              setFailure('');
              setNotice('');
            }}
          >
            关闭
          </Button>
        </div>
      )}
      {confirm && (
        <ConfirmationDialog
          returnFocus={anchor.current}
          destructive={
            confirm.action === 'reject' ||
            confirm.action === 'disable' ||
            confirm.action === 'unbind'
          }
          title={`确认${labels[confirm.action]}？`}
          description={confirm.summary}
          confirmLabel={`确认${labels[confirm.action]}`}
          busy={busy}
          onCancel={() => setConfirm(undefined)}
          onConfirm={() => void send(confirm.action, confirm.data)}
        />
      )}
      <div className="vh-flow" inert={!!confirm}>
        {view === 'workstations' && (
          <>
            <Metrics data={data} />
            <Applications data={data} {...actions} send={send} />
            <StationList data={data} {...actions} />
          </>
        )}
        {view === 'overview' && <Operations data={data} />}
        {view === 'creators' && (
          <>
            <Ownership data={data} {...actions} />
            <DiscoveryPanel stations={data.stations} />
          </>
        )}
        {view === 'events' && (
          <>
            <EventLog data={data} />
            <CollectionEvents stations={data.stations} />
          </>
        )}
      </div>
    </>
  );
}

function Applications({
  data,
  disabled,
  confirm,
  send,
}: Actions & {
  data: Snapshot;
  send: (action: Command, values: Record<string, string>) => Promise<void>;
}) {
  const queue = data.applications;
  const available = queue.filter((a) => a.state !== 'DISABLED').length;
  if (!queue.length) return null;
  function review(application: Application, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (application.state === 'DISABLED') return;
    const code = String(new FormData(event.currentTarget).get('code'));
    event.currentTarget.reset();
    void send('approve', { requestId: application.requestId, code });
  }
  return (
    <section className="vh-box vh-requests" id="requests">
      <header className="vh-headrow">
        <h2>
          待审批申请<span className="vh-count">{available}</span>
        </h2>
        {available > 0 && (
          <span className="vh-muted">
            <ShieldCheck size={16} />
            核对原机上的六位数字，批准后由原机完成登记
          </span>
        )}
        {queue.length > available && (
          <span className="vh-muted">禁用阻断 {queue.length - available}</span>
        )}
      </header>
      {queue.map((a) => (
        <article key={a.requestId} aria-label={'待批 ' + a.deviceName} className="vh-application">
          <div className="vh-name">
            <span className="vh-symbol" data-tone="amber">
              <MonitorUp size={19} />
            </span>
            <div>
              <h3>{a.displayName ?? a.deviceName}</h3>
              <p className="vh-muted">{diagnostics(a)}</p>
              <details>
                <summary>申请详情</summary>
                <p>申请号 {a.requestId}</p>
                <p>申请时间 {time(a.createdAt)}</p>
                <p>申请时名称 {a.deviceName}</p>
                {a.previousWorkstationId && <p>原工作站 {a.previousWorkstationId}</p>}
              </details>
              {a.lastDisabledAt && <p className="vh-muted">最近禁用 {time(a.lastDisabledAt)}</p>}
            </div>
          </div>
          <time dateTime={a.expiresAt} title={time(a.expiresAt)}>
            {time(a.expiresAt)} 到期
          </time>
          <form method="post" onSubmit={(e) => review(a, e)}>
            {a.state === 'DISABLED' ? (
              <p role="status">原工作站已禁用，解禁后才能审批。</p>
            ) : (
              <>
                <div>
                  <Input
                    label=""
                    aria-label="现场核对码"
                    name="code"
                    placeholder="六位现场码"
                    type="text"
                    autoComplete="off"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    minLength={6}
                    maxLength={6}
                    required
                    disableForm
                    removeError
                    disabled={disabled}
                  />
                </div>
                <Button type="submit" disabled={disabled}>
                  批准
                </Button>
              </>
            )}
            <Button
              type="button"
              secondary
              disabled={disabled}
              onClick={() =>
                confirm({
                  action: 'reject',
                  data: { requestId: a.requestId },
                  summary:
                    '拒绝 ' + a.deviceName + ' 的申请 ' + a.requestId + ' 后，原机须重新申请。',
                })
              }
            >
              拒绝
            </Button>
          </form>
        </article>
      ))}
    </section>
  );
}
