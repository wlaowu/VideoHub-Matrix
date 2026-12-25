import { useLayoutEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Eye, EyeOff, LockKeyhole, UserRound } from 'lucide-react';
import { useFieldError } from '@videobuddy/platform-ui/components/ui/Form';
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@videobuddy/platform-ui/console/primitives/card';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@videobuddy/platform-ui/console/primitives/input-group';
import { brand } from './brand';
import { VideoHubWordmark } from './platform/StoryBrand';
import { CinematicBrand, type AuthVisualState, type LoginFocus } from './platform/CinematicBrand';
import { Alert, Button, Form, TextField, useMutation } from './shared';
import { AdminError } from './api';
import { api } from './member-api';

export interface AdminSession {
  csrf: string;
}

function LoginFormFields({
  username,
  password,
  visible,
  capsLock,
  focus,
  pending,
  serverError,
  challenge,
  onUsernameChange,
  onPasswordChange,
  onToggleVisible,
  onFocusChange,
  onSyncCapsLock,
}: {
  username: string;
  password: string;
  visible: boolean;
  capsLock: boolean;
  focus: LoginFocus;
  pending: boolean;
  serverError: string;
  challenge: boolean;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onToggleVisible: () => void;
  onFocusChange: (next: LoginFocus) => void;
  onSyncCapsLock: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const passwordValidationError = useFieldError('admin-password-input');
  const activeError = passwordValidationError || serverError;

  return (
    <>
      {activeError && <Alert>{activeError}</Alert>}

      <div className="vb-glass-group">
        <div className="ui-field ui-field-hidden vb-field-slot">
          <label htmlFor="admin-username-input">账号</label>
          <InputGroup className="vb-input-row" data-disabled={pending || undefined}>
            <InputGroupAddon align="inline-start" className="vb-input-addon" aria-hidden="true">
              <UserRound size={16} strokeWidth={1.75} />
            </InputGroupAddon>
            <InputGroupInput
              id="admin-username-input"
              name="username"
              type="text"
              autoComplete="username"
              spellCheck={false}
              placeholder="账号"
              className="vb-shadcn-input"
              value={username}
              disabled={pending}
              onFocus={() => onFocusChange('account')}
              onBlur={() => onFocusChange('idle')}
              onChange={(event) => onUsernameChange(event.target.value)}
            />
          </InputGroup>
        </div>

        <div className="ui-field ui-field-hidden vb-field-slot">
          <label htmlFor="admin-password-input">密码</label>
          <InputGroup className="vb-input-row" data-disabled={pending || undefined}>
            <InputGroupAddon align="inline-start" className="vb-input-addon" aria-hidden="true">
              <LockKeyhole size={16} strokeWidth={1.75} />
            </InputGroupAddon>
            <InputGroupInput
              id="admin-password-input"
              name="password"
              type={visible ? 'text' : 'password'}
              autoComplete="current-password"
              spellCheck={false}
              placeholder="密码"
              required
              className="vb-shadcn-input"
              value={password}
              disabled={pending}
              aria-invalid={
                Boolean(passwordValidationError || (!challenge && serverError)) || undefined
              }
              onFocus={() => onFocusChange('password')}
              onBlur={() => onFocusChange('idle')}
              onKeyDown={onSyncCapsLock}
              onKeyUp={onSyncCapsLock}
              onChange={(event) => onPasswordChange(event.target.value)}
            />
            <InputGroupAddon align="inline-end" className="vb-input-addon-end">
              <InputGroupButton
                size="icon-sm"
                className="vb-eye-button"
                disabled={pending}
                aria-label={visible ? '隐藏密码' : '显示密码'}
                aria-pressed={visible}
                onClick={onToggleVisible}
              >
                {visible ? (
                  <EyeOff size={15} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Eye size={15} strokeWidth={1.75} aria-hidden="true" />
                )}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </div>
      </div>

      {challenge && (
        <TextField
          id="login-factor"
          label="动态码或恢复码"
          name="second_factor"
          onFocus={() => onFocusChange('factor')}
          onBlur={() => onFocusChange('idle')}
          type="password"
          autoComplete="one-time-code"
          spellCheck={false}
          maxLength={64}
          disabled={pending}
          required
        />
      )}
      {capsLock && focus === 'password' && (
        <p className="vb-capslock-hint" role="status">
          大写锁定已开启
        </p>
      )}

      <Button
        type="submit"
        variant="primary"
        size="large"
        busy={pending}
        className="vb-submit-button"
      >
        登录
      </Button>
    </>
  );
}

export function StoryLogin({
  onLogin,
  hint,
  theme = 'light',
  onTheme,
}: {
  onLogin: (session: AdminSession) => void;
  hint: string;
  theme?: 'light' | 'dark';
  onTheme?: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [focus, setFocus] = useState<LoginFocus>('idle');
  const [capsLock, setCapsLock] = useState(false);
  const mutation = useMutation();
  const [challenge, setChallenge] = useState(false);
  const error = mutation.error || (challenge ? '' : hint);

  // Focus only after React has mounted the challenge or re-enabled the password field.
  useLayoutEffect(() => {
    if (mutation.pending) return;
    if (mutation.error) document.getElementById('admin-password-input')?.focus();
    else if (challenge) document.getElementById('login-factor')?.focus();
  }, [challenge, mutation.pending, mutation.error]);

  const visualState: AuthVisualState = mutation.pending
    ? 'submitting'
    : focus !== 'idle'
      ? focus
      : error
        ? 'error'
        : 'idle';

  function syncCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(event.getModifierState('CapsLock'));
  }

  function handleFocusChange(next: LoginFocus) {
    setFocus(next);
    if (next !== 'password') setCapsLock(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password) return;
    const form = event.currentTarget;
    const second_factor = String(new FormData(form).get('second_factor') ?? '').trim();
    await mutation.run(async () => {
      setVisible(false);
      try {
        onLogin(
          await api<AdminSession>('/auth/login', {
            data: { password, ...(second_factor && { second_factor }) },
          }),
        );
      } catch (error) {
        if (error instanceof AdminError && error.code === 'SECOND_FACTOR_REQUIRED') {
          setChallenge(true);
          return;
        }
        setPassword('');
        form.reset();
        if (challenge && error instanceof AdminError && error.code === 'LOGIN_REJECTED')
          throw new Error('请检查密码并输入新的动态码或未使用的恢复码。');
        throw error;
      }
    });
  }

  return (
    <main className="vb-auth-page">
      <CinematicBrand state={visualState} theme={theme} onTheme={onTheme}>
        <CardHeader className="vb-login-header">
          <CardDescription className="vb-brand-subtitle" translate="no">
            <img
              className="vb-brand-emblem"
              src="/assets/videohub-admin-logo.svg"
              alt=""
              width={42}
              height={42}
            />
            <VideoHubWordmark />
            <span className="sr-only">{brand.name}</span>
          </CardDescription>
          <CardTitle id="admin-login-title" className="vb-login-title">
            登录管理台
          </CardTitle>
        </CardHeader>

        <CardContent className="vb-login-content">
          <Form className="vb-login-form" onSubmit={(event) => void submit(event)}>
            <LoginFormFields
              username={username}
              password={password}
              visible={visible}
              capsLock={capsLock}
              focus={focus}
              pending={mutation.pending}
              serverError={error}
              challenge={challenge}
              onUsernameChange={setUsername}
              onPasswordChange={setPassword}
              onToggleVisible={() => setVisible((current) => !current)}
              onFocusChange={handleFocusChange}
              onSyncCapsLock={syncCapsLock}
            />
          </Form>
        </CardContent>
      </CinematicBrand>
    </main>
  );
}
