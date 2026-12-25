import { ArrowRight, ArrowUpFromLine, CircleCheck, Download, Info, RefreshCw } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Popover, PopoverContent, PopoverTrigger } from './ui/primitives/popover';
import type { UpdateStatus } from '../../../../contracts/updates';
import { useDraftRequest } from '../hooks/useDraftNavigation';
import { useSoftwareUpdateContext, type SoftwareUpdates } from '../hooks/useSoftwareUpdates';
import { ConfirmationDialog } from './ConfirmationDialog';
import { Button } from './ui';

function RestartUpdate({
  update,
  disabled,
  className,
}: {
  update: SoftwareUpdates;
  disabled: boolean;
  className?: string;
}) {
  const request = useDraftRequest();
  const [confirm, setConfirm] = useState(false);
  const target = update.status?.target_version;
  const blocked = disabled || update.unsafeRestart || update.busy;
  return (
    <>
      <Button
        className={className}
        variant="primary"
        disabled={blocked}
        title={update.unsafeRestart ? '请先暂停任务并等待当前操作结束。' : undefined}
        onClick={() => setConfirm(true)}
      >
        重启并安装
      </Button>
      {confirm && (
        <ConfirmationDialog
          title="确认重启并安装？"
          busy={false}
          cancel={() => setConfirm(false)}
          confirmDisabled={blocked}
          confirmLabel="确认重启"
          confirm={() => {
            setConfirm(false);
            request(() => void update.run('install'));
          }}
        >
          <p>
            应用将关闭并安装更新{target && <span translate="no"> v{target}</span>}
            。请先保存正在编辑的内容。
          </p>
          {update.unsafeRestart && <p role="alert">请先暂停任务并等待当前操作结束。</p>}
        </ConfirmationDialog>
      )}
    </>
  );
}

export function YouTubeUpdateActions({
  update,
  location,
  disabled = false,
  onCheck,
  showLatest = false,
}: {
  update: SoftwareUpdates;
  location: 'login' | 'settings' | 'required';
  disabled?: boolean;
  onCheck?: () => void;
  showLatest?: boolean;
}) {
  const { status, action, busy, run } = update;
  if (update.disabled) return null;
  const phase = status?.phase;
  const required = location === 'required';
  const login = location === 'login';
  const className = required ? 'yt-auth-submit' : undefined;
  const variant = required ? 'primary' : login ? 'ghost' : 'secondary';
  if (phase === 'ready') {
    return (
      <RestartUpdate
        key={status?.target_version}
        update={update}
        disabled={disabled}
        className={className}
      />
    );
  }
  if (phase === 'downloading' || phase === 'verifying') {
    return (
      <Button
        variant={variant}
        className={className}
        disabled={disabled || action === 'cancel'}
        onClick={() => void run('cancel')}
      >
        取消下载
      </Button>
    );
  }
  if (phase === 'preparing' || phase === 'installing' || phase === 'waiting') return null;
  if (
    phase === 'available' &&
    status?.target_version &&
    status.target_version !== status.current_version &&
    (required || !login || !update.deferred)
  ) {
    return (
      <>
        {!required && !update.deferred && (
          <Button variant="ghost" disabled={disabled || busy} onClick={update.defer}>
            稍后
          </Button>
        )}
        <Button
          variant="primary"
          className={className}
          disabled={disabled || busy}
          onClick={() => void run('download')}
        >
          <Download size={15} aria-hidden="true" />
          下载更新
        </Button>
      </>
    );
  }
  if (phase === 'failed' && status?.error_code === 'update_delta') {
    return (
      <Button
        variant="primary"
        className={className}
        disabled={disabled || busy}
        onClick={() => void run('download')}
      >
        <Download size={15} aria-hidden="true" />
        下载完整包
      </Button>
    );
  }
  const retry = phase === 'failed' || phase === 'cancelled' || !!update.error;
  return (
    <Button
      variant={variant}
      className={className}
      aria-label={showLatest ? '已是最新，重新检查更新' : undefined}
      disabled={disabled || busy}
      busy={phase === 'checking' || action === 'check'}
      busyLabel="正在检查…"
      onClick={() => {
        onCheck?.();
        void run(status ? 'check' : 'status');
      }}
    >
      {showLatest ? (
        '已是最新'
      ) : (
        <>
          <RefreshCw size={15} aria-hidden="true" />
          {!status ? '刷新状态' : retry ? '重试更新' : '检查更新'}
        </>
      )}
    </Button>
  );
}

export function UpdateProgress({ status }: { status: UpdateStatus }) {
  const { downloaded, total } = status;
  return (
    <div className="yt-update-progress">
      <progress
        aria-label="更新包下载进度"
        max={total ?? undefined}
        value={total ? downloaded : undefined}
      />
      <span>
        {total ? Math.min(100, Math.floor((downloaded * 100) / total)) + '%' : '总大小待确认'}
      </span>
    </div>
  );
}

export function LoginVersion({
  disabled,
  openUpdate,
}: {
  disabled: boolean;
  openUpdate: () => void;
}) {
  const update = useSoftwareUpdateContext();
  const panel = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [manual, setManual] = useState(false);
  useLayoutEffect(() => setSlot(document.getElementById('login-version-slot')), []);
  if (!slot || !update || (!update.status && !update.error)) return null;
  const { status, error, deferred } = update;
  const phase = status?.phase;
  const failed = !!error || phase === 'failed' || (!!status?.error_code && phase !== 'cancelled');
  const latest = manual && !update.busy && !failed && phase === 'latest';
  const target =
    !deferred &&
    !update.disabled &&
    (phase === 'available' || phase === 'ready') &&
    status?.target_version;
  const hint = target ? '有新版本 v' + target : '版本与更新';
  return createPortal(
    <Popover>
      <PopoverTrigger
        className="login-version-trigger"
        aria-label="版本与更新"
        aria-description={target ? hint : undefined}
        title={hint}
        data-update={!!target}
      >
        <Info size={14} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        className="login-version-panel"
        aria-label="版本与更新"
        align="end"
        alignOffset={-86}
        sideOffset={6}
        ref={panel}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          panel.current?.focus({ preventScroll: true });
        }}
      >
        <svg className="login-version-orbit" aria-hidden="true" viewBox="0 0 112 66" fill="none">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <path
              key={i}
              d={`M ${3 + i * 8} -4 Q ${30 + i * 5} ${68 - i * 6} 115 ${58 - i * 6}`}
              stroke="currentColor"
              strokeOpacity={0.07 + i * 0.029}
            />
          ))}
          <path
            fill="currentColor"
            d="M76 9Q77 17 84 17Q77 18 76 25Q75 18 68 17Q75 16 76 9M93 25Q94 29 98 30Q94 30 93 35Q92 30 88 30Q92 29 93 25"
          />
        </svg>
        <div className="login-version-identity">
          <span className="login-version-emblem" aria-hidden="true">
            {phase === 'ready' ? (
              <CircleCheck size={20} />
            ) : target ? (
              <ArrowUpFromLine size={20} />
            ) : (
              <Info size={19} />
            )}
          </span>
          <div>
            <strong>
              {target ? (phase === 'ready' ? '更新已就绪' : '发现新版本') : 'VideoHub'}
            </strong>
            <div className="login-version-route" role="status" translate="no">
              {status?.current_version && (
                <>
                  <span className="sr-only">当前版本</span>
                  <span>v{status.current_version}</span>
                </>
              )}
              {target && (
                <>
                  <ArrowRight size={13} aria-hidden="true" />
                  <span className="sr-only">新版本 </span>
                  <b>v{target}</b>
                </>
              )}
            </div>
          </div>
        </div>
        {!update.disabled && (failed || phase === 'cancelled') && (
          <div className="yt-login-update-state" role={failed ? 'alert' : 'status'}>
            {error || status?.message}
          </div>
        )}
        {!update.disabled && (
          <div className="login-version-actions">
            {phase === 'ready' ? (
              <Button variant="primary" disabled={disabled} onClick={openUpdate}>
                查看更新
              </Button>
            ) : (
              <YouTubeUpdateActions
                update={update}
                location="login"
                disabled={disabled}
                showLatest={latest}
                onCheck={() => setManual(true)}
              />
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>,
    slot,
  );
}

// Startup recovery has its own inline controls even if the account cannot be read.
export function LoginUpdate({ disabled }: { disabled: boolean }) {
  const update = useSoftwareUpdateContext();
  const [manual, setManual] = useState(false);
  if (!update || (!update.status && !update.error) || update.disabled) return null;
  const { status, error, deferred } = update;
  const phase = status?.phase;
  const progress = phase === 'downloading' || phase === 'verifying';
  const show =
    !deferred &&
    (manual ||
      progress ||
      ['available', 'ready', 'preparing', 'installing', 'waiting', 'cancelled'].includes(
        phase ?? '',
      ));
  return (
    <div className="yt-login-update">
      <YouTubeUpdateActions
        update={update}
        location="login"
        disabled={disabled}
        onCheck={() => setManual(true)}
      />
      {show && (
        <div
          className="yt-login-update-state"
          role={error || phase === 'failed' ? 'alert' : 'status'}
        >
          {status?.target_version && <strong translate="no">v{status.target_version} </strong>}
          {error || status?.message}
          {progress && status && <UpdateProgress status={status} />}
        </div>
      )}
    </div>
  );
}
