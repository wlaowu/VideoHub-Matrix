'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button, Input, Select } from '@gitroom/frontend/components/matrix/ui';

type Member = {
  id: string;
  user: { email: string };
  mustChangePassword: boolean;
  disabled: boolean;
};
type Channel = {
  id: string;
  name: string;
  internalId: string;
  matrixOwnerId: string | null;
  matrixRevision: number;
  matrixGrant: 'UNKNOWN' | 'INVALID' | 'VERIFIED';
};
type Props = {
  standalone?: boolean;
  orgName: string;
  channels: Channel[];
  reload: () => Promise<unknown>;
};

export function AccessPanel(props: Props) {
  const [open, setOpen] = useState(false);
  if (props.standalone) return <AccessForms {...props} />;
  return (
    <section className="min-w-0">
      <Button type="button" secondary aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '收起成员管理' : '成员与频道管理'}
      </Button>
      {open && <AccessForms {...props} />}
    </section>
  );
}

function AccessForms({ orgName, channels, reload }: Props) {
  const request = useFetch();
  const {
    data: members,
    error,
    mutate,
  } = useSWR<Member[]>('/matrix/members', async (path: string) => {
    const response = await request(path);
    if (!response.ok) throw new Error('无法加载成员');
    return response.json();
  });
  const [selected, setSelected] = useState<Channel>();
  const [memberId, setMemberId] = useState('');
  const [disableId, setDisableId] = useState('');
  const disableTarget = members?.find((item) => item.id === disableId && !item.disabled);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const member = members?.find((item) => item.id === memberId && !item.disabled);
  const owner = members?.find((item) => item.id === selected?.matrixOwnerId);
  async function send(path: string, data: object, success: string, onConfirmed?: () => void) {
    if (busy) return false;
    setBusy(true);
    setFailure('');
    setMessage('');
    try {
      const response = await request(path, { method: 'POST', body: JSON.stringify(data) });
      if (response.ok) {
        // Clear the submitted password before showing success, even if secondary reads stall.
        onConfirmed?.();
        setMessage(success);
      } else if (response.status === 409)
        setFailure(
          path === '/matrix/members'
            ? '账号已存在，请核对邮箱。'
            : '归属已变更，请重新选择并确认。',
        );
      else setFailure('未能保存，请检查信息和当前操作权限。');
      if (response.ok || response.status === 409) {
        setDisableId('');
        setSelected(undefined);
        setMemberId('');
        await Promise.all([mutate(), reload()]);
      }
      return response.ok;
    } catch {
      setFailure('连接中断，请刷新核对结果后再操作。');
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    await send(
      '/matrix/members',
      { email: values.get('email'), initialPassword: values.get('initialPassword') },
      '已创建运营账号。请单独向本人交付初始密码。',
      () => form.reset(),
    );
  }
  if (error) return <p role="alert">无法获取成员，请刷新页面。</p>;
  if (!members) return <p role="status">正在核对成员…</p>;
  return (
    <div className="mt-3 flex min-w-0 flex-col gap-4 rounded-xl bg-newBgColorInner p-4 text-sm">
      <h2 className="break-all text-base font-semibold">{orgName} · 运营成员与频道负责人</h2>
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2">
        <form className="flex min-w-0 flex-col gap-2" method="post" onSubmit={create}>
          <Input
            label="运营人员邮箱"
            name="email"
            type="email"
            required
            disableForm
            autoComplete="off"
          />
          <Input
            label="初始密码（至少 8 个字符，最多 72 字节）"
            name="initialPassword"
            type="password"
            autoComplete="new-password"
            minLength={8}
            maxLength={72}
            required
            disableForm
          />
          <div>
            <Button type="submit" disabled={busy}>
              创建运营账号
            </Button>
          </div>
          <p>首次登录须改密。创建账号不会自动授予频道权限或分配采集任务。</p>
        </form>
        <div className="flex min-w-0 flex-col gap-2">
          <Select
            label="YouTube 频道"
            name="channelId"
            disableForm
            value={selected?.id ?? ''}
            disabled={busy}
            onChange={(event) => {
              setSelected(channels.find((item) => item.id === event.target.value));
              setMemberId('');
            }}
          >
            <option value="">{channels.length ? '选择频道' : '暂无频道'}</option>
            {channels.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.internalId}
              </option>
            ))}
          </Select>
          <Select
            label="接任运营人员"
            name="memberId"
            disableForm
            value={memberId}
            disabled={busy}
            onChange={(event) => setMemberId(event.target.value)}
          >
            <option value="">选择成员</option>
            {members.map((item) => (
              <option
                key={item.id}
                value={item.id}
                disabled={item.disabled || selected?.matrixOwnerId === item.id}
              >
                {item.user.email}
                {item.disabled ? ' · 已停用' : item.mustChangePassword ? ' · 待改密' : ''}
              </option>
            ))}
          </Select>
          {selected && (
            <p className="break-all">
              频道 {selected.internalId} · 版本 {selected.matrixRevision} · 当前负责人{' '}
              {owner?.user.email ?? (selected.matrixOwnerId ? '其他成员' : '未分配')} ·{' '}
              {selected.matrixGrant === 'INVALID'
                ? '需重新授权'
                : selected.matrixGrant === 'VERIFIED'
                ? '上次核验有效'
                : '授权待核验'}
            </p>
          )}
          {selected && member && (
            <p className="break-all">
              交给 {member.user.email} 后，原负责人失去本频道权限。保留原排期，Google
              授权核实前暂停新上传。
            </p>
          )}
          <div>
            <Button
              type="button"
              disabled={!member || !selected || busy}
              onClick={() =>
                selected &&
                member &&
                send(
                  '/matrix/channels/transfer',
                  {
                    channelId: selected.id,
                    memberId: member.id,
                    revision: selected.matrixRevision,
                  },
                  '频道负责人已更新，原排期保留。',
                )
              }
            >
              确认分配或交接
            </Button>
          </div>
        </div>
      </div>
      {members.some((item) => !item.disabled) && (
        <section className="flex min-w-0 flex-col gap-2 border-t border-newTableBorder pt-4">
          <Select
            name="disableMember"
            label="要停用的运营账号"
            disableForm
            value={disableTarget?.id ?? ''}
            disabled={busy}
            onChange={(event) => setDisableId(event.target.value)}
          >
            <option value="">选择需撤销登录权限的账号</option>
            {members
              .filter((item) => !item.disabled)
              .map((item) => (
                <option value={item.id} key={item.id}>
                  {item.user.email}
                </option>
              ))}
          </Select>
          {disableTarget && (
            <>
              <p className="break-all">
                停用 {disableTarget.user.email}{' '}
                会立即撤销其登录权限。频道和排期将保留，请另行交接负责人。
              </p>
              <div className="flex flex-wrap gap-3">
                <Button secondary type="button" disabled={busy} onClick={() => setDisableId('')}>
                  取消
                </Button>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    send(
                      '/matrix/members/disable',
                      { memberId: disableTarget.id },
                      '该账号已停用，原频道和排期已保留。',
                    )
                  }
                >
                  确认停用账号
                </Button>
              </div>
            </>
          )}
        </section>
      )}
      {message && <p role="status">{message}</p>}
      {failure && <p role="alert">{failure}</p>}
    </div>
  );
}
