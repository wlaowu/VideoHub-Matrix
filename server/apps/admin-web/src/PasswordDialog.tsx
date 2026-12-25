import { useState, type FormEvent } from 'react';
import { PasswordField } from '@videobuddy/platform-ui/console/controls';
import { AdminError } from './api';
import { api } from './member-api';
import { Alert, Button, Form, Modal, TextField, useMutation } from './shared';

export function PasswordDialog({
  onClose,
  onChanged,
}: {
  onClose: () => void;
  onChanged: () => void;
}) {
  const mutation = useMutation();
  const [challenge, setChallenge] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const currentPassword = String(values.get('currentPassword') ?? '');
    const newPassword = String(values.get('newPassword') ?? '');
    const confirmation = String(values.get('confirmation') ?? '');
    void mutation.run(async () => {
      if (newPassword !== confirmation) throw new Error('两次输入的新密码不一致。');
      if (
        [...newPassword].length < 8 ||
        new TextEncoder().encode(newPassword).length > 128 ||
        /\p{Cc}/u.test(newPassword)
      ) {
        throw new Error('新密码至少 8 个字符、最多 128 字节，且不能含控制字符。');
      }
      const second_factor = String(values.get('second_factor') ?? '').trim();
      try {
        await api('/auth/password', {
          data: { currentPassword, newPassword, ...(second_factor && { second_factor }) },
        });
      } catch (error) {
        if (error instanceof AdminError && error.code === 'SECOND_FACTOR_REQUIRED') {
          setChallenge(true);
          requestAnimationFrame(() => document.getElementById('password-factor')?.focus());
        }
        if (challenge && error instanceof AdminError && error.code === 'LOGIN_REJECTED')
          throw new Error('请检查当前密码并输入新的动态码或未使用的恢复码。');
        throw error;
      }
      onChanged();
    });
  }

  return (
    <Modal
      title="修改密码"
      description="保存后需要使用新密码重新登录。"
      initialFocus="#admin-current-password"
      closeDisabled={mutation.pending}
      onClose={onClose}
    >
      <Form onSubmit={submit}>
        <div className="modal-body story-form-stack">
          <PasswordField
            id="admin-current-password"
            name="currentPassword"
            label="当前密码"
            autoComplete="current-password"
            required
            maxLength={128}
            disabled={mutation.pending}
          />
          <PasswordField
            name="newPassword"
            label="新密码"
            autoComplete="new-password"
            required
            maxLength={128}
            disabled={mutation.pending}
          />
          <PasswordField
            name="confirmation"
            label="确认新密码"
            autoComplete="new-password"
            required
            maxLength={128}
            disabled={mutation.pending}
          />
          {challenge && (
            <TextField
              id="password-factor"
              label="动态码或恢复码"
              name="second_factor"
              type="password"
              autoComplete="one-time-code"
              spellCheck={false}
              maxLength={64}
              disabled={mutation.pending}
              required
            />
          )}
          <Alert>{mutation.error}</Alert>
        </div>
        <div className="modal-footer">
          <Button type="button" onClick={onClose} disabled={mutation.pending}>
            取消
          </Button>
          <Button type="submit" variant="primary" busy={mutation.pending}>
            保存密码
          </Button>
        </div>
      </Form>
    </Modal>
  );
}
