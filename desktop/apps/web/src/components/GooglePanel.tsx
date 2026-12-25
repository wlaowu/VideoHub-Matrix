import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { BookOpen, ExternalLink, Link2, RefreshCw, Youtube } from 'lucide-react';
import type { PublisherSnapshot, ServiceSettings } from '../../../../contracts/publisher';
import { publisherApi } from '../api/publisher';
import { activeBoundChannel, selectedTheater } from '../domain/channel-binding';
import type { GoogleConnectInitial } from '../hooks/useGoogleConnect';
import type { PublisherState } from '../hooks/usePublisher';
import { ChannelAvatar } from './ChannelAvatar';
import { ChannelReferencesDialog } from './ChannelReferencesDialog';
import { ChannelStrategy } from './ChannelStrategy';
import { GoogleAccountActions } from './GoogleAccountActions';
import { PageHeader } from './PageHeader';
import { TaskDeletionDialog } from './TaskDeletionDialog';
import { Button, ConfirmationDialog, Input, Notice, SelectControl, StatusLabel } from './ui';

const GoogleConnectWizard = lazy(() =>
  import('./GoogleConnectWizard').then((module) => ({ default: module.GoogleConnectWizard })),
);
type Account = ServiceSettings['google_accounts'][number];
type Pending = { account: Account; action: 'rename' | 'remove'; trigger: HTMLButtonElement | null };

export function GooglePanel({
  snapshot,
  state,
}: {
  snapshot: PublisherSnapshot;
  state: PublisherState;
}) {
  const [wizard, setWizard] = useState<GoogleConnectInitial | null>(null);
  const [application, setApplication] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [label, setLabel] = useState('');
  const [removingTasks, setRemovingTasks] = useState<string[] | null>(null);
  const [references, setReferences] = useState<HTMLButtonElement | null>(null);
  const identityCard = useRef<HTMLElement>(null);
  const focusIdentity = useRef(false);
  useEffect(() => {
    if (!pending && focusIdentity.current) {
      focusIdentity.current = false;
      identityCard.current?.focus();
    }
  }, [pending]);
  const settings = snapshot.settings;
  if (!settings) return null;
  const youtube = snapshot.account.workspace_provider === 'youtube';
  const bound = activeBoundChannel(settings);
  const reserved = settings.google_accounts.find(
    (account) => account.id === settings.selected_google_account,
  );
  const recoverable = reserved?.channels.length === 1 ? reserved.channels[0] : undefined;
  const channel =
    bound ?? (recoverable?.id === settings.selected_channel ? recoverable : undefined);
  const history = settings.google_accounts.filter(
    (account) => account.id !== reserved?.id || !channel,
  );
  const canBind =
    !settings.selected_google_account &&
    !settings.selected_channel &&
    (!history.length ||
      (settings.google_binding_released &&
        history.every((account) => account.state === 'disconnected')));
  const invalidCandidates = settings.google_accounts.some(
    (account) => account.state === 'connected' && account.channels.length > 1,
  );
  const multipleAccounts =
    settings.google_accounts.filter((account) => account.state === 'connected').length > 1;
  const recoveryHint = invalidCandidates
    ? '本次授权返回了多个候选频道。请重新授权唯一频道，或移除原绑定。'
    : multipleAccounts
      ? '当前有多个已连接账号，请移除多余账号后再继续。'
      : '请重新授权原账号，或移除原绑定后换绑。';
  const authorizing = snapshot.google_authorization?.waiting === true;
  const activeBatch =
    !!snapshot.automation?.preparing ||
    !!(
      snapshot.automation?.batch &&
      !['completed', 'ended'].includes(snapshot.automation.batch.state)
    );
  const working =
    state.backgroundWork?.tasks ||
    state.backgroundWork?.branding ||
    snapshot.active !== null ||
    snapshot.jobs.some((job) => job.state === 'queued');
  const locked = state.busy || working || activeBatch;
  const onboarding = snapshot.workspace_features.includes('google_onboarding_v060');
  const bind = async (account = '', client = application) => {
    state.dismissError();
    if (authorizing || (!account && !client)) {
      setWizard({
        account,
        attemptId: snapshot.google_authorization?.attempt_id ?? null,
        requestId:
          snapshot.google_setup?.state === 'waiting' ? snapshot.google_setup.request_id : null,
      });
      return;
    }
    const result = await state.perform(() =>
      publisherApi.connectGoogle(account, account ? '' : client),
    );
    if (result.ok) setWizard({ account, attemptId: result.value.attempt_id, requestId: null });
  };
  const accountAction = (
    account: Account,
    action: Pending['action'],
    trigger: HTMLButtonElement | null,
  ) => {
    state.dismissError();
    setLabel(account.label);
    setPending({ account, action, trigger });
  };
  const saveAccount = async () => {
    if (!pending) return;
    const result = await state.perform(() =>
      pending.action === 'rename'
        ? publisherApi.renameGoogle(pending.account.id, label)
        : publisherApi.removeGoogle(pending.account.id),
    );
    if (result.ok) {
      focusIdentity.current = pending.action === 'remove';
      setPending(null);
    }
  };
  const retained =
    pending?.action === 'remove'
      ? snapshot.jobs.filter(
          (job) =>
            job.google_account_id === pending.account.id &&
            job.upload_locked &&
            job.stage !== 'complete',
        )
      : [];
  return (
    <section className="channel-panel">
      <PageHeader
        title="发布频道"
        description="频道授权与内容策略 · 管理唯一绑定频道、剧场标题前缀与自动选片规则"
        actions={
          youtube && (
            <>
              <Button
                disabled={state.busy}
                onClick={() => void state.perform(() => publisherApi.openYoutube())}
              >
                <ExternalLink size={15} aria-hidden="true" />
                创建频道
              </Button>
              <Button onClick={(event) => setReferences(event.currentTarget)}>
                <BookOpen size={15} aria-hidden="true" />
                频道参考
              </Button>
            </>
          )
        }
      />
      {!onboarding && <Notice tone="warning">应用后台尚未加载 Google 接入更新。</Notice>}
      {state.error && !pending && !wizard && <Notice tone="error">{state.error}</Notice>}
      <div className="vb-tray channel-identity-tray">
        <section
          ref={identityCard}
          tabIndex={-1}
          className="channel-identity-card"
          aria-label="唯一发布频道"
        >
          {channel && reserved ? (
            <>
              {(multipleAccounts || invalidCandidates) && (
                <p className="channel-authorization" role="status" aria-live="polite">
                  {recoveryHint}
                </p>
              )}
              <div className="channel-identity">
                <ChannelAvatar
                  key={`${reserved.updated_at}:${channel.id}:${channel.thumbnail_url ?? ''}`}
                  channel={channel}
                  label={reserved.label}
                />
                <div className="channel-identity-copy">
                  <div className="channel-identity-heading">
                    <h2>{channel.name}</h2>
                    <StatusLabel tone={bound ? 'success' : 'warning'}>
                      {bound ? '已连接 · 唯一发布频道' : '授权待恢复'}
                    </StatusLabel>
                  </div>
                  <div className="channel-identity-meta">
                    <code translate="no">{channel.id}</code>
                    <span>Google · {reserved.label}</span>
                  </div>
                </div>
              </div>
              <div className="channel-identity-actions">
                <Button
                  disabled={locked || authorizing || !bound}
                  onClick={() => void state.perform(publisherApi.refreshChannels)}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  刷新频道
                </Button>
                <Button
                  disabled={state.busy}
                  onClick={() =>
                    void state.perform(() => publisherApi.openChannelBranding(bound?.id))
                  }
                >
                  <ExternalLink size={15} aria-hidden="true" />
                  打开 YouTube Studio
                </Button>
                <Button
                  variant={bound ? 'secondary' : 'primary'}
                  disabled={locked || authorizing || !onboarding}
                  onClick={() => void bind(reserved.id)}
                >
                  重新授权
                </Button>
                <GoogleAccountActions
                  label={reserved.label}
                  locked={locked || authorizing}
                  onAction={(action, trigger) => accountAction(reserved, action, trigger)}
                />
              </div>
            </>
          ) : (
            <div className="channel-unbound">
              <span className="channel-identity-symbol">
                <Youtube size={24} aria-hidden="true" />
              </span>
              <h2>绑定唯一 YouTube 发布频道</h2>
              <p>绑定后可在此设置内容剧场、发布规则和自动选片条件。</p>
              {!canBind && (
                <p role="status" aria-live="polite">
                  {recoveryHint}
                </p>
              )}
              <div className="channel-identity-actions">
                {canBind && snapshot.google_applications.length > 1 && (
                  <SelectControl
                    aria-label="Google OAuth 应用"
                    value={application}
                    disabled={locked || authorizing}
                    onValueChange={setApplication}
                  >
                    <option value="">选择 Google 应用</option>
                    {snapshot.google_applications.map((item) => (
                      <option key={item.client_id} value={item.client_id}>
                        {item.label}
                      </option>
                    ))}
                  </SelectControl>
                )}
                <Button
                  variant="primary"
                  disabled={locked || authorizing || !onboarding || !canBind}
                  onClick={() => void bind()}
                >
                  <Link2 size={15} aria-hidden="true" />
                  绑定 Google 发布账号
                </Button>
              </div>
            </div>
          )}
          {authorizing && (
            <div className="channel-authorization" role="status" aria-live="polite">
              <span>
                {snapshot.google_authorization?.phase === 'verifying'
                  ? '正在验证频道'
                  : '等待 Google 官方授权'}
              </span>
              <Button
                disabled={state.busy}
                onClick={() =>
                  void state.perform(() =>
                    publisherApi.cancelGoogle(snapshot.google_authorization?.attempt_id),
                  )
                }
              >
                取消授权等待
              </Button>
            </div>
          )}
          {history.length > 0 && (
            <details className="channel-history">
              <summary>历史账号记录（{history.length}）</summary>
              {history.map((account) => (
                <div className="channel-history-row" key={account.id}>
                  <span>{account.label}</span>
                  <div className="channel-identity-actions">
                    <Button
                      disabled={
                        locked ||
                        authorizing ||
                        !onboarding ||
                        (!!reserved && reserved.id !== account.id)
                      }
                      onClick={() => void bind(account.id)}
                    >
                      重新授权原账号
                    </Button>
                    <Button
                      disabled={locked || authorizing}
                      onClick={(event) => accountAction(account, 'remove', event.currentTarget)}
                    >
                      彻底移除记录
                    </Button>
                  </div>
                </div>
              ))}
            </details>
          )}
        </section>
      </div>
      <ChannelStrategy
        key={JSON.stringify([snapshot.account.session_scope, channel?.id])}
        snapshot={snapshot}
        state={state}
        channel={channel}
        connected={!!bound}
        locked={locked || authorizing}
        lockReason={working || activeBatch}
      />
      {youtube && references && (
        <ChannelReferencesDialog
          key={snapshot.account.session_scope}
          theater={selectedTheater(settings) ?? 'zh'}
          trigger={references}
          close={() => setReferences(null)}
        />
      )}
      {wizard && (
        <Suspense fallback={<Notice>正在载入 Google 授权…</Notice>}>
          <GoogleConnectWizard
            snapshot={snapshot}
            state={state}
            initial={wizard}
            onClose={() => setWizard(null)}
          />
        </Suspense>
      )}
      {removingTasks ? (
        <TaskDeletionDialog
          ids={removingTasks}
          state={state}
          cancel={() => setRemovingTasks(null)}
        />
      ) : (
        pending && (
          <ConfirmationDialog
            title={pending.action === 'rename' ? '修改账号备注' : '移除绑定并换绑？'}
            busy={state.busy}
            cancel={() => setPending(null)}
            returnFocus={pending.trigger}
            confirm={() => void saveAccount()}
            initialFocus={pending.action === 'rename' ? 'input' : 'button'}
            confirmVariant={pending.action === 'remove' ? 'danger' : 'primary'}
            confirmLabel={pending.action === 'rename' ? '保存备注' : '移除账号'}
            confirmDisabled={
              locked ||
              (pending.action === 'rename' &&
                (!label.trim() || label.trim() === pending.account.label)) ||
              retained.length > 0
            }
          >
            {pending.action === 'rename' ? (
              <div className="field">
                <label htmlFor="google-label">账号备注（1 至 60 个字）</label>
                <Input
                  id="google-label"
                  value={label}
                  maxLength={60}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </div>
            ) : (
              <p>
                移除「{pending.account.label}」的本机绑定后即可绑定新频道。历史任务仍关联原频道。
              </p>
            )}
            {retained.length > 0 && (
              <>
                <p>还有 {retained.length} 项待核对上传。请先处理相关任务。</p>
                <Button
                  disabled={locked}
                  onClick={() => setRemovingTasks(retained.map((job) => job.id))}
                >
                  处理该账号的待核对任务
                </Button>
              </>
            )}
            {state.error && <Notice tone="error">{state.error}</Notice>}
          </ConfirmationDialog>
        )
      )}
    </section>
  );
}
