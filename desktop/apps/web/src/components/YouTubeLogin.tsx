import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { youtubeAccess, youtubeAccountError } from '../api/youtubeAccess';
import type { AuthMode } from './AuthPage';
import { BrandLoadingMark, VideoHubWordmark } from './BrandLockup';
import { useSoftwareUpdateContext } from '../hooks/useSoftwareUpdates';
import { LoginUpdatePage, shouldShowLoginUpdate, type DismissedUpdate } from './LoginUpdatePage';
import { LoginVersion } from './YouTubeUpdateActions';
import { Button, Notice, PasswordField, TextField } from './ui';

const headings = { login: '欢迎回来', register: '创建账号', reset: '找回密码' };
const actions = { login: '登录', register: '创建账号', reset: '重置密码' };
type Credentials = { email: string; password: string; code: string };
type InvalidField = 'email' | 'password' | 'confirmation' | 'code' | null;

export function YouTubeAuthBrand({ centered = false }: { centered?: boolean }) {
  return (
    <div className={`yt-auth-brand${centered ? ' is-centered' : ''}`}>
      <div className="auth-brand-emblem yt-auth-brand-mark">
        <BrandLoadingMark active={false} />
      </div>
      <div className="yt-auth-brand-copy">
        <strong className="yt-auth-brand-wordmark" translate="no">
          <VideoHubWordmark />
          VideoHub
        </strong>
        <small className="yt-auth-brand-tagline">「视频创作与发布」</small>
      </div>
    </div>
  );
}

export function YouTubeLogin({
  mode,
  onModeChange,
  authenticate,
}: {
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  authenticate: (mode: 'login' | 'register', credentials: Credentials) => Promise<void>;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [invalidField, setInvalidField] = useState<InvalidField>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<'code' | 'form' | null>(null);
  const running = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousMode = useRef(mode);
  const update = useSoftwareUpdateContext();
  const [later, setLater] = useState<DismissedUpdate | null>(null);
  useEffect(() => {
    if (update?.status?.phase === 'available') setLater(null);
  }, [update?.status?.phase]);
  const updatePage =
    mode === 'login' &&
    update &&
    update.status &&
    !update.disabled &&
    shouldShowLoginUpdate(update.status, update.action, later, update.lastAction);
  const wasUpdating = useRef(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmationInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const [retryAt, setRetryAt] = useState<Record<string, number>>({});
  const [clock, setClock] = useState(Date.now);
  const address = email.trim().toLowerCase();
  const retryFor = retryAt[address] ?? 0;
  const seconds = Math.max(0, Math.ceil((retryFor - clock) / 1000));

  useLayoutEffect(() => {
    if (wasUpdating.current && !updatePage) emailInput.current?.focus();
    wasUpdating.current = !!updatePage;
    if (previousMode.current !== mode) heading.current?.focus({ preventScroll: true });
    previousMode.current = mode;
  }, [mode, updatePage]);

  useEffect(() => {
    if (!retryFor) return;
    const tick = () => setClock(Date.now());
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [retryFor]);

  const clearFeedback = () => {
    setError('');
    setInvalidField(null);
    setNotice('');
  };

  const changeMode = (next: AuthMode) => {
    clearFeedback();
    setPassword('');
    setConfirmation('');
    setCode('');
    onModeChange(next);
  };

  const validateEmail = () => {
    if (!address) return '请输入邮箱地址。';
    if (emailInput.current?.validity.typeMismatch || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      return '请输入有效的邮箱地址。';
    }
    return '';
  };

  const failField = (
    field: NonNullable<InvalidField>,
    message: string,
    target: HTMLInputElement | null,
  ) => {
    setNotice('');
    setInvalidField(field);
    setError(message);
    target?.focus();
  };

  const run = async (kind: 'code' | 'form', operation: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    clearFeedback();
    setBusy(kind);
    try {
      await operation();
    } catch (cause) {
      setError(youtubeAccountError(cause, '暂时无法连接账号服务，请稍后重试。'));
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  const sendCode = () => {
    if (mode === 'login' || seconds > 0) return;
    const emailError = validateEmail();
    if (emailError) {
      failField('email', emailError, emailInput.current);
      return;
    }
    void run('code', async () => {
      const response = await youtubeAccess.sendCode(address, mode);
      const now = Date.now();
      setClock(now);
      setRetryAt((current) => ({
        ...current,
        [address]: now + response.retry_after_seconds * 1000,
      }));
      if (response.sent) setNotice('验证码已发送，请查看邮箱。');
      else setError(response.error);
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const emailError = validateEmail();
    if (emailError) {
      failField('email', emailError, emailInput.current);
      return;
    }
    if (!password) {
      failField(
        'password',
        mode === 'reset' ? '请输入新密码。' : '请输入密码。',
        passwordInput.current,
      );
      return;
    }
    if (mode !== 'login' && [...password].length < 8) {
      failField('password', '密码至少需要 8 个字符。', passwordInput.current);
      return;
    }
    if (mode !== 'login' && !confirmation) {
      failField(
        'confirmation',
        mode === 'reset' ? '请再次确认新密码。' : '请再次确认密码。',
        confirmationInput.current,
      );
      return;
    }
    if (mode !== 'login' && password !== confirmation) {
      failField('confirmation', '两次输入的密码不一致。', confirmationInput.current);
      return;
    }
    if (mode !== 'login' && !/^[0-9]{6}$/.test(code)) {
      failField(
        'code',
        code ? '请输入 6 位数字邮箱验证码。' : '请输入邮箱验证码。',
        codeInput.current,
      );
      return;
    }
    void run('form', async () => {
      if (mode === 'reset') {
        await youtubeAccess.reset(address, password, code);
        changeMode('login');
        setNotice('密码已重置，请使用新密码登录。');
        return;
      }
      await authenticate(mode, { email: address, password, code });
    });
  };

  // Keep the credentials in this component while the form is off screen.
  if (updatePage && update?.status) {
    return <LoginUpdatePage update={update} status={update.status} onLater={setLater} />;
  }

  return (
    <>
      <YouTubeAuthBrand />
      <h1 id="youtube-entry-heading" ref={heading} tabIndex={-1} className="yt-auth-sr-only">
        {headings[mode]}
      </h1>
      <form
        className="yt-auth-form"
        noValidate
        onInvalidCapture={(event) => event.preventDefault()}
        aria-busy={busy !== null}
        onSubmit={submit}
      >
        <TextField
          id="account-email"
          name="email"
          label="邮箱地址"
          placeholder={mode === 'login' ? '请输入邮箱地址…' : '请输入邮箱…'}
          ref={emailInput}
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={254}
          required
          aria-invalid={invalidField === 'email' || undefined}
          disabled={busy !== null}
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            clearFeedback();
          }}
        />
        <PasswordField
          key={mode}
          id="account-password"
          ref={passwordInput}
          name="password"
          label={mode === 'reset' ? '新密码' : '密码'}
          placeholder={mode === 'login' ? '请输入密码…' : '至少 8 位字符…'}
          minLength={mode === 'login' ? undefined : 8}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          aria-invalid={invalidField === 'password' || undefined}
          disabled={busy !== null}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            clearFeedback();
          }}
        />
        {mode === 'login' ? (
          <div className="yt-auth-forgot">
            <Button variant="ghost" disabled={busy !== null} onClick={() => changeMode('reset')}>
              忘记密码？
            </Button>
          </div>
        ) : (
          <>
            <PasswordField
              key={`${mode}-confirmation`}
              label={mode === 'reset' ? '确认新密码' : '确认密码'}
              placeholder="再次输入密码…"
              name="confirmation"
              ref={confirmationInput}
              autoComplete="new-password"
              required
              aria-invalid={invalidField === 'confirmation' || undefined}
              disabled={busy !== null}
              value={confirmation}
              onChange={(event) => {
                setConfirmation(event.target.value);
                clearFeedback();
              }}
            />
            <div className="yt-auth-code">
              <TextField
                id="account-code"
                name="verification-code"
                label="邮箱验证码"
                placeholder="6 位验证码…"
                ref={codeInput}
                autoComplete="one-time-code"
                spellCheck={false}
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                aria-invalid={invalidField === 'code' || undefined}
                disabled={busy !== null}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value.replace(/[^0-9]/g, ''));
                  clearFeedback();
                }}
                endAction={
                  <Button
                    variant="ghost"
                    className="yt-auth-code-btn"
                    disabled={busy !== null || seconds > 0}
                    busy={busy === 'code'}
                    busyLabel="发送中…"
                    onClick={sendCode}
                  >
                    {seconds > 0 ? `${seconds}s` : '获取验证码'}
                  </Button>
                }
              />
            </div>
          </>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {notice && (
          <Notice tone="success" announce>
            {notice}
          </Notice>
        )}
        <Button
          type="submit"
          className="yt-auth-submit"
          variant="primary"
          busy={busy === 'form'}
          busyLabel="正在处理…"
          disabled={busy !== null}
        >
          {actions[mode]}
        </Button>
      </form>
      <div className="yt-auth-switch">
        {mode !== 'reset' && <span>{mode === 'login' ? '还没有账号？' : '已有账号？'}</span>}
        <Button
          variant="ghost"
          disabled={busy !== null}
          onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}
        >
          {mode === 'reset' && <ArrowLeft size={12} aria-hidden="true" />}
          {mode === 'login' ? '创建账号' : mode === 'register' ? '立即登录' : '返回登录'}
        </Button>
      </div>
      {mode === 'login' && (
        <LoginVersion disabled={busy !== null} openUpdate={() => setLater(null)} />
      )}
    </>
  );
}
