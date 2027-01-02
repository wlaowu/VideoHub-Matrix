import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CircleX,
  Clock3,
  KeyRound,
  Link2Off,
  LogOut,
  Monitor,
  Radio,
  Layers3,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { ThemePicker } from '../appearance/ThemePicker';
import {
  Button,
  ConfirmationDialog,
  LoadingState,
  Notice,
  PageHeader,
  Surface,
  type StatusTone,
} from '../../components/ui';
import {
  stationLabel,
  type SaveProfile,
  type DeviceAction,
  type DeviceView,
} from '../../api/device';
import { useDevice } from '../../hooks/useDevice';
import { AssignmentList, Summary } from './Assignments';
import { Brand } from '../appearance/Brand';
import { StationLayout } from './Navigation';
import { InitialName, ProfileEditor, ProfileFacts } from './StationProfile';
import { StationArt } from './StationArt';
import { href, usePage } from './routes';
import { useStation } from '../recovery/useStation';
import { CollectionPage } from '../recovery/Recovery';
import './device.css';

type StateCopy = [string, string, StatusTone, DeviceAction?, string?];
const states: Record<DeviceView['phase'], StateCopy> = {
  STARTING: ['正在申请配对', '正在核对安装信息和本机证明。', 'neutral'],
  NAMING: ['确认工作站名称', '管理员将通过这个别名识别本机。', 'neutral'],
  PENDING: [
    '等待管理员核准',
    '请与矩阵管理员当面核对工作站别名和下方六位数字。核准后本机会自动登记。',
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
const stateIcons = {
  STARTING: Clock3,
  NAMING: Monitor,
  PENDING: Clock3,
  CHECKING: Clock3,
  CONNECTED: Monitor,
  OFFLINE: WifiOff,
  LIMITED: Clock3,
  DISABLED: ShieldAlert,
  UNBOUND: Link2Off,
  REJECTED: CircleX,
  EXPIRED: Clock3,
  INVALID: KeyRound,
  LOGOUT_PENDING: Clock3,
  LOGGED_OUT: LogOut,
  CONFLICT: AlertTriangle,
  DENIED: ShieldAlert,
  LOST: KeyRound,
  STORAGE: ShieldAlert,
};

const time = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });

type Props = {
  snapshot: DeviceView;
  busy: boolean;
  send: (action: DeviceAction) => void;
  profile: SaveProfile;
  staleLogout?: boolean;
};

function Enrollment({ snapshot: v, busy, send, profile }: Props) {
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
  const StateIcon = stateIcons[v.phase];
  return (
    <main className="station-enroll" data-density="compact">
      <Surface flush className="station-welcome">
        <Brand variant="logo" />
        {pending ? (
          <StationArt mode="pairing" />
        ) : (
          <div className="station-symbol" data-tone={tone}>
            <StateIcon aria-hidden="true" size={30} />
          </div>
        )}
        <h1>{title}</h1>
        <p role="status">{detail}</p>
        {v.phase === 'NAMING' && <InitialName snapshot={v} busy={busy} profile={profile} />}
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
            <dd>
              <bdi>{stationLabel(v)}</bdi>
            </dd>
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

function SessionExit({ snapshot: v, busy, send }: Pick<Props, 'snapshot' | 'busy' | 'send'>) {
  const [confirm, setConfirm] = useState<string>();
  if (!v.canLogout || (v.phase !== 'CONNECTED' && v.phase !== 'OFFLINE')) return null;
  return (
    <>
      <Button
        density="compact"
        variant="ghost"
        aria-label="退出登录"
        aria-haspopup="dialog"
        title="退出登录"
        disabled={busy}
        onClick={() => setConfirm(v.stamp)}
      >
        <LogOut size={16} aria-hidden />
        <span className="station-exit-label">退出登录</span>
      </Button>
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

export function StationInfo({
  snapshot: v,
  busy,
  profile,
}: Pick<Props, 'snapshot' | 'busy' | 'profile'>) {
  const connected = v.phase === 'CONNECTED';
  return (
    <>
      <Surface flush className="station-details">
        <div className="station-device-title">
          <span>
            <Monitor size={22} aria-hidden />
          </span>
          <h2>
            <bdi>{stationLabel(v)}</bdi>
          </h2>
          <div className="station-appearance">
            <span>界面主题</span>
            <ThemePicker />
          </div>
        </div>
        <ProfileEditor snapshot={v} busy={busy} profile={profile} />
        <dl className="station-identifiers">
          <ProfileFacts snapshot={v} time={time} />
          <div>
            <dt>工作站 ID</dt>
            <dd translate="no">{v.workstationId}</dd>
          </div>
          <div>
            <dt>所属矩阵</dt>
            <dd translate="no">{v.organizationId}</dd>
          </div>
        </dl>
        <dl className="station-facts">
          <div>
            <dt>
              <Activity size={15} aria-hidden />
              最近心跳
            </dt>
            <dd>
              {v.lastHeartbeat ? (
                <time dateTime={v.lastHeartbeat}>{time(v.lastHeartbeat)}</time>
              ) : (
                '暂无记录'
              )}
            </dd>
          </div>
          <div>
            <dt>
              <Radio size={15} aria-hidden />
              分配更新
            </dt>
            <dd>{connected ? (v.events ? '实时提示已连接' : '通过心跳核对') : '等待连接'}</dd>
          </div>
          <div>
            <dt>
              <Layers3 size={15} aria-hidden />
              分配版本
            </dt>
            <dd translate="no">{v.revision}</dd>
          </div>
        </dl>
      </Surface>
      <AssignmentList snapshot={v} info />
    </>
  );
}

const availablePhases = new Set(['CONNECTED', 'CHECKING', 'OFFLINE', 'LIMITED']);
export function hasWorkspace(v: DeviceView) {
  return !!v.workstationId && v.revision !== null && availablePhases.has(v.phase);
}

function Dashboard({ snapshot: v, busy, send, profile, staleLogout }: Props) {
  const page = usePage();
  const [status, detail, tone, action, label] = states[v.phase];
  const connected = v.phase === 'CONNECTED';
  const real = page === 'home' || page === 'mine' || page === 'info';
  const workspace = useStation(v, busy, () => send('retry'), page);
  const title = page === 'home' ? '总工作台' : page === 'mine' ? '我的博主' : '工作站信息';
  const primary =
    action === 'retry' ? (
      <Button
        density="compact"
        variant={page !== 'info' && !v.assignments.length && connected ? 'secondary' : 'primary'}
        busy={busy}
        onClick={() => send(action)}
      >
        <RefreshCw size={15} aria-hidden />
        {label}
      </Button>
    ) : null;
  return (
    <StationLayout
      simulated={workspace.state?.provider === 'mock'}
      page={page}
      deviceName={stationLabel(v)}
      sessionAction={<SessionExit snapshot={v} busy={busy} send={send} />}
      status={status}
      tone={tone}
    >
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
      {page !== 'info' && workspace.error && (
        <Notice tone="warning" announce>
          {workspace.error}
          {real && workspace.online && (
            <Button density="compact" disabled={workspace.busy} onClick={workspace.refresh}>
              刷新采集状态
            </Button>
          )}
        </Notice>
      )}
      {page !== 'info' && workspace.state?.provider === 'disabled' && (
        <Notice tone="warning">采集数据源未启用。请联系管理员配置后刷新。</Notice>
      )}
      {page !== 'info' && workspace.notice && <Notice announce>{workspace.notice}</Notice>}
      {page === 'home' && v.assignments.length > 0 && (
        <Summary snapshot={v} collection={workspace.state} />
      )}
      {page === 'home' || page === 'mine' ? (
        <>
          <AssignmentList key={page} snapshot={v} home={page === 'home'} workspace={workspace} />
        </>
      ) : page === 'info' ? (
        <StationInfo snapshot={v} busy={busy} profile={profile} />
      ) : (
        <CollectionPage workspace={workspace} page={page} key={page} />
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
    <Enrollment key={v.instance} {...props} />
  );
}

export default function Device() {
  const device = useDevice();
  const { snapshot, busy, failed, send } = device;
  if (snapshot)
    return (
      <DeviceStatus
        snapshot={snapshot}
        busy={busy}
        send={send}
        staleLogout={device.staleLogout}
        profile={device.profile}
      />
    );
  return (
    <main className="station-enroll" data-density="compact">
      <Surface className="station-welcome">
        <Brand variant="logo" />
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
