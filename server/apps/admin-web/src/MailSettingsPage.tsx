import { useState, type FormEvent } from 'react';
import {
  AtSign,
  Globe,
  Hash,
  KeyRound,
  Lock,
  Mail,
  Send,
  Server,
  Shield,
  ShieldCheck,
  Waypoints,
} from 'lucide-react';
import { Select } from '@videobuddy/platform-ui/components/ui';
import { api, useQuery } from './member-api';
import {
  Alert,
  Badge,
  Button,
  Card,
  Data,
  Form,
  Modal,
  Notice,
  PageHeader,
  TextField,
  Toggle,
  useMutation,
} from './shared';
import { useAdminDraft } from './useAdminDraft';
import './settings.css';

type Provider = 'gmail' | '163' | 'custom';
type Mode = 'starttls' | 'smtps';
type MailFields = { host: string; port: string; mode: Mode; user: string; from: string };
type MailProfile = MailFields & { has_password: boolean; has_proxy: boolean };
type MailSettings = { active: Provider | ''; profiles: Record<Provider, MailProfile> };
type MailDraft = MailFields & { password: string; proxy: string; useProxy: boolean };

const path = '/mail-settings';
const providers: Provider[] = ['gmail', '163', 'custom'];
const providerLabels: Record<Provider, string> = {
  gmail: 'Google Gmail',
  '163': '网易 163',
  custom: '自定义邮箱',
};
const providerMeta: Record<
  Provider,
  {
    fallbackEndpoint: string;
    summary: string;
    icon: typeof Globe;
  }
> = {
  gmail: {
    fallbackEndpoint: 'smtp.gmail.com',
    summary: '使用 Google 账号与 16 位应用专用密码发送验证码邮件',
    icon: Globe,
  },
  '163': {
    fallbackEndpoint: 'smtp.163.com',
    summary: '使用网易 163 邮箱与客户端 SMTP 授权码直连发信',
    icon: Mail,
  },
  custom: {
    fallbackEndpoint: '企业邮局 / 自建 SMTP',
    summary: '接入企业邮局、第三方邮件服务或自建 SMTP 中继通道',
    icon: Server,
  },
};
const passwordLabels: Record<Provider, string> = {
  gmail: 'Google 应用专用密码',
  '163': '网易客户端授权码',
  custom: '邮箱授权码或密码',
};
const ports: Record<Mode, string> = { starttls: '587', smtps: '465' };

function editProfile({ host, port, mode, user, from, has_proxy }: MailProfile): MailDraft {
  return { host, port, mode, user, from, password: '', proxy: '', useProxy: has_proxy };
}

function MailEditor({ initial }: { initial: MailSettings }) {
  const [settings, setSettings] = useState(initial);
  const [provider, setProvider] = useState<Provider>(initial.active || 'gmail');
  const [draft, setDraft] = useState(() =>
    editProfile(initial.profiles[initial.active || 'gmail']),
  );
  const [notice, setNotice] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testRecipient, setTestRecipient] = useState('');
  const [probeStatus, setProbeStatus] = useState<{
    elapsedMs: number;
    recipient: string;
    provider: Provider;
  } | null>(null);
  const mutation = useMutation();
  const probeMutation = useMutation();
  const saved = settings.profiles[provider];
  const active = settings.active === provider;
  const custom = provider === 'custom';
  const meta = providerMeta[provider];
  const port = draft.port ? String(Number(draft.port)) : '';
  const user = draft.user.trim();
  const keepPassword =
    saved.has_password &&
    draft.host.trim().toLowerCase() === saved.host.toLowerCase() &&
    port === saved.port &&
    user === saved.user;
  const dirty =
    draft.host !== saved.host ||
    draft.port !== saved.port ||
    draft.mode !== saved.mode ||
    draft.user !== saved.user ||
    draft.from !== saved.from ||
    draft.useProxy !== saved.has_proxy ||
    Boolean(draft.password || draft.proxy);
  const confirmLeave = useAdminDraft(dirty, '邮件设置', mutation.pending);

  function change(values: Partial<MailDraft>) {
    setDraft((previous) => ({ ...previous, ...values }));
    setNotice('');
    setAttempted(false);
  }

  async function selectProfile(next: Provider) {
    if (next === provider || !(await confirmLeave())) return;
    setProvider(next);
    setDraft(editProfile(settings.profiles[next]));
    setNotice('');
    setAttempted(false);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const activate = submitter instanceof HTMLButtonElement && submitter.value === 'activate';
    const proxy = draft.proxy.trim();
    setNotice('');
    setAttempted(true);
    void mutation.run(async () => {
      if (draft.useProxy && !saved.has_proxy && !proxy) throw new Error('请填写邮件代理地址。');
      const response = await api<MailSettings>(path, {
        data: {
          provider,
          activate,
          host: draft.host.trim(),
          port,
          mode: draft.mode,
          user,
          from: draft.from.trim(),
          password: user ? draft.password : '',
          proxy: draft.useProxy ? proxy || undefined : '',
        },
      });
      setSettings(response);
      setDraft(editProfile(response.profiles[provider]));
      setNotice(
        response.active === provider
          ? '邮件设置已保存，下次发送验证码时生效。'
          : '已保存这套邮箱配置。',
      );
    });
  }

  function openProbeModal() {
    if (!testRecipient.trim()) {
      const fallback = saved.user.includes('@')
        ? saved.user
        : draft.user.trim().includes('@')
          ? draft.user.trim()
          : '';
      if (fallback) setTestRecipient(fallback);
    }
    setTestModalOpen(true);
  }

  function sendProbe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const recipient = testRecipient.trim();
    if (!recipient) return;
    void probeMutation.run(async () => {
      const result = await api<{
        ok: boolean;
        elapsed_ms: number;
        provider: Provider;
        recipient: string;
      }>('/mail-settings/test', {
        data: { provider, recipient },
      });
      setProbeStatus({
        elapsedMs: result.elapsed_ms,
        recipient: result.recipient,
        provider,
      });
      setTestModalOpen(false);
      setNotice(`测试邮件已发送至 ${result.recipient}（耗时 ${result.elapsed_ms}ms）。`);
    });
  }

  const errorMessage = attempted ? mutation.error : '';
  const hasFeedback = Boolean(errorMessage || notice);

  return (
    <>
      <PageHeader
        title="邮件设置"
        description="配置发送注册和密码重置验证码的邮箱。"
        actions={
          <div className="mail-header-status">
            {dirty && <Badge tone="warning">未保存更改</Badge>}
            <Badge tone={settings.active ? 'success' : 'neutral'}>
              {settings.active
                ? '当前发信邮箱：' + providerLabels[settings.active]
                : '尚未选择发信邮箱'}
            </Badge>
          </div>
        }
      />

      <div className="mail-settings-workspace">
        <div className="vb-tray">
          <div role="group" aria-label="选择邮箱配置" className="mail-provider-grid">
            {providers.map((item) => {
              const profile = settings.profiles[item];
              const itemMeta = providerMeta[item];
              const Icon = itemMeta.icon;
              const isSelected = provider === item;
              const isActiveSender = settings.active === item;
              const isConfigured = Boolean(
                profile.has_password || (item === 'custom' && profile.host),
              );
              const hasHost = Boolean(profile.host);
              const endpointText = hasHost
                ? `${profile.host}${profile.port ? `:${profile.port}` : ''}`
                : itemMeta.fallbackEndpoint;

              return (
                <Button
                  key={item}
                  variant="ghost"
                  size="none"
                  aria-label={providerLabels[item]}
                  aria-pressed={isSelected}
                  disabled={mutation.pending}
                  data-selected={isSelected || undefined}
                  data-active-sender={isActiveSender || undefined}
                  className="mail-provider-card"
                  onClick={() => void selectProfile(item)}
                >
                  <span className="mail-provider-icon" aria-hidden="true">
                    <Icon size={16.5} strokeWidth={1.8} />
                  </span>
                  <span className="mail-provider-info">
                    <strong>{providerLabels[item]}</strong>
                    <span
                      className="mail-provider-endpoint"
                      data-mono={hasHost || undefined}
                      translate={hasHost ? 'no' : undefined}
                    >
                      {endpointText}
                    </span>
                  </span>
                  <span
                    className="mail-provider-pill"
                    data-tone={isActiveSender ? 'active' : isConfigured ? 'ready' : 'idle'}
                  >
                    {isActiveSender && <span className="mail-live-dot" aria-hidden="true" />}
                    {isActiveSender ? '发信中' : isConfigured ? '已配置' : '未配置'}
                  </span>
                </Button>
              );
            })}
          </div>
        </div>

        <div className="vb-tray">
          <Card flush className="mail-console-card">
            <div className="mail-console-header">
              <div className="mail-console-heading">
                <h2>{providerLabels[provider]}</h2>
                <span className="mail-heading-divider" aria-hidden="true" />
                <p>{meta.summary}</p>
              </div>
              <div className="mail-console-badges">
                <span className="mail-protocol-chip" translate="no">
                  {draft.mode === 'smtps' ? 'SSL/TLS' : 'STARTTLS'}
                  {port ? ` · ${port}` : ''}
                </span>
                <Badge tone={active ? 'success' : 'neutral'}>
                  {active ? '主发信通道' : '备用预设'}
                </Badge>
              </div>
            </div>

            <Form
              key={provider}
              method="post"
              action="/admin-api/mail-settings"
              className="mail-console-form"
              onSubmit={save}
            >
              <fieldset className="mail-console-section" disabled={mutation.pending}>
                <legend className="sr-only">SMTP 连接</legend>
                <div className="mail-section-bar" aria-hidden="true">
                  <span className="mail-section-heading">SMTP 连接</span>
                  <span className="mail-section-caption">发件地址留空时默认使用发信账号</span>
                </div>

                <div className="mail-form-grid">
                  <TextField
                    label="发信服务器"
                    name="host"
                    icon={<Server size={15} />}
                    placeholder={custom ? '例如 smtp.exmail.qq.com' : undefined}
                    readOnly={!custom}
                    required={custom}
                    value={draft.host}
                    spellCheck={false}
                    autoCapitalize="none"
                    onChange={(event) => change({ host: event.target.value })}
                  />
                  <Select
                    label="连接方式"
                    name="mode"
                    icon={<Shield size={15} aria-hidden="true" />}
                    value={draft.mode}
                    disabled={mutation.pending}
                    onChange={(event) => {
                      const mode = event.target.value === 'smtps' ? 'smtps' : 'starttls';
                      change({ mode, port: ports[mode] });
                    }}
                  >
                    <option value="starttls">连接后加密（STARTTLS）</option>
                    <option value="smtps">直接加密（SSL/TLS）</option>
                  </Select>
                  <TextField
                    label="端口"
                    name="port"
                    type="number"
                    icon={<Hash size={15} />}
                    inputMode="numeric"
                    min={1}
                    max={65535}
                    step={1}
                    required
                    value={draft.port}
                    onChange={(event) => change({ port: event.target.value })}
                  />

                  <TextField
                    label="发信账号"
                    name="user"
                    icon={<AtSign size={15} />}
                    placeholder={
                      provider === 'gmail'
                        ? 'name@gmail.com'
                        : provider === '163'
                          ? 'name@163.com'
                          : '发信邮箱或登录账号'
                    }
                    required={!custom}
                    value={draft.user}
                    spellCheck={false}
                    autoCapitalize="none"
                    onChange={(event) => change({ user: event.target.value })}
                  />
                  <TextField
                    label={passwordLabels[provider]}
                    name="smtp-password"
                    type="password"
                    icon={<KeyRound size={15} />}
                    autoComplete="new-password"
                    placeholder={
                      keepPassword ? '已加密保存，留空沿用原凭据' : '输入授权码或应用专用密码'
                    }
                    required={Boolean(user) && !keepPassword}
                    disabled={custom && !user}
                    value={draft.password}
                    onChange={(event) => change({ password: event.target.value })}
                  />
                  <TextField
                    label="发件地址"
                    name="from"
                    icon={<Send size={15} />}
                    placeholder="留空同发信账号，支持 名称 <邮箱>"
                    required={custom && !user}
                    value={draft.from}
                    spellCheck={false}
                    autoCapitalize="none"
                    onChange={(event) => change({ from: event.target.value })}
                  />
                </div>
              </fieldset>

              <fieldset
                className="mail-console-section mail-console-section-divider"
                disabled={mutation.pending}
              >
                <legend className="sr-only">网络代理</legend>
                <div className="mail-section-bar" aria-hidden="true">
                  <span className="mail-section-heading">网络代理</span>
                  <span className="mail-section-caption">支持 HTTP CONNECT 与 SOCKS5 协议</span>
                </div>

                <div className="mail-form-grid">
                  <div className="ui-field mail-switch-field">
                    <span className="mail-switch-caption" aria-hidden="true">
                      出站连接
                    </span>
                    <div className="mail-switch-control" data-checked={draft.useProxy || undefined}>
                      <Waypoints size={15} className="mail-switch-icon" aria-hidden="true" />
                      <Toggle
                        label="通过代理发信"
                        value={draft.useProxy}
                        disabled={mutation.pending}
                        onChange={(useProxy) => change({ useProxy, proxy: '' })}
                      />
                    </div>
                  </div>

                  <div className="mail-span-2">
                    <TextField
                      key={`${provider}-${draft.useProxy}`}
                      label="代理地址"
                      name="smtp-proxy"
                      type="password"
                      icon={<Lock size={15} />}
                      autoComplete="new-password"
                      disabled={!draft.useProxy}
                      required={draft.useProxy && !saved.has_proxy}
                      placeholder={
                        !draft.useProxy
                          ? '开启左侧代理开关后填写，例如 socks5h://127.0.0.1:1080'
                          : saved.has_proxy
                            ? '已加密保存，留空沿用原代理'
                            : '例如 socks5h://127.0.0.1:1080'
                      }
                      value={draft.proxy}
                      onChange={(event) => change({ proxy: event.target.value })}
                    />
                  </div>
                </div>
              </fieldset>

              {hasFeedback && (
                <div className="mail-console-feedback">
                  <Alert>{errorMessage}</Alert>
                  {notice && <Notice tone="success">{notice}</Notice>}
                </div>
              )}

              <div className="admin-settings-footer mail-console-footer">
                <div className="mail-footer-meta">
                  {probeStatus?.provider === provider && (
                    <span className="story-bento-pill" data-tone="ok">
                      <span className="story-bento-pill-dot vb-live-dot" aria-hidden="true" />
                      <span>最近发信探活成功 · {probeStatus.elapsedMs}ms</span>
                    </span>
                  )}
                  <p className="console-note mail-security-note">
                    <ShieldCheck size={15} aria-hidden="true" />
                    <span>密码与代理凭据仅在服务端加密存储，保存后不会回显明文。</span>
                  </p>
                </div>
                <div className="admin-settings-actions">
                  <Button
                    type="button"
                    disabled={mutation.pending || probeMutation.pending}
                    onClick={openProbeModal}
                  >
                    <Send size={14} aria-hidden="true" />
                    发送测试邮件
                  </Button>
                  {!active && (
                    <Button type="submit" value="save" disabled={mutation.pending}>
                      仅保存配置
                    </Button>
                  )}
                  <Button
                    type="submit"
                    value={active ? 'save' : 'activate'}
                    variant="primary"
                    busy={mutation.pending}
                  >
                    {active ? '保存邮件设置' : '保存并用于发信'}
                  </Button>
                </div>
              </div>
            </Form>
          </Card>
        </div>
      </div>

      {testModalOpen && (
        <Modal
          title="发送测试邮件"
          description={`使用已保存的 ${providerLabels[provider]} 配置发送连通性探活邮件。`}
          onClose={() => {
            if (!probeMutation.pending) setTestModalOpen(false);
          }}
        >
          <Form method="post" action="/admin-api/mail-settings/test" onSubmit={sendProbe}>
            <div className="modal-body">
              {dirty && (
                <Notice>
                  当前存在未保存修改，测试发信将读取服务器已保存的凭据；如需验证新参数请先保存。
                </Notice>
              )}
              <TextField
                label="测试收件邮箱"
                name="recipient"
                type="email"
                icon={<Mail size={15} />}
                placeholder="例如 admin@example.com…"
                required
                value={testRecipient}
                spellCheck={false}
                autoCapitalize="none"
                onChange={(event) => setTestRecipient(event.target.value)}
              />
              <Alert>{probeMutation.error}</Alert>
            </div>
            <div className="modal-footer">
              <Button
                type="button"
                disabled={probeMutation.pending}
                onClick={() => setTestModalOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" variant="primary" busy={probeMutation.pending}>
                立即发送
              </Button>
            </div>
          </Form>
        </Modal>
      )}
    </>
  );
}

export function MailSettingsPage() {
  const [version, setVersion] = useState(0);
  const query = useQuery<MailSettings>(path, version);
  if (!query.data) {
    return (
      <>
        <PageHeader title="邮件设置" description="配置发送注册和密码重置验证码的邮箱。" />
        <Data query={query} onRetry={() => setVersion((previous) => previous + 1)}>
          {() => null}
        </Data>
      </>
    );
  }
  return <MailEditor initial={query.data} />;
}
