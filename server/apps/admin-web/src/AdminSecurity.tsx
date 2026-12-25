import { useState, type FormEvent } from 'react';
import { PasswordField } from '@videobuddy/platform-ui/console/controls';
import { api, useQuery } from './member-api';
import {
  Alert,
  Badge,
  Button,
  Card,
  col,
  Data,
  DataTable,
  Form,
  Modal,
  Notice,
  TextField,
  useMutation,
} from './shared';
import { useAdminDraft } from './useAdminDraft';

type AdminEvent = { id: string; action: string; result: string; createdAt: string };
type State = { enabled: boolean; remaining: number; events: AdminEvent[] };
type Result = { setupKey: string } | { enabled: boolean; recoveryCodes?: string[] };
const titles = { setup: '启用两步验证', disable: '禁用两步验证', regenerate: '重新生成恢复码' };
type Action = keyof typeof titles;
const descriptions = {
  setup: '请先验证当前密码，然后绑定身份验证器。启用后其他会话将退出。',
  regenerate: '生成后旧恢复码立即失效，其他会话将退出。',
  disable: '禁用后仅凭密码即可登录。所有恢复码立即失效，其他会话将退出。',
};

function SecurityDialog({ action, close }: { action: Action; close: () => void }) {
  const [key, setKey] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const mutation = useMutation();
  useAdminDraft(Boolean(key || codes.length), '两步验证', mutation.pending);
  const needsFactor = action !== 'setup' || Boolean(key);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void mutation.run(async () => {
      const result = await api<Result>('/security', {
        data: {
          action: key ? 'enable' : action,
          password: values.get('password'),
          ...(needsFactor && { second_factor: String(values.get('second_factor')).trim() }),
        },
      });
      if ('setupKey' in result) {
        setKey(result.setupKey);
        requestAnimationFrame(() =>
          form.querySelector<HTMLInputElement>('#security-factor')?.focus(),
        );
      } else if (result.recoveryCodes) {
        setKey('');
        setCodes(result.recoveryCodes);
      } else close();
    });
  }

  if (codes.length)
    return (
      <Modal
        key="codes"
        title="保存恢复码"
        description="恢复码只显示一次，每个限用一次。请离线保管，切勿分享。"
        closeDisabled
        onClose={close}
      >
        <div className="modal-body story-form-stack">
          <div
            className="story-callout"
            translate="no"
            style={{ userSelect: 'all', overflowWrap: 'anywhere' }}
          >
            {codes.map((value) => (
              <code key={value}>{value}</code>
            ))}
          </div>
          <p>验证码不可重复使用。下次登录请使用新的动态码或未使用的恢复码。</p>
        </div>
        <div className="modal-footer">
          <Button variant="primary" onClick={close}>
            我已保存恢复码
          </Button>
        </div>
      </Modal>
    );
  return (
    <Modal
      title={titles[action]}
      description={
        key
          ? '在身份验证器内手动添加以下密钥，选择基于时间的验证码，10 分钟内完成验证。'
          : descriptions[action]
      }
      initialFocus="#security-password"
      closeDisabled={mutation.pending}
      onClose={close}
    >
      <Form onSubmit={submit}>
        <div className="modal-body story-form-stack">
          <PasswordField
            id="security-password"
            name="password"
            label="当前密码"
            autoComplete="current-password"
            required
            maxLength={128}
            disabled={mutation.pending}
          />
          {key && (
            <div className="story-callout" role="status">
              <span>设置密钥（SHA-1，6 位，30 秒）</span>
              <code translate="no" style={{ userSelect: 'all', overflowWrap: 'anywhere' }}>
                {key}
              </code>
            </div>
          )}
          {needsFactor && (
            <TextField
              id="security-factor"
              name="second_factor"
              label={key ? '6 位动态码' : '动态码或恢复码'}
              inputMode={key ? 'numeric' : 'text'}
              type="password"
              autoComplete="one-time-code"
              spellCheck={false}
              required
              maxLength={key ? 6 : 64}
              pattern={key ? '[0-9]{6}' : undefined}
              disabled={mutation.pending}
            />
          )}
          <Alert>{mutation.error}</Alert>
        </div>
        <div className="modal-footer">
          <Button type="button" disabled={mutation.pending} onClick={close}>
            取消
          </Button>
          <Button
            type="submit"
            variant={action === 'disable' ? 'danger' : 'primary'}
            busy={mutation.pending}
          >
            {action === 'setup' ? (key ? '确认启用' : '获取设置密钥') : titles[action]}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

const time = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: 'Asia/Shanghai',
});
const actions: Record<string, string> = {
  login: '登录',
  login_2fa: '登录两步验证',
  'orders/:id/refunds/:id/review': '人工核对退款',
  logout: '退出登录',
  password: '修改密码',
  'mail-settings': '保存邮件设置',
  'mail-settings/test': '测试邮件',
  'review-contacts': '更新审核联系方式',
  'certificates/commands': '管理证书',
  'resource-library/commands': '管理资源库',
  security: '管理两步验证',
};
const results: Record<string, string> = {
  success: '成功',
  ok: '成功',
  failed: '失败',
  failure: '失败',
  rejected: '已拒绝',
};
const columns = [
  col<AdminEvent>('createdAt', '北京时间', (row) => time.format(new Date(row.createdAt)), 112),
  col<AdminEvent>(
    'action',
    '操作',
    (row) =>
      actions[row.action] ?? (
        <span translate="no" style={{ overflowWrap: 'anywhere' }}>
          {row.action}
        </span>
      ),
    104,
  ),
  col<AdminEvent>(
    'result',
    '结果',
    (row) => (
      <Badge tone={['success', 'ok'].includes(row.result) ? 'good' : 'warn'}>
        {results[row.result] ?? row.result}
      </Badge>
    ),
    92,
  ),
];

export function AdminSecurity() {
  const [version, setVersion] = useState(0);
  const [action, setAction] = useState<Action>();
  const query = useQuery<State>('/security', version);
  const refresh = () => setVersion((v) => v + 1);
  return (
    <>
      <Data query={query} onRetry={refresh}>
        {({ enabled, remaining, events }) => (
          <div className="story-form-stack">
            <div className="vb-tray">
              <Card
                title="管理员两步验证"
                actions={
                  <Badge tone={enabled ? 'good' : 'neutral'}>{enabled ? '已启用' : '未启用'}</Badge>
                }
                subtitle={
                  enabled
                    ? `登录和修改密码时需要动态码或恢复码。剩余 ${remaining} 个恢复码。`
                    : '可选用身份验证器生成的动态码，为管理员密码增加一层保护。'
                }
              >
                {enabled && !remaining && (
                  <Notice tone="warning">恢复码已用完，请使用动态码重新生成。</Notice>
                )}
                <div className="story-collection-bar-left">
                  {enabled ? (
                    <>
                      <Button onClick={() => setAction('regenerate')}>重新生成恢复码</Button>
                      <Button onClick={() => setAction('disable')}>禁用两步验证</Button>
                    </>
                  ) : (
                    <Button variant="primary" onClick={() => setAction('setup')}>
                      启用两步验证
                    </Button>
                  )}
                </div>
              </Card>
            </div>
            <div className="vb-tray">
              <Card
                className="story-collection"
                title="管理操作日志"
                subtitle="最近 50 条，按时间倒序排列"
                actions={
                  <Button busy={query.loading} onClick={refresh}>
                    刷新日志
                  </Button>
                }
              >
                {events.length ? (
                  <DataTable
                    label="管理操作日志"
                    rows={events}
                    columns={columns}
                    density="compact"
                  />
                ) : (
                  <div className="story-collection-bar" role="status">
                    暂无管理操作记录
                  </div>
                )}
              </Card>
            </div>
          </div>
        )}
      </Data>
      {action && (
        <SecurityDialog
          action={action}
          close={() => {
            setAction(undefined);
            refresh();
          }}
        />
      )}
    </>
  );
}
