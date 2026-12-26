'use client';

import { useState, type FormEvent } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button, Input } from '@gitroom/frontend/components/matrix/ui';
import { LogoutComponent } from '@gitroom/frontend/components/layout/logout.component';

export default function FirstPassword() {
  const request = useFetch();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const currentPassword = String(values.get('currentPassword'));
    const newPassword = String(values.get('newPassword'));
    if (currentPassword === newPassword) return setError('新密码应与初始密码不同。');
    if (newPassword !== values.get('confirm')) return setError('两次输入的新密码不一致。');
    setBusy(true);
    setError('');
    try {
      const result = await request('/user/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!result.ok) setError('未能修改密码，请核对初始密码和新密码长度。');
    } catch {
      setError('连接中断，请重新登录确认修改结果。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="flex w-full min-w-0 flex-col gap-4 rounded-xl p-5"
      data-matrix-theme="emerald"
    >
      <h1 className="text-xl font-semibold">首次登录 · 修改密码</h1>
      <p className="text-sm">新密码至少 8 个字符，最多 72 字节。保存后请用新密码重新登录。</p>
      <form method="post" onSubmit={submit} className="flex flex-col gap-2">
        <Input
          disableForm
          required
          label="初始密码"
          type="password"
          name="currentPassword"
          autoComplete="current-password"
        />
        <Input
          disableForm
          required
          label="新密码"
          type="password"
          name="newPassword"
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
          autoComplete="new-password"
          minLength={8}
          maxLength={72}
        />
        {error && <p role="alert">{error}</p>}
        <Button type="submit" loading={busy}>
          保存并重新登录
        </Button>
      </form>
      <LogoutComponent isShort />
    </section>
  );
}
