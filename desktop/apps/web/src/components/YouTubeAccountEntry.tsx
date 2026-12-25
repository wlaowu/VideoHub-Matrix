import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { ArrowLeft, Copy, Pause, RefreshCw } from 'lucide-react';
import {
  deviceRecoveryRequired,
  youtubeAccess,
  youtubeAccountError,
  type AccessStatus,
} from '../api/youtubeAccess';
import { publisherApi } from '../api/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import type { AuthMode } from './AuthPage';
import { YouTubeAuthBrand, YouTubeLogin } from './YouTubeLogin';
import { ReviewContacts } from './YouTubeReviewContacts';
import { Button, Notice, Textarea, TextField, Tooltip } from './ui';

const serviceUnavailable = '暂时无法连接账号服务，请稍后重试。';
const setupNote =
  'VideoHub 未配置授权服务。请设置 VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN，然后重新打开客户端。';

const ACCESS_META: Record<
  AccessStatus['access'] | 'background',
  {
    title: string;
    help: string;
    badge?: string;
    tone?: 'ok' | 'warn' | 'danger';
    cardPlaceholder?: string;
  }
> = {
  pending: {
    title: '等待管理员审核',
    help: '审核通过后将自动进入卡密激活页。',
  },
  rejected: {
    title: '审核未通过',
    help: '请联系管理员处理',
  },
  activation: {
    title: '激活工作台',
    help: '',
    badge: '审核已通过',
    tone: 'ok',
    cardPlaceholder: '请输入授权卡密…',
  },
  expired: {
    title: '卡密已到期',
    help: '',
    badge: '授权已到期',
    tone: 'warn',
    cardPlaceholder: '请输入新卡密…',
  },
  disabled: {
    title: '卡密已停用',
    help: '',
    badge: '卡密已停用',
    tone: 'danger',
    cardPlaceholder: '请输入新卡密…',
  },
  other_device: {
    title: '已绑定其他设备',
    help: '请联系管理员解绑原设备',
  },
  active: {
    title: '暂时无法进入工作台',
    help: '',
  },
  background: {
    title: '后台任务正在运行',
    help: '任务暂停或完成后，将自动进入工作台。',
  },
};

function ServiceSetup() {
  const [copy, setCopy] = useState<'idle' | 'copying' | 'copied' | 'manual'>('idle');
  const copyNote = async () => {
    setCopy('copying');
    try {
      await navigator.clipboard.writeText(setupNote);
      setCopy('copied');
    } catch {
      setCopy('manual');
    }
  };
  return (
    <>
      <div className="yt-auth-access-intro">
        <h1 id="youtube-entry-heading" className="yt-auth-access-title">
          未配置授权服务
        </h1>
        <p className="yt-auth-access-help" role={copy === 'copied' ? 'status' : 'alert'}>
          {copy === 'manual' ? (
            '无法自动复制，请手动复制以下说明给管理员。'
          ) : (
            <>
              {copy === 'copied' ? '问题说明已复制，请发给管理员。' : '请联系管理员配置服务地址。'}
              <br />
              配置完成后，请重新打开客户端。
            </>
          )}
        </p>
        {copy === 'manual' && (
          <Textarea
            className="yt-auth-setup-note"
            aria-label="问题说明"
            readOnly
            translate="no"
            rows={3}
            value={setupNote}
            onFocus={(event) => event.currentTarget.select()}
          />
        )}
      </div>
      <Button
        variant="primary"
        className="yt-auth-submit"
        busy={copy === 'copying'}
        busyLabel="正在复制…"
        onClick={() => void copyNote()}
      >
        <Copy size={15} aria-hidden="true" />
        复制问题说明
      </Button>
    </>
  );
}

function PauseBackgroundTasks({ state, disabled }: { state: PublisherState; disabled: boolean }) {
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState('');
  const pause = async () => {
    setError('');
    const result = await state.perform(
      state.backgroundWork?.tasks ? publisherApi.pause : publisherApi.cancelBranding,
      setError,
    );
    // The command can return before the active task has reached its stopping point.
    setRequested(result.ok);
  };
  const waiting = requested && !state.readError;
  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      <Button
        variant="primary"
        className="yt-auth-submit"
        disabled={disabled}
        busy={state.busy || waiting}
        busyLabel={waiting ? '等待任务暂停…' : '正在暂停…'}
        onClick={() => void pause()}
      >
        <Pause size={15} aria-hidden="true" />
        暂停后台任务
      </Button>
    </>
  );
}

export function YouTubeEntryLoading({
  message,
  children,
}: {
  message: string;
  children?: ReactNode;
}) {
  return (
    <main
      className="auth-scroll-area yt-auth-main"
      id="main-content"
      tabIndex={-1}
      data-mode="access"
      data-access="checking"
    >
      <div className="yt-auth-content">
        <div className="yt-auth-shell yt-auth-access-shell">
          <YouTubeAuthBrand centered />
          <div className="yt-auth-sync-stage" role="status" aria-live="polite">
            <div className="yt-auth-sync-track" aria-hidden="true">
              <span className="yt-auth-sync-bar" />
            </div>
            <h1 className="yt-auth-sync-title">{message}</h1>
          </div>
          {children}
        </div>
      </div>
    </main>
  );
}

export function YouTubeAccountEntry({
  state,
  mode,
  onModeChange,
}: {
  state: PublisherState;
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
}) {
  const [repair, setRepair] = useState<'offer' | 'confirm' | 'login'>();
  const [configured, setConfigured] = useState<boolean>();
  const [status, setStatus] = useState<AccessStatus | null>();
  const [statusError, setStatusError] = useState('');
  const [actionError, setActionError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [action, setAction] = useState<'authenticate' | 'activate' | 'logout' | null>(null);
  const writing = useRef(false);
  const attempted = useRef('');
  const cardInput = useRef<HTMLInputElement>(null);
  const previousAccess = useRef<AccessStatus['access'] | undefined>(undefined);
  const [code, setCode] = useState('');
  const [cardInvalid, setCardInvalid] = useState(false);
  const { perform } = state;
  const work = state.backgroundWork;
  const backgroundBusy = work?.tasks === true || work?.branding === true;

  // A focus refresh can return a different account without changing the access state.
  useLayoutEffect(() => {
    setCode('');
    setActionError('');
    setCardInvalid(false);
  }, [status?.email]);

  useEffect(() => {
    setCardInvalid(false);
    if (previousAccess.current === 'pending' && status?.access === 'activation')
      cardInput.current?.focus();
    previousAccess.current = status?.access;
  }, [status?.access]);

  useEffect(() => {
    if (action !== null || repair) return;
    let stopped = false;
    let scheduled: number | undefined;
    let reading = false;
    let last: AccessStatus | null | undefined;
    const valid = () => !stopped && !writing.current;
    const poll = async () => {
      if (!valid() || reading) return;
      window.clearTimeout(scheduled);
      reading = true;
      try {
        if (configured === false) return;
        if (configured === undefined) {
          const available = await youtubeAccess.configured();
          if (valid()) {
            setConfigured(available);
            setStatusError('');
          }
          return;
        }
        if (!last) {
          last = await youtubeAccess.status();
        } else {
          const summary = await youtubeAccess.status(true);
          if (!valid()) return;
          const changed = summary?.access !== last.access || summary?.email !== last.email;
          const contactsChanged =
            summary?.access === 'pending' &&
            (last.access !== 'pending' ||
              summary.review_contacts_revision !== last.review_contacts_revision);
          const codeChanged =
            summary?.access === 'other_device' &&
            last.access === 'other_device' &&
            summary.recovery_code !== last.recovery_code;
          if (changed || contactsChanged || codeChanged) {
            last =
              summary?.access === 'active' || summary?.access === 'pending'
                ? await youtubeAccess.status()
                : summary;
          }
        }
        if (!valid()) return;
        setStatus(last);
        setStatusError('');
      } catch (cause) {
        if (valid()) {
          if (deviceRecoveryRequired(cause)) setRepair('offer');
          setStatusError(youtubeAccountError(cause, serviceUnavailable));
        }
      } finally {
        reading = false;
        if (valid() && last !== null && configured === true) {
          const underReview = last?.access === 'pending' || last?.access === 'rejected';
          scheduled = window.setTimeout(poll, underReview ? 2000 : 10000);
        }
      }
    };
    if (configured === false) return;
    void poll();
    window.addEventListener('focus', poll);
    return () => {
      stopped = true;
      window.clearTimeout(scheduled);
      window.removeEventListener('focus', poll);
    };
  }, [action, configured, refresh, repair]);

  const member = status?.access === 'active' ? status.member_id : '';
  useEffect(() => {
    if (action !== null || !member || state.busy || backgroundBusy || member === attempted.current)
      return;
    attempted.current = member;
    let failure = '';
    void perform(publisherApi.enterYouTubeWorkspace, (message) => {
      failure = message;
    }).then((result) => {
      if (!result.ok) {
        setActionError(failure || '未能进入工作台，请刷新状态后重试。');
        // A suspension can land between the status read and the workspace handoff.
        setRefresh((current) => current + 1);
      }
    });
  }, [action, backgroundBusy, member, perform, state.busy, status]);
  useEffect(() => {
    if (!member) attempted.current = '';
  }, [member]);

  const run = async (kind: NonNullable<typeof action>, task: () => Promise<unknown>) => {
    if (writing.current) return;
    writing.current = true;
    setAction(kind);
    setActionError('');
    try {
      await task();
    } finally {
      writing.current = false;
      setAction(null);
    }
  };

  const activate = (event: FormEvent) => {
    event.preventDefault();
    const card = code.trim();
    if (!card) {
      setCardInvalid(true);
      setActionError('请输入授权卡密。');
      cardInput.current?.focus();
      return;
    }
    setCardInvalid(false);
    void run('activate', async () => {
      await youtubeAccess.activateCard(card);
      setCode('');
      setStatusError('');
      setStatus(undefined);
    }).catch((cause) => setActionError(youtubeAccountError(cause, serviceUnavailable)));
  };

  const switchAccount = () => {
    setCardInvalid(false);
    void run('logout', async () => {
      await youtubeAccess.logout();
      setStatus(null);
      setCode('');
      onModeChange('login');
    }).catch((cause) => setActionError(youtubeAccountError(cause, serviceUnavailable)));
  };

  const refreshStatus = () => {
    if (status?.access === 'active' && state.readError && !actionError) {
      // perform always reads a fresh snapshot after the operation.
      void perform(async () => undefined);
      return;
    }
    // Re-read the grant before retrying a failed handoff. Never retry from stale active data.
    if (status?.access === 'active') setStatus(undefined);
    setCardInvalid(false);
    setActionError('');
    setStatusError('');
    setRefresh((current) => current + 1);
  };

  const recoveryCode =
    status?.access === 'other_device' && !statusError && !action ? status.recovery_code : undefined;
  const recovering = repair === 'login';
  const showLogin = recovering || (!repair && Boolean(configured && status === null));
  const checking = !repair && configured !== false && status === undefined && !statusError;
  const offline = configured !== false && !status && Boolean(statusError);
  const accessError = actionError || statusError || (member && state.readError);
  const waitingForTasks = status?.access === 'active' && backgroundBusy;
  const pauseTasks = backgroundBusy && !waitingForTasks && (
    <div className="yt-auth-switch yt-auth-bg-actions">
      <Button
        disabled={state.busy}
        onClick={() => void perform(work?.tasks ? publisherApi.pause : publisherApi.cancelBranding)}
      >
        暂停后台任务
      </Button>
    </div>
  );
  if (checking || (member && !backgroundBusy && !accessError && !action)) {
    return (
      <YouTubeEntryLoading message={checking ? '正在同步账号状态…' : '正在打开工作台…'}>
        {pauseTasks}
      </YouTubeEntryLoading>
    );
  }
  const canActivate =
    status?.access === 'activation' ||
    status?.access === 'expired' ||
    status?.access === 'disabled';
  const accessState =
    configured === false ? 'unconfigured' : (status?.access ?? (offline ? 'offline' : 'checking'));
  const meta = status ? ACCESS_META[waitingForTasks ? 'background' : status.access] : null;

  return (
    <main
      className="auth-scroll-area yt-auth-main"
      id="main-content"
      tabIndex={-1}
      data-mode={showLogin ? mode : 'access'}
      data-access={showLogin ? undefined : accessState}
    >
      <div className="yt-auth-content">
        <section
          className={`yt-auth-shell${showLogin ? '' : ' yt-auth-access-shell'}`}
          aria-labelledby="youtube-entry-heading"
        >
          {showLogin ? (
            <YouTubeLogin
              mode={mode}
              onModeChange={(next) => {
                if (recovering) {
                  setRepair(undefined);
                  setStatus(undefined);
                }
                onModeChange(next);
              }}
              authenticate={(next, fields) =>
                run('authenticate', async () => {
                  try {
                    if (recovering) await youtubeAccess.recoverLogin(fields.email, fields.password);
                    else if (next === 'login')
                      await youtubeAccess.login(fields.email, fields.password);
                    else await youtubeAccess.register(fields.email, fields.password, fields.code);
                  } catch (cause) {
                    if (!deviceRecoveryRequired(cause)) throw cause;
                    setStatus(undefined);
                    setRepair('offer');
                    return;
                  }
                  setRepair(undefined);
                  setStatusError('');
                  setStatus(undefined);
                  onModeChange('login');
                })
              }
            />
          ) : (
            <>
              <YouTubeAuthBrand centered />

              {configured === false ? (
                <ServiceSetup />
              ) : repair ? (
                <>
                  <div className="yt-auth-access-intro">
                    <h1 id="youtube-entry-heading" className="yt-auth-access-title">
                      {repair === 'confirm' ? '确认恢复本机授权' : '无法核验本机凭据'}
                    </h1>
                    <p role="alert" className="yt-auth-access-help">
                      {repair === 'confirm'
                        ? '重新登录后将保留原文件，尝试找回本机身份。若无法确认原身份，将生成新身份，需管理员核验。'
                        : '请先重试读取。若仍失败，可重新登录恢复本机授权。'}
                    </p>
                  </div>
                  <Button
                    className="yt-auth-submit"
                    variant="primary"
                    disabled={state.busy || backgroundBusy || !!action}
                    onClick={() => {
                      if (repair === 'confirm') {
                        onModeChange('login');
                        setRepair('login');
                      } else setRepair('confirm');
                    }}
                  >
                    {repair === 'confirm' ? '确认并重新登录' : '恢复本机授权'}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      if (repair === 'confirm') setRepair('offer');
                      else {
                        setRepair(undefined);
                        refreshStatus();
                      }
                    }}
                  >
                    {repair === 'confirm' ? '取消' : '重试读取'}
                  </Button>
                </>
              ) : offline ? (
                <>
                  <div className="yt-auth-access-intro">
                    <h1 id="youtube-entry-heading" className="yt-auth-access-title">
                      无法获取账号状态
                    </h1>
                    <p role="alert" className="yt-auth-access-help">
                      {statusError}
                    </p>
                  </div>
                  <Button
                    className="yt-auth-submit"
                    variant="primary"
                    disabled={action !== null || state.busy}
                    onClick={refreshStatus}
                  >
                    <RefreshCw size={15} aria-hidden="true" />
                    重新连接
                  </Button>
                </>
              ) : (
                meta &&
                status && (
                  <>
                    <div className="yt-auth-access-intro">
                      {meta.badge && (
                        <div className="yt-auth-user-capsule" data-tone={meta.tone}>
                          <span className="yt-auth-capsule-dot" aria-hidden="true" />
                          {status.email && (
                            <>
                              <Tooltip content={status.email}>
                                <strong className="yt-auth-capsule-email" translate="no">
                                  {status.email}
                                </strong>
                              </Tooltip>
                              <span className="yt-auth-capsule-sep" aria-hidden="true">
                                ·
                              </span>
                            </>
                          )}
                          <span className="yt-auth-capsule-status">{meta.badge}</span>
                        </div>
                      )}
                      <h1
                        id="youtube-entry-heading"
                        className={canActivate ? 'yt-auth-sr-only' : 'yt-auth-access-title'}
                      >
                        {recoveryCode ? '需要确认本机授权' : meta.title}
                      </h1>
                      {!canActivate && meta.help && (
                        <p role="status" className="yt-auth-access-help">
                          {recoveryCode
                            ? '请将恢复码发给管理员核实身份。确认后，原设备将退出登录。'
                            : meta.help}
                        </p>
                      )}
                      {recoveryCode && (
                        <strong
                          className="yt-device-recovery-code"
                          translate="no"
                          aria-live="polite"
                        >
                          {recoveryCode.match(/.{4}/g)?.join(' ')}
                        </strong>
                      )}
                    </div>

                    {canActivate && (
                      <form
                        className="yt-auth-form yt-auth-card-form"
                        noValidate
                        onInvalidCapture={(event) => event.preventDefault()}
                        onSubmit={activate}
                      >
                        <TextField
                          label="授权卡密"
                          name="card"
                          ref={cardInput}
                          placeholder={meta.cardPlaceholder ?? '请输入授权卡密…'}
                          value={code}
                          required
                          aria-invalid={cardInvalid || undefined}
                          maxLength={256}
                          spellCheck={false}
                          autoComplete="off"
                          disabled={action !== null}
                          onChange={(event) => {
                            setCode(event.target.value);
                            setCardInvalid(false);
                            setActionError('');
                          }}
                        />
                        {(actionError || statusError) && (
                          <Notice tone="error">{actionError || statusError}</Notice>
                        )}
                        <Button
                          type="submit"
                          className="yt-auth-submit"
                          variant="primary"
                          disabled={action !== null}
                          busy={action === 'activate'}
                          busyLabel="激活中…"
                        >
                          立即激活
                        </Button>
                      </form>
                    )}

                    {!canActivate && accessError && <Notice tone="error">{accessError}</Notice>}
                    {waitingForTasks && (
                      <PauseBackgroundTasks
                        key={member + String(work?.tasks)}
                        state={state}
                        disabled={action !== null}
                      />
                    )}

                    {status.access === 'pending' && (
                      <ReviewContacts
                        key={status.email}
                        contacts={status.review_contacts}
                        reload={refreshStatus}
                      />
                    )}

                    {(status.access === 'rejected' ||
                      status.access === 'other_device' ||
                      (status.access === 'active' && accessError) ||
                      (status.access === 'pending' && statusError)) && (
                      <Button
                        variant={waitingForTasks ? 'secondary' : 'primary'}
                        className={waitingForTasks ? undefined : 'yt-auth-submit'}
                        disabled={action !== null || state.busy}
                        onClick={refreshStatus}
                      >
                        刷新状态
                      </Button>
                    )}

                    <div
                      className={`yt-auth-switch yt-auth-access-footer${!canActivate ? ' is-split' : ''}`}
                    >
                      {!canActivate && status.email && (
                        <Tooltip content={status.email}>
                          <span className="yt-auth-pending-email" translate="no">
                            {status.email}
                          </span>
                        </Tooltip>
                      )}
                      {canActivate && statusError && (
                        <Button
                          variant="ghost"
                          disabled={action !== null || state.busy}
                          onClick={refreshStatus}
                        >
                          <RefreshCw size={13} aria-hidden="true" />
                          刷新状态
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        disabled={action !== null || state.busy}
                        onClick={switchAccount}
                      >
                        <ArrowLeft size={12.5} aria-hidden="true" />
                        切换账号
                      </Button>
                    </div>
                  </>
                )
              )}
            </>
          )}
          {pauseTasks}
        </section>
      </div>
    </main>
  );
}
