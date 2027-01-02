'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button, Input } from '@gitroom/frontend/components/matrix/ui';
import { LogoutComponent } from '@gitroom/frontend/components/layout/logout.component';

export default function FirstPassword() {
  const request = useFetch();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: 'newPassword' | 'confirm' }>();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!error?.field) return;
    const target = form.current?.elements.namedItem(error.field);
    if (target instanceof HTMLInputElement) target.focus();
  }, [error]);
  function fieldError(name: 'newPassword' | 'confirm') {
    return error?.field === name
      ? { 'aria-invalid': true, 'aria-describedby': 'password-error' }
      : {};
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const currentPassword = String(values.get('currentPassword'));
    const newPassword = String(values.get('newPassword'));
    if (currentPassword === newPassword)
      return setError({ field: 'newPassword', message: '新密码应与初始密码不同。' });
    if (newPassword !== values.get('confirm'))
      return setError({ field: 'confirm', message: '两次输入的新密码不一致。' });
    setBusy(true);
    setError(undefined);
    try {
      const result = await request('/user/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!result.ok) setError({ message: '未能修改密码，请核对初始密码和新密码长度。' });
    } catch {
      setError({ message: '连接中断，请重新登录确认修改结果。' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="vh-password-reset">
      <title>首次登录 · 修改密码 · VideoHub Matrix</title>
      <h1>首次登录 · 修改密码</h1>
      <p className="vh-muted">新密码至少 8 个字符，最多 72 字节。保存后请用新密码重新登录。</p>
      <form
        ref={form}
        method="post"
        onSubmit={submit}
        onChange={(event) => {
          if (!error?.field || !(event.target instanceof HTMLInputElement)) return;
          const field = event.target.name;
          if (
            field === 'newPassword' ||
            field === error.field ||
            (field === 'currentPassword' && error.field === 'newPassword')
          )
            setError(undefined);
        }}
        className="vh-login-form"
      >
        <Input
          disableForm
          required
          label="初始密码"
          type="password"
          name="currentPassword"
          revealLabel="显示初始密码"
          autoComplete="current-password"
        />
        <Input
          disableForm
          required
          label="新密码"
          type="password"
          name="newPassword"
          revealLabel="显示新密码"
          {...fieldError('newPassword')}
          autoComplete="new-password"
          minLength={8}
          maxLength={72}
        />
        <Input
          disableForm
          required
          label="确认新密码"
          type="password"
          name="confirm"
          revealLabel="显示确认密码"
          {...fieldError('confirm')}
          autoComplete="new-password"
          minLength={8}
          maxLength={72}
        />
        {error && (
          <p id="password-error" role="alert">
            {error.message}
          </p>
        )}
        <Button type="submit" loading={busy}>
          保存并重新登录
        </Button>
      </form>
      <LogoutComponent isShort />
    </section>
  );
}
