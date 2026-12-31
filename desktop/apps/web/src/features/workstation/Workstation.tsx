import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Cable, ListVideo, Plus, Power, RefreshCw } from 'lucide-react';
import { episodeLimits } from '../../../../../contracts/workstation';
import {
  Button,
  ConfirmationDialog,
  EmptyState,
  LoadingState,
  NumberInput,
  Notice,
  PageHeader,
  StatusLabel,
  Surface,
} from '../../components/ui';
import { useWorkstation } from '../../hooks/useWorkstation';
import { TaskTable } from './TaskTable';
import logo from '../../../../../crates/desktop-shell/icons/source.svg';
import { ThemePicker } from '../appearance/ThemePicker';
import './workstation.css';

export default function Workstation() {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <WorkstationView />
    </QueryClientProvider>
  );
}

function WorkstationView() {
  const {
    tasks,
    instanceId,
    receipt,
    recovered,
    retryTotal,
    startBlocked,
    acknowledge,
    online,
    stopped,
    connecting,
    error,
    pending,
    start,
    toggle,
    reconnect,
    shutdown,
  } = useWorkstation();
  const [total, setTotal] = useState('60');
  const disabled = !online || !!pending;
  return (
    <div className="workstation" data-density="compact">
      <header className="workstation-bar">
        <div className="workstation-width">
          <div className="workstation-brand" translate="no">
            <img src={logo} width={32} height={32} alt="" />
            <span>VideoHub Matrix</span>
          </div>
          {online && (
            <span role="status">
              <StatusLabel tone="success">后台已连接</StatusLabel>
            </span>
          )}
          <ThemePicker />
          {online && <ExitButton key={instanceId} busy={!!pending} shutdown={shutdown} />}
        </div>
      </header>
      <main className="workstation-width">
        <PageHeader
          title="工作站验证"
          description="本机模拟分集处理，不读取素材或调用付费服务。关闭窗口后继续运行。"
          actions={
            <form
              className="job-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!disabled && !startBlocked) start(retryTotal ?? Number(total));
              }}
            >
              <label htmlFor="episodes">模拟集数</label>
              <div className="job-count">
                <NumberInput
                  density="compact"
                  id="episodes"
                  name="episodes"
                  aria-label="模拟集数"
                  inputMode="numeric"
                  min={episodeLimits.min}
                  max={episodeLimits.max}
                  required
                  step={1}
                  disabled={pending?.type === 'start' || retryTotal !== undefined}
                  value={retryTotal === undefined ? total : String(retryTotal)}
                  onValueChange={setTotal}
                />
              </div>
              <Button
                type="submit"
                variant="primary"
                disabled={disabled || startBlocked}
                busy={pending?.type === 'start'}
                busyLabel="正在创建…"
              >
                <Plus size={15} aria-hidden="true" />
                {retryTotal !== undefined ? '重试原任务' : '开始模拟'}
              </Button>
            </form>
          }
        />
        {online && error && (
          <Notice tone="warning" announce>
            {error}
          </Notice>
        )}
        {!online &&
          (connecting ? (
            <LoadingState
              centered
              label={tasks?.length ? '正在连接，以下为上次连接的记录…' : '正在连接本机后台…'}
            />
          ) : (
            <Surface className="job-connection" aria-label="后台连接">
              <Cable size={22} aria-hidden="true" />
              <div role="status">
                <h2>{stopped ? '后台已退出' : '后台未连接'}</h2>
                <p>
                  {stopped ? '进度已保留，重新连接后可继续验证。' : error}
                  {tasks?.length ? ' 以下为上次连接的记录。' : null}
                </p>
              </div>
              <Button density="compact" onClick={reconnect}>
                <RefreshCw size={15} aria-hidden="true" />
                重新连接
              </Button>
            </Surface>
          ))}
        {online && retryTotal !== undefined && !pending && !error && (
          <Notice tone="warning" announce>
            尚未查到上次提交的 {retryTotal} 集任务。重试会沿用原任务编号。
          </Notice>
        )}
        {online && recovered && (
          <Notice tone="success" announce>
            已核对上次提交的 {recovered.total} 集任务，编号{' '}
            <span translate="no">{recovered.id}</span> 已登记，无需重复提交。
            <Button variant="ghost" onClick={acknowledge}>
              知道了
            </Button>
          </Notice>
        )}
        {tasks?.length ? (
          <TaskTable
            key={`${instanceId}-${receipt?.id}`}
            initialTaskId={receipt?.id}
            tasks={tasks}
            disabled={disabled}
            stale={!online}
            toggle={toggle}
          />
        ) : (
          online && (
            <Surface>
              <EmptyState
                icon={<ListVideo aria-hidden="true" />}
                title="还没有模拟任务"
                description={`设置 ${episodeLimits.min}–${episodeLimits.max} 集，点击“开始模拟”即可查看进度、暂停或继续任务。`}
              />
            </Surface>
          )
        )}
      </main>
    </div>
  );
}

// Mount only while connected. A new connection must not inherit an old confirmation.
function ExitButton({ busy, shutdown }: { busy: boolean; shutdown: () => void }) {
  const [confirmExit, setConfirmExit] = useState(false);
  return (
    <>
      <Button
        density="compact"
        variant="ghost"
        disabled={busy}
        onClick={() => setConfirmExit(true)}
      >
        <Power size={15} aria-hidden="true" />
        退出后台
      </Button>
      {confirmExit && (
        <ConfirmationDialog
          title="退出本机后台？"
          busy={busy}
          confirmLabel="退出后台"
          confirmVariant="danger"
          cancel={() => setConfirmExit(false)}
          confirm={() => {
            setConfirmExit(false);
            shutdown();
          }}
        >
          退出后所有模拟任务停止推进，进度会保留。只想关闭界面时，请直接关闭窗口。
        </ConfirmationDialog>
      )}
    </>
  );
}
