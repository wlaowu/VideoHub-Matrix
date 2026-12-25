import { ArrowRight, Check, ShieldCheck } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { UpdateAction, UpdateStatus } from '../../../../contracts/updates';
import appIcon from '../../../../crates/desktop-shell/icons/source.svg';
import { bytes } from '../domain/update-size';
import type { SoftwareUpdates } from '../hooks/useSoftwareUpdates';
import { VideoHubWordmark } from './BrandLockup';
import { YouTubeUpdateActions } from './YouTubeUpdateActions';
import { Button } from './ui';
import '../styles/login-update.css';

const phaseTitles: Partial<Record<UpdateStatus['phase'], string>> = {
  failed: '更新未完成',
  installing: '正在安装更新',
  preparing: '正在准备重启',
  ready: '更新已就绪',
  verifying: '正在校验更新包',
  downloading: '正在更新 VideoHub',
  waiting: '等待安全更新',
};

export type DismissedUpdate = Pick<UpdateStatus, 'phase' | 'target_version'>;

export function shouldShowLoginUpdate(
  status: UpdateStatus,
  action: UpdateAction | null,
  later: DismissedUpdate | null,
  lastAction: UpdateAction | null,
) {
  const { phase, target_version } = status;
  return (
    (action === 'download' && phase !== 'failed' && phase !== 'cancelled') ||
    action === 'install' ||
    ['downloading', 'verifying', 'preparing', 'installing', 'waiting'].includes(phase) ||
    ((phase === 'ready' ||
      (phase === 'failed' &&
        (!!status.total || lastAction === 'download' || lastAction === 'install'))) &&
      (later?.phase !== phase || later.target_version !== target_version))
  );
}

function UpdateArtwork({ ready }: { ready: boolean }) {
  const id = useId().replaceAll(':', '');
  return (
    <div className="login-update-art" aria-hidden="true">
      <svg viewBox="0 0 360 116" fill="none">
        <defs>
          <linearGradient id={id}>
            <stop stopColor="#389dff" stopOpacity="0" />
            <stop offset=".28" stopColor="#389dff" />
            <stop offset=".68" stopColor="#5054ff" />
            <stop offset="1" stopColor="#5054ff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g stroke={`url(#${id})`}>
          <path d="M0 12C90 12 99 76 180 76S282 9 360 9" opacity=".28" />
          <path d="M0 97C83 97 104 31 180 31S277 97 360 97" opacity=".28" />
          <path d="M0 56Q49 43 94 65T180 80T270 41T360 35" strokeWidth="35" opacity=".16" />
          <path
            d="M0 56Q49 43 94 65T180 80T270 41T360 35"
            strokeWidth="31"
            strokeDasharray="1 27"
            opacity=".34"
          />
          {[-14, 14].map((y) => (
            <path
              key={y}
              transform={`translate(0 ${y})`}
              d="M0 56Q49 43 94 65T180 80T270 41T360 35"
              strokeWidth="3"
              strokeDasharray="4 4"
              opacity=".5"
            />
          ))}
        </g>
        <path
          fill="#478bfa"
          d="M111 14q0 7 7 7-7 0-7 7 0-7-7-7 7 0 7-7Zm163 65q0 6 6 6-6 0-6 6 0-6-6-6 6 0 6-6Z"
        />
        <circle cx="245" cy="20" r="2.5" fill="#73baff" />
        <circle cx="74" cy="92" r="2" fill="#618bff" />
      </svg>
      <img src={appIcon} width="72" height="72" alt="" draggable={false} />
      {ready && <Check size={24} strokeWidth={3} />}
    </div>
  );
}

// A native stall notice may persist until verification even as new bytes arrive.
function useStallNotice(status: UpdateStatus) {
  const warned = status.phase === 'downloading' && status.message.includes('等待网络恢复');
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  useEffect(() => {
    if (!warned || pausedAt === null) {
      setPausedAt(warned ? status.downloaded : null);
    } else if (pausedAt !== status.downloaded) {
      const timer = window.setTimeout(() => setPausedAt(status.downloaded), 60_000);
      return () => window.clearTimeout(timer);
    }
  }, [warned, pausedAt, status.downloaded]);
  return warned && status.downloaded === pausedAt;
}

function remaining(seconds: number) {
  if (seconds < 60) return seconds + ' 秒';
  const rest = seconds % 60;
  return Math.floor(seconds / 60) + ' 分钟' + (rest ? ' ' + rest + ' 秒' : '');
}

export function LoginUpdatePage({
  update,
  status,
  onLater,
}: {
  update: SoftwareUpdates;
  status: UpdateStatus;
  onLater: (value: DismissedUpdate) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);
  const {
    phase,
    current_version,
    target_version,
    downloaded,
    total,
    bytes_per_second,
    remaining_seconds,
  } = status;
  const installing = update.action === 'install' || phase === 'preparing' || phase === 'installing';
  const ready = phase === 'ready' && !installing;
  const verifying = phase === 'verifying';
  const downloading = phase === 'downloading';
  const error = update.error || ((status.error_code || phase === 'failed') && status.message);
  const waiting = useStallNotice(status);
  const failed = phase === 'failed';
  const title =
    phaseTitles[update.action === 'install' && phase === 'ready' ? 'preparing' : phase] ??
    '正在准备下载';
  const percent =
    total && downloading ? Math.min(100, Math.floor((downloaded * 100) / total)) : null;
  const canCancel = !failed && !installing && !ready && !verifying && phase !== 'waiting';
  return (
    <div className="login-update-page">
      <UpdateArtwork ready={ready} />
      <h1 id="youtube-entry-heading" ref={heading} tabIndex={-1} aria-live="polite">
        {downloading ? (
          <>
            正在更新{' '}
            <span className="yt-auth-brand-wordmark" translate="no">
              <VideoHubWordmark />
              VideoHub
            </span>
          </>
        ) : (
          title
        )}
      </h1>
      <div className="login-update-versions" translate="no">
        <span>v{current_version}</span>
        {target_version && target_version !== current_version && (
          <>
            <ArrowRight size={15} strokeWidth={1.6} aria-label="升级至" />
            <strong>v{target_version}</strong>
          </>
        )}
      </div>
      <div className="login-update-transfer">
        {failed ? null : ready ? (
          <div className="login-update-verified">
            <ShieldCheck size={17} aria-hidden="true" />
            更新包已通过安全校验
          </div>
        ) : (
          <>
            {downloading && (
              <div className="login-update-amount">
                <strong>{percent !== null ? percent + '%' : bytes(downloaded)}</strong>
                <span>{total ? bytes(downloaded) + ' / ' + bytes(total) : '总大小待确认'}</span>
              </div>
            )}
            <progress
              aria-label={canCancel ? '更新包下载进度' : title}
              max={downloading && total ? total : undefined}
              value={percent === null ? undefined : downloaded}
            />
          </>
        )}
        {error ? (
          <p role="alert">{error}</p>
        ) : ready ? (
          <p>
            {update.unsafeRestart
              ? '请先暂停任务并等待当前操作结束。'
              : '重启 VideoHub 即可完成更新。'}
          </p>
        ) : phase === 'preparing' ? (
          <p role="status">{status.message || '正在核对任务、备份数据并准备安全重启…'}</p>
        ) : installing ? (
          <p role="status">请保持应用开启，等待安装程序启动。</p>
        ) : waiting || verifying || phase === 'waiting' ? (
          <p role="status">{status.message}</p>
        ) : downloading && !!bytes_per_second ? (
          <p className="login-update-speed">
            <span>{bytes(bytes_per_second)}/s</span>
            {remaining_seconds !== null && remaining_seconds > 0 && (
              <span>预计剩余 {remaining(remaining_seconds)}</span>
            )}
          </p>
        ) : (
          <p>
            {downloading
              ? (!total && status.message) || (downloaded ? '正在计算剩余时间…' : '等待传输数据…')
              : '正在获取更新包信息…'}
          </p>
        )}
      </div>
      {installing && (
        <p className="login-update-safety">
          <ShieldCheck size={15} aria-hidden="true" />
          请勿关闭应用或关机
        </p>
      )}
      <div className="login-update-actions">
        {(failed || ready) && (
          <>
            <Button
              variant="ghost"
              onClick={() => onLater({ phase, target_version })}
              disabled={ready && update.busy}
            >
              {failed ? '返回登录' : '稍后安装'}
            </Button>
            <YouTubeUpdateActions location="login" update={update} />
          </>
        )}
        {canCancel && (
          <Button
            variant="secondary"
            busy={update.action === 'cancel'}
            busyLabel="正在取消…"
            onClick={() => void update.run('cancel')}
          >
            取消下载
          </Button>
        )}
      </div>
    </div>
  );
}
