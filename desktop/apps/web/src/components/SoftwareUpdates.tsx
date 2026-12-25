import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Download,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { UpdateStatus } from '../../../../contracts/updates';
import { useEffect, useState } from 'react';
import { bytes } from '../domain/update-size';
import { loadAppVersion } from '../api/settings';
import { useSoftwareUpdateContext } from '../hooks/useSoftwareUpdates';
import { useDraftRequest } from '../hooks/useDraftNavigation';
import { BrandLoadingMark } from './BrandLockup';
import { DiagnosticsSettings } from './DiagnosticsSettings';
import { YouTubeUpdateActions } from './YouTubeUpdateActions';
import { Button } from './ui';
import '../styles/software-updates.css';

const phaseTitles: Record<UpdateStatus['phase'], string> = {
  development: '源码管理的开发版本',
  idle: '准备检查版本',
  checking: '正在核验版本',
  latest: '版本核验完成',
  available: '发现可用更新',
  waiting: '等待安全更新',
  downloading: '正在下载更新',
  verifying: '正在验证更新包',
  ready: '更新已就绪',
  preparing: '正在准备安装',
  installing: '正在安装更新',
  updated: '更新已完成',
  failed: '本次核验未完成',
  cancelled: '下载已取消',
};

function checkedAt(value: number | null | undefined) {
  if (!value) return '尚未完成核验';
  const date = new Date(value * 1000);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('zh-CN', { hour12: false })
    : '核验时间暂不可用';
}

type NoteBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] };

function UpdateReleaseNotes({ notes, mandatory }: { notes: string; mandatory: boolean }) {
  const blocks: NoteBlock[] = [];
  for (const line of notes.split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    const heading = /^#{1,6}\s+(.+)$/.exec(text);
    if (heading) {
      blocks.push({ kind: 'heading', text: heading[1] });
      continue;
    }
    const item = /^(\d+[.)]|[-*+])\s+(.+)$/.exec(text);
    if (item) {
      const ordered = /^\d/.test(item[1]);
      const previous = blocks.at(-1);
      if (previous?.kind === 'list' && previous.ordered === ordered) previous.items.push(item[2]);
      else blocks.push({ kind: 'list', ordered, items: [item[2]] });
      continue;
    }
    blocks.push({ kind: 'paragraph', text });
  }
  const Heading = mandatory ? 'h2' : 'h3';
  return blocks.map((block, index) => {
    if (block.kind === 'heading') return <Heading key={index}>{block.text}</Heading>;
    if (block.kind === 'paragraph') return <p key={index}>{block.text}</p>;
    const List = block.ordered ? 'ol' : 'ul';
    return (
      <List key={index}>
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>{item}</li>
        ))}
      </List>
    );
  });
}

export function SoftwareUpdatePanel({ mandatory = false }: { mandatory?: boolean }) {
  const update = useSoftwareUpdateContext();
  const request = useDraftRequest();
  if (!update) return null;
  const { status, error, busy, run } = update;
  const phase = status?.phase;
  const Heading = mandatory ? 'h1' : 'h3';
  const downloading = phase === 'downloading' || phase === 'verifying';
  const ready = phase === 'ready';
  const checking = !status || phase === 'checking';
  const failed = Boolean(error) || phase === 'failed';
  const staleLatest = mandatory && phase === 'latest' && status?.admission !== 'allowed';
  const hasTarget = Boolean(
    status?.target_version && status.target_version !== status.current_version,
  );
  const active = checking || downloading || phase === 'preparing' || phase === 'installing';
  const tone = failed ? 'error' : ready || phase === 'latest' ? 'success' : 'neutral';
  const StatusIcon = failed
    ? CircleAlert
    : staleLatest
      ? RefreshCw
      : active
        ? LoaderCircle
        : ready || phase === 'latest'
          ? CircleCheck
          : Download;
  const execute = () => {
    request(() => void run('install'));
  };
  return (
    <section
      className={`software-update${mandatory ? ' is-required' : ''}`}
      aria-label="软件更新"
      data-phase={phase ?? 'checking'}
    >
      <div className="software-update-heading">
        <div>
          <span className="software-update-heading-icon">
            <ShieldCheck size={20} aria-hidden="true" />
          </span>
          <Heading>软件更新</Heading>
        </div>
        {mandatory ? (
          <span>保持版本最新，继续你的创作。</span>
        ) : (
          status?.last_checked !== null &&
          status?.last_checked !== undefined && (
            <span>最近核验 {checkedAt(status.last_checked)}</span>
          )
        )}
      </div>
      <div className="software-update-body">
        <div className="software-update-status" data-tone={staleLatest ? 'neutral' : tone}>
          <span className="software-update-status-icon">
            <StatusIcon
              size={24}
              className={active && !failed ? 'ui-spin' : undefined}
              aria-hidden="true"
            />
          </span>
          <div>
            <strong>
              {failed
                ? phaseTitles.failed
                : staleLatest
                  ? '等待在线核验'
                  : phaseTitles[phase ?? 'checking']}
            </strong>
            <p role={failed ? 'alert' : 'status'}>
              {staleLatest && !error ? '上次版本结果：' : ''}
              {error || status?.message || '正在读取更新状态…'}
            </p>
          </div>
        </div>
        {(mandatory || hasTarget) && (
          <dl className="software-update-versions">
            <div>
              <dt>当前版本</dt>
              <dd className="ui-technical-text" translate="no">
                {status?.current_version ?? '读取中…'}
              </dd>
            </div>
            {status?.target_version && status.target_version !== status.current_version && (
              <div>
                <dt>可用版本</dt>
                <dd className="ui-technical-text" translate="no">
                  {status.target_version}
                </dd>
              </div>
            )}
            {mandatory && (
              <div className="software-update-checked">
                <dt>最近成功核验</dt>
                <dd>{checkedAt(status?.last_checked)}</dd>
              </div>
            )}
          </dl>
        )}
        {status && downloading && (
          <div className="software-update-progress">
            <progress
              max={status.total ?? undefined}
              value={status.total ? status.downloaded : undefined}
              aria-label="更新包下载进度"
            />
            <span>
              {bytes(status.downloaded)}
              {status.total ? ` / ${bytes(status.total)}` : ' · 总大小待确认'}
            </span>
            <span>
              {status.bytes_per_second ? `${bytes(status.bytes_per_second)}/s` : '等待传输数据'}
            </span>
            {status.remaining_seconds !== null && !!status.bytes_per_second && (
              <span>预计剩余 {Math.ceil(status.remaining_seconds / 60)} 分钟</span>
            )}
          </div>
        )}
        {status?.notes && (
          <details className="software-update-release-notes">
            <summary>
              <span>查看更新说明</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div
              className="software-update-notes"
              tabIndex={0}
              role="region"
              aria-label="更新说明正文"
            >
              <UpdateReleaseNotes notes={status.notes} mandatory={mandatory} />
            </div>
          </details>
        )}
      </div>
      <div className="software-update-footer">
        <p className="hint">
          {ready || downloading || phase === 'preparing' || phase === 'installing'
            ? '安装前核对任务并备份资料，重启后重新核验版本。'
            : mandatory
              ? '通过在线核验后，将自动进入工作台。'
              : '更新包通过校验后，可选择重启并安装。'}
        </p>
        <div className="software-update-actions">
          {(!mandatory || !ready) && (
            <Button
              variant={mandatory ? 'primary' : 'secondary'}
              disabled={busy || downloading || phase === 'preparing' || phase === 'development'}
              busy={phase === 'checking'}
              busyLabel="正在检查…"
              onClick={() => void run('check')}
            >
              <RefreshCw size={15} aria-hidden="true" />
              {phase === 'failed' || phase === 'cancelled' ? '重试更新' : '检查更新'}
            </Button>
          )}
          {downloading && !mandatory && (
            <Button variant="ghost" onClick={() => void run('cancel')}>
              取消下载
            </Button>
          )}
          {ready && (
            <Button variant="primary" disabled={busy} busy={busy} onClick={execute}>
              重启并安装
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

export function ApplicationUpdateCard({ youtube }: { youtube: boolean }) {
  const update = useSoftwareUpdateContext();
  const request = useDraftRequest();
  const [version, setVersion] = useState<string>();
  const [versionFailed, setVersionFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void loadAppVersion().then(
      (value) => {
        if (active) setVersion(value);
      },
      () => {
        if (active) setVersionFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);
  const status = update?.status;
  const phase = status?.phase ?? 'checking';
  const channelDisabled = youtube && update?.disabled;
  const hotReload = import.meta.env.DEV && channelDisabled;
  const failed = Boolean(update?.error) || phase === 'failed';
  const title = phaseTitles[failed ? 'failed' : phase];
  const message = update?.error || status?.message;
  const downloading = phase === 'downloading' || phase === 'verifying';
  const ready = phase === 'ready';
  const target = status?.target_version !== status?.current_version ? status?.target_version : null;
  return (
    <section
      id="software-update"
      className="ui-card application-about-card"
      aria-label="软件更新"
      data-phase={phase}
    >
      <div className="settings-update-summary">
        <BrandLoadingMark active={false} />
        <div className="settings-update-copy">
          <div className="settings-update-title">
            <h2>版本与客服诊断</h2>
            {version ? (
              <span className="settings-version ui-technical-text" translate="no">
                v{version}
              </span>
            ) : versionFailed ? (
              <>
                <span role="alert">版本暂不可用</span>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setVersionFailed(false);
                    setAttempt((value) => value + 1);
                  }}
                >
                  重试读取版本
                </Button>
              </>
            ) : (
              <span role="status">正在读取…</span>
            )}
            {target && (
              <strong className="settings-update-target" translate="no">
                可用更新 v{target}
              </strong>
            )}
          </div>
          <p
            id={hotReload ? 'hot-reload-update-note' : undefined}
            className="settings-update-status"
            role={failed ? 'alert' : 'status'}
          >
            {hotReload ? (
              '热加载开发版 · 界面修改自动生效，在线升级仅限正式版'
            ) : channelDisabled ? (
              '当前版本未启用在线更新'
            ) : (
              <>
                <strong>{title}</strong>
                {message && message.replace(/。$/, '') !== title && <> · {message}</>}
                {status?.last_checked != null && <> · 最近核验 {checkedAt(status.last_checked)}</>}
              </>
            )}
          </p>
        </div>
      </div>
      {update && (!channelDisabled || hotReload) && (
        <div className="form-actions settings-actions settings-update-actions">
          {hotReload ? (
            <Button variant="secondary" disabled aria-describedby="hot-reload-update-note">
              <RefreshCw size={15} aria-hidden="true" />
              检查更新
            </Button>
          ) : youtube ? (
            <YouTubeUpdateActions update={update} location="settings" />
          ) : ready ? (
            <Button
              variant="primary"
              busy={update.busy}
              onClick={() => request(() => void update.run('install'))}
            >
              重启并安装
            </Button>
          ) : downloading ? (
            <Button onClick={() => void update.run('cancel')}>取消下载</Button>
          ) : (
            <Button
              disabled={
                update.busy ||
                phase === 'preparing' ||
                phase === 'installing' ||
                phase === 'development'
              }
              busy={phase === 'checking'}
              busyLabel="正在检查…"
              onClick={() => void update.run('check')}
            >
              <RefreshCw size={15} aria-hidden="true" />
              {failed || phase === 'cancelled' ? '重试更新' : '检查更新'}
            </Button>
          )}
        </div>
      )}
      <DiagnosticsSettings />
      {status && (downloading || status.notes) && (
        <div className="settings-update-details settings-update-tray">
          {downloading && (
            <div className="software-update-progress">
              <progress
                max={status.total ?? undefined}
                value={status.total ? status.downloaded : undefined}
                aria-label="更新包下载进度"
              />
              <span>
                {bytes(status.downloaded)}
                {status.total ? ` / ${bytes(status.total)}` : ' · 总大小待确认'}
              </span>
              <span>
                {status.bytes_per_second ? `${bytes(status.bytes_per_second)}/s` : '等待传输数据'}
              </span>
              {status.remaining_seconds !== null && !!status.bytes_per_second && (
                <span>预计剩余 {Math.ceil(status.remaining_seconds / 60)} 分钟</span>
              )}
            </div>
          )}
          {status.notes && (
            <details className="software-update-release-notes">
              <summary>
                <span>查看更新说明</span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div
                className="software-update-notes"
                tabIndex={0}
                role="region"
                aria-label="更新说明正文"
              >
                <UpdateReleaseNotes notes={status.notes} mandatory={false} />
              </div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
