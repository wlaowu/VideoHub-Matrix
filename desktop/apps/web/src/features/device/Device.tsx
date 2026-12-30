import { Suspense, useEffect, useState } from 'react';
import { ArrowLeft, Clock3, LogOut, Monitor, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react';
import {
  Button,
  ConfirmationDialog,
  LoadingState,
  Notice,
  PageHeader,
  Surface,
  type StatusTone,
} from '../../components/ui';
import type { DeviceAction, DeviceView } from '../../api/device';
import { useDevice } from '../../hooks/useDevice';
import { AssignmentList, Summary } from './Assignments';
import { Brand, StationLayout } from './Navigation';
import { StationArt } from './StationArt';
import { groups, home, href, rehearsal, usePage, type PageId } from './routes';
import './device.css';

const Practice = rehearsal?.page;

type StateCopy = [string, string, StatusTone, DeviceAction?, string?];
const states: Record<DeviceView['phase'], StateCopy> = {
  STARTING: ['正在申请配对', '正在核对安装信息和本机证明。', 'neutral'],
  PENDING: [
    '等待管理员核准',
    '请与矩阵管理员当面核对设备名和下方六位数字。核准后本机会自动登记。',
    'neutral',
    'retry',
    '查询审批结果',
  ],
  CHECKING: ['正在复核', '正在核对本机身份、分配与权限，暂缓新的联网操作。', 'neutral'],
  CONNECTED: [
    '已连接',
    '工作站已通过验证。任务按本机分配执行，联网操作仍须逐次核验。',
    'success',
    'retry',
    '同步分配',
  ],
  OFFLINE: [
    '连接中断',
    '仅保留上次确认的本地进度。恢复连接后将重新核对分配。',
    'warning',
    'retry',
    '立即重连',
  ],
  LIMITED: ['稍后重试', '请求暂时受限，将按服务端指定的时间自动重试。', 'warning'],
  DISABLED: [
    '工作站已禁用',
    '请联系管理员。管理员启用后，请重新核对状态。',
    'error',
    'retry',
    '核对状态',
  ],
  UNBOUND: ['已解绑', '原分配已失效。请重新申请并由管理员核准。', 'warning', 'reapply', '重新申请'],
  REJECTED: [
    '申请被拒绝',
    '请先与管理员核对矩阵及本机信息，再重新申请。',
    'error',
    'reapply',
    '重新申请',
  ],
  EXPIRED: ['申请已到期', '重新申请后，请使用新的核对码。', 'warning', 'reapply', '重新申请'],
  INVALID: [
    '会话已失效',
    '当前会话已停止，确认在本机使用后再登录。',
    'error',
    'signIn',
    '重新登录',
  ],
  LOGOUT_PENDING: [
    '退出待确认',
    '同步已停止。服务端尚未确认退出，请核对连接再试。',
    'warning',
    'logout',
    '重试退出',
  ],
  LOGGED_OUT: [
    '已退出登录',
    '本机已停止同步。登录后将重新核对分配。',
    'neutral',
    'signIn',
    '登录工作站',
  ],
  CONFLICT: [
    '登录冲突',
    '登录已被替换或身份不匹配。请先核对使用中的设备。',
    'error',
    'signIn',
    '重新登录',
  ],
  DENIED: ['访问受限', '请联系管理员核对设备状态及操作权限。', 'warning', 'retry', '核对权限'],
  LOST: [
    '本机证明缺失',
    '原任务不会自动转入新登记。请联系管理员核实设备。',
    'error',
    'reapply',
    '重新申请',
  ],
  STORAGE: [
    '本机证明不可用',
    '请保留原文件，核对 Windows 用户、设备证明及目录权限后重试。',
    'error',
    'retry',
    '重新读取证明',
  ],
};
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });

type Props = {
  snapshot: DeviceView;
  busy: boolean;
  send: (action: DeviceAction) => void;
  staleLogout?: boolean;
};

function Enrollment({ snapshot: v, busy, send }: Props) {
  const pending = v.phase === 'PENDING';
  const state: StateCopy =
    v.phase === 'LOGOUT_PENDING' && !v.canLogout
      ? [
          '退出未确认',
          '原登录已停用，未收到服务端确认。请核对设备后重新登录。',
          'warning',
          'signIn',
          '重新登录',
        ]
      : states[v.phase];
  const [title, detail, tone, action, label] = state;
  const expired = v.expiresAt && Date.parse(v.expiresAt) <= Date.now();
  return (
    <main className="station-enroll" data-density="compact">
      <Surface flush className="station-welcome">
        <Brand />
        {pending ? (
          <StationArt mode="pairing" />
        ) : (
          <div className="station-symbol" data-tone={tone}>
            <ShieldCheck size={32} />
          </div>
        )}
        <h1>{title}</h1>
        <p role="status">{detail}</p>
        {pending && v.expiresAt && (
          <div className="device-code">
            {expired ? (
              '核对码已到期，正在核对状态。'
            ) : (
              <>
                <span>现场核对码</span>
                <strong translate="no">{v.code}</strong>
                <small>有效至 {time(v.expiresAt)}（本机时间）</small>
              </>
            )}
          </div>
        )}
        {pending && (
          <dl className="station-enroll-id">
            <dt>工作站</dt>
            <dd>{v.deviceName}</dd>
            <dt>所属矩阵</dt>
            <dd translate="no">{v.organizationId}</dd>
          </dl>
        )}
        {action && (
          <Button variant="primary" busy={busy} onClick={() => send(action)}>
            {label}
          </Button>
        )}
      </Surface>
    </main>
  );
}

export function StationInfo({ snapshot: v, busy, send }: Props) {
  const [confirm, setConfirm] = useState<string>();
  const connected = v.phase === 'CONNECTED';
  return (
    <>
      <Surface flush className="station-details">
        <div className="station-device-title">
          <span>
            <Monitor size={22} />
          </span>
          <h2>{v.deviceName}</h2>
          {v.canLogout && (connected || v.phase === 'OFFLINE') && (
            <Button density="compact" disabled={busy} onClick={() => setConfirm(v.stamp)}>
              <LogOut size={15} />
              退出登录
            </Button>
          )}
        </div>
        <dl className="station-facts">
          <dt>工作站 ID</dt>
          <dd translate="no">{v.workstationId}</dd>
          <dt>所属矩阵</dt>
          <dd translate="no">{v.organizationId}</dd>
          <dt>最近心跳</dt>
          <dd>{v.lastHeartbeat ? time(v.lastHeartbeat) : '暂无记录'}</dd>
          <dt>分配更新</dt>
          <dd>{connected ? (v.events ? '实时提示已连接' : '通过心跳核对') : '等待连接'}</dd>
          <dt>分配版本</dt>
          <dd translate="no">{v.revision}</dd>
        </dl>
      </Surface>
      <AssignmentList snapshot={v} info />
      {confirm === v.stamp && (
        <ConfirmationDialog
          title="退出本机登录？"
          busy={busy}
          confirmLabel="退出登录"
          confirmVariant="danger"
          cancel={() => setConfirm(undefined)}
          confirm={() => {
            setConfirm(undefined);
            send('logout');
          }}
        >
          本机将停止同步。其他工作站不受影响。
        </ConfirmationDialog>
      )}
    </>
  );
}

const availablePhases = new Set(['CONNECTED', 'CHECKING', 'OFFLINE', 'LIMITED']);
export function hasWorkspace(v: DeviceView) {
  return !!v.workstationId && v.revision !== null && availablePhases.has(v.phase);
}

function SuspendedPage({
  page,
  connected,
  restricted,
}: {
  page: PageId;
  connected: boolean;
  restricted: boolean;
}) {
  const title =
    rehearsal && page === 'practice-mine'
      ? rehearsal.mine
      : (groups.find((g) => g.pages.some((p) => p.id === page))?.pages.find((p) => p.id === page)
          ?.title ?? home.title);
  return (
    <>
      <PageHeader title={title} description={null} compact />
      <Surface className="station-paused">
        {connected ? <Clock3 size={30} /> : <WifiOff size={30} />}
        <h2>
          {!connected
            ? '请先恢复工作站连接'
            : restricted
              ? '采集操作已暂停'
              : page === 'discover'
                ? '搜索博主或导入主页'
                : '当前仅提供本机分配'}
        </h2>
        <p>
          {!connected
            ? '恢复连接并完成复核后再继续。'
            : restricted
              ? '复核完成前，暂不开放采集操作。'
              : page === 'discover'
                ? '工作站自主发现博主，矩阵负责去重和核对归属。当前未连接正式发现服务。'
                : '当前工作站可查看分配给本机的博主。'}
        </p>
        <a href={href('mine')}>
          <ArrowLeft size={15} />
          查看本机分配
        </a>
      </Surface>
    </>
  );
}

function Dashboard({ snapshot: v, busy, send, staleLogout }: Props) {
  const page = usePage();
  const [status, detail, tone, action, label] = states[v.phase];
  const connected = v.phase === 'CONNECTED';
  const real = page === 'home' || page === 'mine' || page === 'info';
  const restricted = !!v.policyUnavailable || v.holds.length > 0 || !v.canLogout;
  const title = page === 'home' ? '总工作台' : page === 'mine' ? '我的博主' : '工作站信息';
  const practiceReady = connected && !restricted && !busy;
  const primary =
    action === 'retry' ? (
      <Button
        density="compact"
        variant={page !== 'info' && !v.assignments.length && connected ? 'secondary' : 'primary'}
        busy={busy}
        onClick={() => send(action)}
      >
        <RefreshCw size={15} />
        {label}
      </Button>
    ) : null;
  return (
    <StationLayout page={page} deviceName={v.deviceName} status={status} tone={tone}>
      {real && <PageHeader title={title} description={null} compact actions={primary} />}
      {staleLogout && (
        <Notice tone="warning" announce>
          工作站状态已更新，本次退出未执行。请核对当前登录状态。
        </Notice>
      )}
      {!connected && (
        <Notice tone="warning" announce>
          {detail}
          {!real && primary}
        </Notice>
      )}
      {v.policyUnavailable && (
        <Notice tone="warning" title="采集策略暂不可用">
          已暂停需要该策略的操作。
          {v.phase === 'CHECKING' ? '工作站正在复核。' : '工作站将自动复核。'}
          {!busy && action === 'retry' && label && (real || !connected) && <>也可选择“{label}”。</>}
        </Notice>
      )}
      {v.holds.length > 0 && (
        <Notice tone="warning" title="操作受限">
          {v.holds.includes('account') ? '账号已暂停新增请求。' : '部分接口已暂停新增请求。'}
          请等待服务端复核。
        </Notice>
      )}
      {page === 'home' && v.assignments.length > 0 && <Summary snapshot={v} />}
      {page === 'home' || page === 'mine' ? (
        <>
          <AssignmentList
            key={page}
            snapshot={v}
            home={page === 'home'}
            practice={!!Practice && practiceReady}
          />
        </>
      ) : page === 'info' ? (
        <StationInfo snapshot={v} busy={busy} send={send} />
      ) : Practice && practiceReady ? (
        <Suspense fallback={<LoadingState label="正在打开页面…" />}>
          <Practice embedded route={'#recovery/' + (page === 'practice-mine' ? 'mine' : page)} />
        </Suspense>
      ) : (
        <SuspendedPage page={page} connected={connected} restricted={restricted || busy} />
      )}
    </StationLayout>
  );
}

export function DeviceStatus(props: Props) {
  const v = props.snapshot;
  const bound = hasWorkspace(v);
  useEffect(() => {
    if (
      !availablePhases.has(v.phase) &&
      v.phase !== 'STARTING' &&
      window.location.hash.startsWith('#station/')
    ) {
      window.history.replaceState(null, '', href('home'));
    }
  }, [v.phase]);
  return bound ? (
    <Dashboard key={[v.instance, v.workstationId, v.organizationId].join('/')} {...props} />
  ) : (
    <Enrollment {...props} />
  );
}

export default function Device() {
  const device = useDevice();
  const { snapshot, busy, failed, send } = device;
  if (snapshot)
    return (
      <DeviceStatus snapshot={snapshot} busy={busy} send={send} staleLogout={device.staleLogout} />
    );
  return (
    <main className="station-enroll" data-density="compact">
      <Surface className="station-welcome">
        <Brand />
        {failed ? (
          <>
            <Notice title="本机后台未连接" tone="error">
              请核对工作站组件及安装配置，再尝试连接。
            </Notice>
            <Button variant="primary" busy={busy} onClick={() => send('retry')}>
              重新连接
            </Button>
          </>
        ) : (
          <LoadingState label="正在连接本机工作站…" />
        )}
      </Surface>
    </main>
  );
}
