import { ArrowLeft } from 'lucide-react';
import { publisherApi } from '../api/publisher';
import { UpdateProgress, YouTubeUpdateActions } from './YouTubeUpdateActions';
import type { PublisherState } from '../hooks/usePublisher';
import type { SoftwareUpdates } from '../hooks/useSoftwareUpdates';
import { YouTubeEntryLoading } from './YouTubeAccountEntry';
import { YouTubeAuthBrand } from './YouTubeLogin';
import { Button, Notice } from './ui';

export function YouTubeEntryNotice({
  state,
  updates,
  needsAccount,
  busy,
  switchAccount,
}: {
  state: PublisherState;
  updates: SoftwareUpdates;
  needsAccount: boolean;
  busy: boolean;
  switchAccount?: () => void;
}) {
  const work = state.backgroundWork;
  const working = work?.tasks || work?.branding;
  const { status, error, run } = updates;
  const phase = status?.phase;
  const installing =
    updates.action === 'install' || phase === 'preparing' || phase === 'installing';
  const downloading = phase === 'downloading' || phase === 'verifying';
  const failed =
    Boolean(error) || status?.admission === 'failed' || phase === 'failed' || phase === 'cancelled';
  const checking = !status || status.admission === 'pending' || status.admission === 'checking';
  const workActions = working && (
    <div className="yt-auth-switch yt-auth-bg-actions">
      {work?.tasks && (
        <Button disabled={busy} onClick={() => void state.perform(publisherApi.pause)}>
          暂停当前任务
        </Button>
      )}
      {work?.branding && (
        <Button disabled={busy} onClick={() => void state.perform(publisherApi.cancelBranding)}>
          停止频道生成
        </Button>
      )}
    </div>
  );
  if (!needsAccount && checking && !failed && !installing && !downloading) {
    return <YouTubeEntryLoading message="正在进入工作台…">{workActions}</YouTubeEntryLoading>;
  }
  const refresh = async () => {
    const result = await state.perform(publisherApi.refresh);
    if (result.ok && result.value.logged_in) await run('status');
  };
  const title = needsAccount ? '请重新确认账号授权' : '需要更新才能继续';
  const message = needsAccount
    ? '请刷新授权状态，或切换到其他账号。'
    : !status
      ? '暂时无法读取状态，请稍后重试。'
      : error || status.message || '请重试以完成核验。';
  const disabled = busy || installing || updates.busy;
  const feedback = state.error || state.readError;
  return (
    <main
      className="auth-scroll-area yt-auth-main"
      data-mode="access"
      id="youtube-entry-notice"
      tabIndex={-1}
    >
      <div className="yt-auth-content">
        <section
          className="yt-auth-shell yt-auth-access-shell"
          aria-labelledby="youtube-notice-title"
        >
          <YouTubeAuthBrand centered />
          <div className="yt-auth-access-intro">
            <h1 id="youtube-notice-title" className="yt-auth-access-title">
              {title}
            </h1>
            <p className="yt-auth-access-help" role={!needsAccount && failed ? 'alert' : 'status'}>
              {message}
            </p>
            {!needsAccount && status?.target_version && (
              <strong translate="no">
                v{status.current_version} → v{status.target_version}
              </strong>
            )}
            {!needsAccount && downloading && status && <UpdateProgress status={status} />}
          </div>
          {feedback && <Notice tone="error">{feedback}</Notice>}
          {workActions}
          {needsAccount || !status ? (
            <Button
              variant="primary"
              className="yt-auth-submit"
              disabled={disabled}
              onClick={() => void (needsAccount ? refresh() : run('status'))}
            >
              刷新状态
            </Button>
          ) : (
            <YouTubeUpdateActions update={updates} location="required" disabled={busy} />
          )}
          {switchAccount && (
            <div className="yt-auth-switch yt-auth-access-footer">
              <Button
                variant="ghost"
                disabled={busy || installing || working}
                onClick={switchAccount}
              >
                <ArrowLeft size={13} aria-hidden="true" />
                切换账号
              </Button>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
