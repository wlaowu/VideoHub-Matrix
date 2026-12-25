import { useEffect, useId, useRef } from 'react';
import { MonitorCheck } from 'lucide-react';
import type { PublisherState } from '../hooks/usePublisher';
import { useLicenseRecovery } from '../hooks/useLicenseRecovery';
import { Button, CheckboxInput, ConfirmationDialog, Notice, TextField, PasswordField } from './ui';
import '../styles/license-recovery.css';

const recoveryExpiry = (value: string | null) =>
  value ? new Date(value).toLocaleString('zh-CN') : '长期有效';

export function LicenseRecoveryDialog({
  state,
  email,
  close,
}: {
  state: PublisherState;
  email: string;
  close: () => void;
}) {
  const recovery = useLicenseRecovery(state, email);
  const formId = useId();
  const feedback = useRef<HTMLDivElement>(null);
  const busy = state.busy || recovery.pending !== null;
  useEffect(() => {
    if (recovery.error || recovery.result) feedback.current?.focus();
  }, [recovery.error, recovery.result]);
  return (
    <ConfirmationDialog
      title="恢复此设备授权"
      busy={busy}
      cancel={close}
      cancelLabel={recovery.result ? '完成' : '取消'}
      initialFocus="input"
      icon={<MonitorCheck size={21} aria-hidden="true" />}
      className="license-recovery-dialog"
      formId={recovery.result ? undefined : formId}
      confirmLabel={recovery.pending === 'confirm' ? '正在恢复…' : '确认恢复到此设备'}
      confirmDisabled={!recovery.challenge || !recovery.confirmed || !/^\d{6}$/.test(recovery.code)}
    >
      {recovery.result ? (
        <div ref={feedback} tabIndex={-1} className="license-recovery-result">
          <Notice
            tone={recovery.result.loggedIn ? 'success' : 'warning'}
            title="原授权已恢复"
            announce
          >
            {recovery.result.message}
          </Notice>
          <p className="hint">原到期时间：{recoveryExpiry(recovery.result.expiresAt)}</p>
        </div>
      ) : (
        <form
          id={formId}
          className="license-recovery-form"
          noValidate
          onInvalidCapture={(event) => event.preventDefault()}
          onSubmit={(event) => {
            event.preventDefault();
            void recovery.recover();
          }}
        >
          <p className="license-recovery-intro">
            重装或更换电脑后，将原 Publisher 授权恢复至本机。无需重新购买或导入其他授权文件。
          </p>
          <fieldset disabled={busy}>
            <legend className="sr-only">验证软件账号及邮箱</legend>
            <TextField
              label="账号邮箱"
              name="recovery-email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              value={recovery.email}
              maxLength={254}
              readOnly={Boolean(email)}
              required
              onChange={(event) => recovery.editIdentity('email', event.target.value)}
            />
            <PasswordField
              label="当前密码"
              name="recovery-password"
              autoComplete="current-password"
              value={recovery.password}
              maxLength={128}
              required
              disabled={busy}
              onChange={(event) => recovery.editIdentity('password', event.target.value)}
            />
            <div className="license-recovery-code-row">
              <TextField
                label="恢复验证码"
                name="recovery-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                spellCheck={false}
                value={recovery.code}
                maxLength={6}
                disabled={!recovery.challenge || busy}
                hint="专用于恢复授权，与注册、重设密码验证码不同。"
                onChange={(event) =>
                  recovery.setCode(event.target.value.replace(/\D/g, '').slice(0, 6))
                }
              />
              <Button
                disabled={busy || recovery.cooldown > 0}
                busy={recovery.pending === 'send'}
                busyLabel="正在发送…"
                onClick={() => void recovery.send()}
              >
                {recovery.cooldown > 0
                  ? `${recovery.cooldown}秒后可重发`
                  : recovery.challenge
                    ? '重新发送'
                    : '发送恢复验证码'}
              </Button>
            </div>
            {recovery.challenge && (
              <p className="hint" role="status">
                验证码已发送至账号邮箱。原到期时间：
                {recoveryExpiry(recovery.challenge.expiresAt)}
              </p>
            )}
            <label className="license-recovery-consent">
              <CheckboxInput
                checked={recovery.confirmed}
                onChange={(event) => recovery.setConfirmed(event.target.checked)}
              />
              <span>
                确认恢复至此设备，旧设备将失去 Publisher 授权。原有效期、积分和历史记录保留。
              </span>
            </label>
          </fieldset>
          {recovery.error && (
            <div ref={feedback} tabIndex={-1}>
              <Notice tone="error">{recovery.error}</Notice>
            </div>
          )}
        </form>
      )}
    </ConfirmationDialog>
  );
}
