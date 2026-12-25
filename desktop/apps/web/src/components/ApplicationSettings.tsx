import { DownloadLogin } from './DownloadLogin';
import { SourceNetworkButton } from './SourceNetwork';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Copy,
  Folder,
  FolderInput,
  Globe,
  HardDrive,
  Network,
  Save,
} from 'lucide-react';
import type { useSettings } from '../hooks/useSettings';
import type { PublisherState } from '../hooks/usePublisher';
import { useDraftRegistration } from '../hooks/useDraftNavigation';
import { useTransientMessage } from '../hooks/useTransientMessage';
import { publisherApi } from '../api/publisher';
import { PageHeader } from './PageHeader';
import { Button, Card, Segmented, StatusLabel, TextField } from './ui';
import { ApplicationUpdateCard } from './SoftwareUpdates';
import '../styles/application.css';

function CopyPath({ value }: { value: string }) {
  const [message, setMessage] = useTransientMessage();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const copy = async () => {
    setBusy(true);
    setMessage('');
    try {
      await navigator.clipboard.writeText(value);
      if (mounted.current) setMessage('已复制');
    } catch {
      if (mounted.current) setMessage('复制未完成，请重试或手动选择内容。');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <>
      <Button disabled={!value} busy={busy} busyLabel="正在复制…" onClick={() => void copy()}>
        <Copy size={14.5} aria-hidden="true" />
        复制路径
      </Button>
      <span className="settings-copy-feedback" role="status" aria-live="polite">
        {message}
      </span>
    </>
  );
}

function StorageSettings({ publisher }: { publisher: PublisherState }) {
  const path = publisher.snapshot?.settings?.output_dir;
  const work = publisher.backgroundWork;
  const working = Boolean(work?.tasks || work?.branding);
  const [message, setMessage] = useTransientMessage();
  const [error, setError] = useState('');
  const change = async () => {
    setMessage('');
    setError('');
    const result = await publisher.perform(publisherApi.chooseOutput, setError);
    if (result.ok)
      setMessage(
        result.value === path ? '保存位置未更改。' : '保存位置已更新，新任务将使用此目录。',
      );
  };
  return (
    <Card
      className="settings-bento-card settings-storage"
      title="本地存储"
      icon={<HardDrive size={17} />}
    >
      <h3>下载与生成文件保存目录</h3>
      <div className="settings-path-box" data-empty={!path || undefined}>
        <Folder size={16} aria-hidden="true" />
        <p
          className={`settings-path-value${path ? ' ui-technical-text' : ''}`}
          translate={path ? 'no' : undefined}
        >
          {path || '保存位置暂不可用'}
        </p>
      </div>
      <p className="hint">更改后立即生效，仅用于新任务。已有文件不会移动。</p>
      {!path && <p className="hint">请先检查账号与工作区状态。</p>}
      {working && <p className="hint">请先暂停并等待任务结束，再更改保存位置。</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="settings-feedback" role="status">
          {message}
        </p>
      )}
      <footer className="form-actions settings-actions">
        <Button
          className="settings-accent-action"
          disabled={!path || publisher.busy || working}
          onClick={() => void change()}
        >
          <FolderInput size={15} aria-hidden="true" />
          更改保存位置
        </Button>
        <Button
          disabled={!path || publisher.busy}
          onClick={() => {
            setError('');
            void publisher.perform(() => publisherApi.openFolder(), setError);
          }}
        >
          <ArrowUpRight size={15} aria-hidden="true" />
          打开保存文件夹
        </Button>
        <CopyPath value={path ?? ''} />
      </footer>
    </Card>
  );
}

function validProxy(value: string) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.href.includes('?') &&
      !url.href.includes('#')
    );
  } catch {
    return false;
  }
}

function NetworkSettings({ publisher }: { publisher: PublisherState }) {
  const settings = publisher.snapshot?.settings;
  const available = Boolean(settings);
  const [edited, setEdited] = useState<string | null>(null);
  const proxy = edited ?? settings?.proxy ?? '';
  const dirty = proxy !== (settings?.proxy ?? '');
  const [message, setMessage] = useTransientMessage();
  const [error, setError] = useState('');
  const [validation, setValidation] = useState('');
  const proxyInput = useRef<HTMLInputElement>(null);
  const work = publisher.backgroundWork;
  const working = Boolean(work?.tasks || work?.branding);
  const busy = publisher.busy || working;
  const savedProxy = settings?.proxy?.trim() ?? '';
  const change = (value: string | null) => {
    setEdited(value);
    setMessage('');
    setError('');
    setValidation('');
  };
  const save = async () => {
    if (!dirty) return true;
    if (busy || !available) return false;
    if (!validProxy(proxy.trim())) {
      setValidation('请输入不含凭据、路径或查询参数的 HTTP / HTTPS 代理地址。');
      proxyInput.current?.focus();
      return false;
    }
    setMessage('');
    setError('');
    const result = await publisher.perform(
      () => publisherApi.saveServices({ proxy }, ''),
      setError,
    );
    if (result.ok) {
      setEdited(null);
      setMessage('网络设置已保存。');
    }
    return result.ok;
  };
  useDraftRegistration(dirty, save, () => change(null));
  return (
    <Card
      className="settings-bento-card settings-network-card"
      title="网络与代理"
      icon={<Network size={17} />}
      actions={
        <StatusLabel tone={!available ? 'warning' : savedProxy ? 'success' : 'neutral'}>
          {!available
            ? '网络设置暂不可用'
            : savedProxy
              ? '已指定服务代理'
              : '已保存配置：未单独设置代理'}
        </StatusLabel>
      }
    >
      <form
        className="settings-network-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="settings-network-field">
          <TextField
            label="服务代理"
            icon={<Globe size={15} />}
            id="service-proxy"
            ref={proxyInput}
            value={proxy}
            error={validation}
            disabled={busy || !available}
            placeholder="例如 http://127.0.0.1:7890…"
            autoComplete="off"
            spellCheck={false}
            hint="用于 AI 生成、片源下载、上传和登录后的软件更新。保存后从下次下载起生效。仅支持不含凭据、路径和查询参数的 HTTP / HTTPS 地址。留空时使用系统代理或直连。"
            onChange={(event) => change(event.target.value)}
          />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {!available && <p className="hint">请先检查账号与工作区状态，再修改网络配置。</p>}
          {working && <p className="hint">有任务运行时不能更改网络配置，请先暂停并等待结束。</p>}
        </div>

        <footer className="settings-network-footer">
          <SourceNetworkButton
            snapshot={publisher.snapshot}
            disabled={dirty || !!publisher.readError || !available}
          />
          <Button disabled={busy || !available || !proxy} onClick={() => change('')}>
            <Globe size={15} aria-hidden="true" />
            使用系统网络
          </Button>
          <span role="status" aria-live="polite">
            {message || (dirty ? '有尚未保存的修改' : '')}
          </span>
          <div className="form-actions settings-actions">
            {dirty && (
              <Button disabled={busy} onClick={() => change(null)}>
                放弃修改
              </Button>
            )}
            <Button type="submit" variant="primary" disabled={!dirty || busy || !available}>
              <Save size={14} aria-hidden="true" />
              保存网络设置
            </Button>
          </div>
        </footer>
      </form>
    </Card>
  );
}

export function ApplicationSettings({
  preferences,
  publisher,
}: {
  preferences: ReturnType<typeof useSettings>;
  publisher: PublisherState;
}) {
  return (
    <div className="application-settings-page">
      <PageHeader
        title="应用设置"
        description="管理界面外观、本地素材保存目录、网络代理与软件版本"
      />

      <section className="ui-card settings-appearance" aria-labelledby="settings-appearance-label">
        <div className="settings-appearance-bar">
          <div className="settings-appearance-copy">
            <h2 id="settings-appearance-label">界面外观</h2>
            <p className="hint">切换后立即生效，下次启动自动保留。</p>
          </div>
          {preferences.settings ? (
            <Segmented
              label="外观"
              value={preferences.settings.theme}
              onChange={(nextTheme) => {
                if (nextTheme !== preferences.settings?.theme || preferences.error)
                  void preferences.changeTheme(nextTheme);
              }}
              disabled={preferences.busy}
              options={[
                { value: 'system', label: '跟随系统' },
                { value: 'light', label: '浅色' },
                { value: 'dark', label: '深色' },
              ]}
            />
          ) : (
            !preferences.error && <p role="status">正在读取本地设置…</p>
          )}
        </div>
        {preferences.error && (
          <p className="error" role="alert">
            {preferences.error}
          </p>
        )}
        {!preferences.settings && preferences.error && (
          <Button disabled={preferences.busy} onClick={() => void preferences.reload()}>
            重试读取设置
          </Button>
        )}
      </section>

      <div className="application-bento-grid">
        <StorageSettings publisher={publisher} />
        <NetworkSettings publisher={publisher} />
      </div>
      <DownloadLogin publisher={publisher} />
      <ApplicationUpdateCard
        youtube={publisher.snapshot?.account.workspace_provider === 'youtube'}
      />
    </div>
  );
}
