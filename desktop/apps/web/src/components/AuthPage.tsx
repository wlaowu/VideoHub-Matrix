import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  CircleAlert,
  CircleCheck,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  Mail,
  Monitor,
} from 'lucide-react';
import { publisherApi } from '../api/publisher';
import { nativeAvailable } from '../api/settings';
import { LoginUpdate } from './YouTubeUpdateActions';
import { openLogDirectory } from '../api/diagnostics';
import type { OperationResult, PublisherState } from '../hooks/usePublisher';
import { usePageVisibility } from '../hooks/usePageVisibility';
import { Button, Input } from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';
import { BrandLoadingMark, BrandLockup } from './BrandLockup';
import { LicenseRecoveryDialog } from './LicenseRecoveryDialog';
import { YouTubeAccountEntry } from './YouTubeAccountEntry';

export type AuthMode = 'login' | 'register' | 'reset';
type FieldName = 'email' | 'password' | 'code';
type AuthAction = AuthMode | 'verification' | 'restore' | 'clear';
export function AuthPage({
  state,
  mode,
  onModeChange,
}: {
  state: PublisherState;
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [visible, setVisible] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [logError, setLogError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [pendingAction, setPendingAction] = useState<AuthAction | null>(null);
  const pageVisible = usePageVisibility();
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const wasBusy = useRef(state.busy);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousMode = useRef(mode);
  const account = state.snapshot?.account;
  const work = state.backgroundWork;
  const backgroundBusy = work?.tasks === true || work?.branding === true;
  const accountReady = Boolean(account);
  const hasSavedSession = account?.has_saved_session === true;
  const starting = !account;
  const previousSavedSession = useRef(hasSavedSession);
  const feedbackError = state.error || (hasSavedSession ? state.readError : '');
  const actionMessages: Record<AuthAction, string> = {
    login: '正在验证账号，请稍候。',
    register: '正在创建你的工作台账号…',
    reset: '正在更新登录密码…',
    verification: '正在发送邮箱验证码…',
    restore: '正在恢复本机登录…',
    clear: '正在清除本机登录…',
  };
  const runAction = async <T,>(
    action: AuthAction,
    operation: () => Promise<T>,
  ): Promise<OperationResult<T>> => {
    setPendingAction(action);
    try {
      return await state.perform(operation);
    } finally {
      setPendingAction(null);
    }
  };
  useLayoutEffect(() => {
    // Complete mode-change focus before another input can receive the user's focus.
    if (previousMode.current !== mode) heading.current?.focus();
    previousMode.current = mode;
  }, [mode]);
  useLayoutEffect(() => {
    if (previousSavedSession.current && !hasSavedSession && !state.busy)
      emailInput.current?.focus();
    if (hasSavedSession || !state.busy) previousSavedSession.current = hasSavedSession;
  }, [hasSavedSession, state.busy]);
  useEffect(() => {
    if (feedbackError && wasBusy.current) feedback.current?.focus();
    wasBusy.current = state.busy;
  }, [feedbackError, state.busy]);
  useEffect(() => {
    if (!accountReady || hasSavedSession || (!state.error && !notice)) return;
    const timer = window.setTimeout(() => {
      if (document.activeElement === feedback.current) passwordInput.current?.focus();
      state.dismissError();
      setNotice('');
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [accountReady, hasSavedSession, state.error, notice, state.dismissError]);
  const clearFeedback = () => {
    state.dismissError();
    setNotice('');
  };
  const editField = (field: FieldName) => {
    clearFeedback();
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
  };
  const getEmailError = () => {
    if (!email.trim()) return '请输入邮箱地址。';
    if (emailInput.current?.validity.typeMismatch) return '请输入正确的邮箱地址。';
    return undefined;
  };
  const changeMode = (next: AuthMode) => {
    clearFeedback();
    setFieldErrors({});
    onModeChange(next);
    setPassword('');
    setCode('');
    setVisible(false);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (state.busy || backgroundBusy) return;
    clearFeedback();
    const errors = {
      email: getEmailError(),
      password: password ? undefined : mode === 'reset' ? '请输入新密码。' : '请输入密码。',
      code: mode !== 'login' && !code.trim() ? '请输入邮箱验证码。' : undefined,
    };
    setFieldErrors(errors);
    if (errors.email || errors.password || errors.code) {
      (errors.email ? emailInput : errors.password ? passwordInput : codeInput).current?.focus();
      return;
    }
    const result = await runAction(mode, () =>
      mode === 'login'
        ? publisherApi.login(email.trim(), password)
        : mode === 'register'
          ? publisherApi.register(email.trim(), password, code)
          : publisherApi.reset(email.trim(), password, code),
    );
    setPassword('');
    setCode('');
    setVisible(false);
    if (result.ok && mode !== 'login') {
      setNotice(mode === 'register' ? '注册完成，请登录。' : '密码已更新，请重新登录。');
      onModeChange('login');
    }
  };
  const sendVerification = async () => {
    if (state.busy || backgroundBusy) return;
    clearFeedback();
    const error = getEmailError();
    setFieldErrors((current) => ({ ...current, email: error }));
    if (error) {
      emailInput.current?.focus();
      return;
    }
    const result = await runAction('verification', () =>
      publisherApi.verification(email.trim(), mode === 'reset' ? 'password_reset' : 'register'),
    );
    if (result.ok) setNotice('验证码已发送，请查看邮箱。');
  };
  const feedbackContent =
    state.busy && pendingAction ? (
      <p className={hasSavedSession ? 'sr-only' : 'auth-pending-feedback'} role="status">
        {actionMessages[pendingAction]}
      </p>
    ) : (
      (feedbackError || notice) && (
        <p
          ref={feedback}
          tabIndex={-1}
          role={feedbackError ? 'alert' : 'status'}
          className={`auth-feedback ${feedbackError ? 'is-error' : 'is-success'}`}
        >
          {feedbackError ? (
            <CircleAlert size={17} aria-hidden="true" />
          ) : (
            <CircleCheck size={17} aria-hidden="true" />
          )}
          <span>{feedbackError || notice}</span>
        </p>
      )
    );
  if (account?.workspace_provider === 'youtube') {
    return <YouTubeAccountEntry state={state} mode={mode} onModeChange={onModeChange} />;
  }
  return (
    <main className="auth-scroll-area" id="main-content" tabIndex={-1}>
      <div className={`auth-content${starting ? ' auth-content-pending' : ''}`}>
        <div className={starting ? 'auth-loading-shell' : 'auth-form-shell'}>
          {starting ? (
            <section
              className="auth-loading"
              data-state={state.error ? 'error' : nativeAvailable ? 'loading' : 'preview'}
              data-visible={pageVisible}
              aria-busy={nativeAvailable && !state.error}
            >
              <div className="auth-loading-stage">
                <BrandLockup
                  className="auth-loading-brand"
                  loading={nativeAvailable && !state.error}
                  tagline=""
                />
                <div className="auth-loading-status">
                  <h1
                    ref={heading}
                    tabIndex={-1}
                    className={!state.error && nativeAvailable ? 'sr-only' : undefined}
                  >
                    {state.readFormatError
                      ? '暂时无法读取工作区'
                      : state.error
                        ? '暂时无法读取账号'
                        : nativeAvailable
                          ? '正在准备登录'
                          : '请使用桌面应用'}
                  </h1>
                  <p ref={feedback} tabIndex={-1} role={state.error ? 'alert' : 'status'}>
                    {state.error ? (
                      <CircleAlert size={18} aria-hidden="true" />
                    ) : !nativeAvailable ? (
                      <Monitor size={18} aria-hidden="true" />
                    ) : null}
                    <span>
                      {logError ||
                        state.error ||
                        (nativeAvailable
                          ? '正在读取本机登录信息…'
                          : '请打开桌面应用登录，浏览器预览不连接本地账号。')}
                    </span>
                  </p>
                  {!state.error && !nativeAvailable && (
                    <p className="auth-loading-hint">使用桌面快捷方式打开 VideoHub。</p>
                  )}
                </div>
              </div>
              {nativeAvailable && <LoginUpdate disabled={state.busy} />}
              <footer className="auth-loading-footer" data-actions={Boolean(state.error)}>
                <div className="auth-session-identity">
                  {backgroundBusy ? (
                    <Button
                      disabled={state.busy}
                      onClick={() =>
                        void state.perform(
                          work?.tasks ? publisherApi.pause : publisherApi.cancelBranding,
                        )
                      }
                    >
                      {work?.tasks ? '暂停后台任务' : '停止频道图片生成'}
                    </Button>
                  ) : state.error && nativeAvailable ? (
                    <Button
                      onClick={() => {
                        setLogError('');
                        void openLogDirectory().catch(() =>
                          setLogError('无法打开日志目录，请检查本机文件权限。'),
                        );
                      }}
                    >
                      打开日志目录
                    </Button>
                  ) : (
                    <>
                      <Monitor size={18} aria-hidden="true" />
                      <div>
                        <strong>{nativeAvailable ? '本机登录' : '浏览器预览'}</strong>
                        <span>{nativeAvailable ? '当前设备' : '桌面应用可读取账号'}</span>
                      </div>
                    </>
                  )}
                </div>
                {state.error && (
                  <Button
                    variant="primary"
                    className="auth-read-retry"
                    busy={state.busy}
                    busyLabel="正在重新读取…"
                    onClick={() => {
                      setLogError('');
                      void state.perform(async () => undefined);
                    }}
                  >
                    重试读取
                  </Button>
                )}
                {!state.error && (
                  <span className="auth-loading-context">
                    {nativeAvailable ? '读取中' : '桌面应用专用'}
                  </span>
                )}
              </footer>
            </section>
          ) : (
            <>
              <div className="auth-heading">
                <div className="auth-brand-emblem">
                  <BrandLoadingMark active={false} />
                </div>
                <h1
                  ref={heading}
                  tabIndex={-1}
                  className="auth-mode-heading"
                  aria-label={!hasSavedSession && mode === 'login' ? '登录 VideoHub' : undefined}
                >
                  {hasSavedSession
                    ? '继续本机登录'
                    : { login: '登录工作台', register: '创建账号', reset: '找回密码' }[mode]}
                </h1>
                <p>
                  {hasSavedSession
                    ? '已保存此设备的登录信息。'
                    : {
                        login: '继续你的视频创作与发布。',
                        register: '使用邮箱创建工作台账号。',
                        reset: '验证邮箱后，设置新的登录密码。',
                      }[mode]}
                </p>
              </div>
              {backgroundBusy && (
                <section className="saved-session" aria-label="后台任务控制">
                  <p role="status">
                    登录已失效，后台仍有任务。请先停止并等待结束，再重新登录或关闭窗口。
                  </p>
                  <div className="auth-session-actions">
                    {work?.tasks && (
                      <Button
                        disabled={state.busy}
                        onClick={() => void state.perform(publisherApi.pause)}
                      >
                        暂停后台任务
                      </Button>
                    )}
                    {work?.branding && (
                      <Button
                        disabled={state.busy}
                        onClick={() => void state.perform(publisherApi.cancelBranding)}
                      >
                        停止频道图片生成
                      </Button>
                    )}
                  </div>
                </section>
              )}
              {hasSavedSession ? (
                <section
                  className="auth-session-recovery"
                  aria-label="本机登录"
                  aria-busy={state.busy}
                >
                  <div className="auth-feedback-slot auth-recovery-feedback">{feedbackContent}</div>
                  <div className="auth-recovery-actions">
                    <Button
                      variant="primary"
                      className="auth-submit"
                      disabled={state.busy || backgroundBusy}
                      busy={state.busy && pendingAction === 'restore'}
                      busyLabel="正在恢复…"
                      onClick={() => void runAction('restore', publisherApi.refresh)}
                    >
                      恢复本机登录
                      <ArrowRight size={17} aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      className="auth-clear-login"
                      disabled={state.busy || backgroundBusy}
                      busy={state.busy && pendingAction === 'clear'}
                      busyLabel="正在清除…"
                      onClick={() => {
                        changeMode('login');
                        void runAction('clear', publisherApi.logout);
                      }}
                    >
                      清除本机登录
                    </Button>
                  </div>
                </section>
              ) : (
                <form
                  className="auth-form"
                  noValidate
                  onInvalidCapture={(event) => event.preventDefault()}
                  aria-busy={state.busy}
                  onSubmit={(event) => void submit(event)}
                >
                  <fieldset disabled={state.busy || backgroundBusy}>
                    <legend className="sr-only">
                      {
                        { login: '软件账号登录', register: '创建软件账号', reset: '重设登录密码' }[
                          mode
                        ]
                      }
                    </legend>
                    <div className="field">
                      <label htmlFor="auth-email">邮箱</label>
                      <div className="auth-input-control">
                        <Mail className="auth-field-icon" size={18} aria-hidden="true" />
                        <Input
                          ref={emailInput}
                          id="auth-email"
                          type="email"
                          autoComplete="username"
                          required
                          aria-invalid={Boolean(fieldErrors.email) || undefined}
                          aria-describedby={fieldErrors.email ? 'auth-email-error' : undefined}
                          value={email}
                          placeholder="请输入邮箱地址…"
                          onChange={(event) => {
                            setEmail(event.target.value);
                            editField('email');
                          }}
                          name="email"
                          spellCheck={false}
                          autoCapitalize="none"
                        />
                      </div>
                      {fieldErrors.email && (
                        <p className="auth-field-error" id="auth-email-error" role="alert">
                          {fieldErrors.email}
                        </p>
                      )}
                    </div>
                    <div className="field">
                      <div className="auth-label-row">
                        <label htmlFor="auth-password">
                          {mode === 'reset' ? '新密码' : '密码'}
                        </label>
                        {mode === 'login' && (
                          <PrimitiveButton
                            className="link-button"
                            type="button"
                            onClick={() => changeMode('reset')}
                          >
                            忘记密码？
                          </PrimitiveButton>
                        )}
                      </div>
                      <div className="auth-input-control password-control">
                        <LockKeyhole className="auth-field-icon" size={18} aria-hidden="true" />
                        <Input
                          ref={passwordInput}
                          id="auth-password"
                          type={visible ? 'text' : 'password'}
                          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                          required
                          aria-invalid={Boolean(fieldErrors.password) || undefined}
                          aria-describedby={
                            fieldErrors.password ? 'auth-password-error' : undefined
                          }
                          value={password}
                          placeholder={mode === 'reset' ? '设置新的登录密码…' : '请输入密码…'}
                          onChange={(event) => {
                            setPassword(event.target.value);
                            editField('password');
                          }}
                          name="password"
                          spellCheck={false}
                        />
                        <PrimitiveButton
                          type="button"
                          aria-label={visible ? '隐藏密码' : '显示密码'}
                          aria-pressed={visible}
                          onClick={() => setVisible(!visible)}
                        >
                          {visible ? (
                            <EyeOff size={18} aria-hidden="true" />
                          ) : (
                            <Eye size={18} aria-hidden="true" />
                          )}
                        </PrimitiveButton>
                      </div>
                      {fieldErrors.password && (
                        <p className="auth-field-error" id="auth-password-error" role="alert">
                          {fieldErrors.password}
                        </p>
                      )}
                    </div>
                    {mode !== 'login' && (
                      <div className="field">
                        <label htmlFor="auth-code">邮箱验证码</label>
                        <div className="inline-field">
                          <div className="auth-input-control">
                            <KeyRound className="auth-field-icon" size={18} aria-hidden="true" />
                            <Input
                              ref={codeInput}
                              id="auth-code"
                              autoComplete="one-time-code"
                              required
                              aria-invalid={Boolean(fieldErrors.code) || undefined}
                              aria-describedby={fieldErrors.code ? 'auth-code-error' : undefined}
                              value={code}
                              placeholder="输入邮箱验证码…"
                              onChange={(event) => {
                                setCode(event.target.value);
                                editField('code');
                              }}
                              name="verification-code"
                              spellCheck={false}
                              autoCapitalize="none"
                            />
                          </div>
                          <Button
                            busy={state.busy && pendingAction === 'verification'}
                            busyLabel="正在发送…"
                            onClick={() => void sendVerification()}
                          >
                            发送验证码
                          </Button>
                        </div>
                        {fieldErrors.code && (
                          <p className="auth-field-error" id="auth-code-error" role="alert">
                            {fieldErrors.code}
                          </p>
                        )}
                      </div>
                    )}
                    <div className="auth-feedback-slot">{feedbackContent}</div>
                    <Button
                      variant="primary"
                      className="auth-submit"
                      type="submit"
                      busy={state.busy && pendingAction === mode}
                      busyLabel={
                        { login: '正在登录…', register: '正在创建账号…', reset: '正在重设密码…' }[
                          mode
                        ]
                      }
                    >
                      {{ login: '登录', register: '注册账号', reset: '重设密码' }[mode]}
                      <ArrowRight size={17} aria-hidden="true" />
                    </Button>
                    <div className="auth-switch">
                      {mode === 'login' && <span>还没有账号？</span>}
                      <PrimitiveButton
                        className="link-button"
                        type="button"
                        onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}
                      >
                        {mode === 'login' ? '创建账号' : '返回登录'}
                      </PrimitiveButton>
                    </div>
                    {mode === 'login' && (
                      <div className="auth-switch">
                        <span>重装或更换电脑？</span>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setPassword('');
                            setCode('');
                            setRecoveryOpen(true);
                          }}
                        >
                          恢复此设备授权
                        </Button>
                      </div>
                    )}
                  </fieldset>
                </form>
              )}
            </>
          )}
        </div>
      </div>
      {recoveryOpen && (
        <LicenseRecoveryDialog state={state} email="" close={() => setRecoveryOpen(false)} />
      )}
    </main>
  );
}
