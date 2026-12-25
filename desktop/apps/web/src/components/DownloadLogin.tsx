import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, FileInput, FolderOpen, KeyRound, RotateCcw } from 'lucide-react';
import { downloadLogin, type LoginAction, type LoginStatus } from '../api/download-login';
import { publisherError } from '../api/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import { Button, ConfirmationDialog, StatusLabel } from './ui';
import '../styles/download-login.css';

export function DownloadLogin({ publisher }: { publisher: PublisherState }) {
  const account = publisher.snapshot?.account;
  if (account?.workspace_provider !== 'youtube' || !account.session_scope) return null;
  const work = publisher.backgroundWork;
  return (
    <DownloadLoginPanel
      key={account.session_scope}
      scope={account.session_scope}
      blocked={Boolean(publisher.busy || publisher.readError || !publisher.snapshot?.settings)}
      working={Boolean(work?.tasks || work?.branding)}
    />
  );
}

const names = { anonymous: '匿名下载', firefox: '已选择 Firefox', file: '已导入 Cookie' };

function DownloadLoginPanel({
  scope,
  blocked,
  working,
}: {
  scope: string;
  blocked: boolean;
  working: boolean;
}) {
  const [saved, setSaved] = useState<LoginStatus | null>(null);
  const [pending, setPending] = useState<LoginAction | null>('status');
  const [error, setError] = useState('');
  const [step, setStep] = useState<'idle' | 'confirm' | 'clear'>('idle');
  const sequence = useRef(0);
  const active = useRef(false);
  const run = useCallback(
    async (action: LoginAction) => {
      if (active.current) return;
      active.current = true;
      const id = ++sequence.current;
      setPending(action);
      setError('');
      try {
        const status = await downloadLogin(scope, action);
        if (id !== sequence.current) return;
        setSaved(status);
        if (!status.cancelled) setStep(action === 'open_firefox' ? 'confirm' : 'idle');
      } catch (cause) {
        if (id === sequence.current) {
          setError(publisherError(cause));
          if (action === 'clear') setStep('idle');
        }
      } finally {
        if (id === sequence.current) {
          active.current = false;
          setPending(null);
        }
      }
    },
    [scope],
  );
  useEffect(() => {
    void run('status');
    return () => {
      ++sequence.current;
      active.current = false;
    };
  }, [run]);

  const disabled = blocked || working || !!pending;
  const path = saved?.firefox_path;
  const waiting = step === 'confirm';
  return (
    <section className="ui-card download-login" aria-labelledby="download-login-title">
      <div className="download-login-row">
        <div className="download-login-copy">
          <div className="download-login-heading">
            <KeyRound size={17} aria-hidden="true" />
            <h2 id="download-login-title">YouTube 下载登录</h2>
            <span role="status">
              {saved ? (
                <StatusLabel tone={saved.available ? 'neutral' : 'warning'}>
                  {saved.available ? names[saved.mode] : '登录配置不可用'}
                </StatusLabel>
              ) : (
                pending && '正在读取…'
              )}
            </span>
          </div>
          <p className="hint">
            仅供手动和自动任务读取、下载原片。筛选和诊断保持匿名，不影响发布频道。
          </p>
        </div>
        {saved && !waiting && (
          <div className="settings-actions">
            {saved.mode !== 'anonymous' && (
              <Button variant="ghost" disabled={disabled} onClick={() => setStep('clear')}>
                恢复匿名下载
              </Button>
            )}
            <Button
              disabled={disabled}
              busy={pending === 'import'}
              onClick={() => void run('import')}
            >
              <FileInput size={15} aria-hidden="true" />
              {saved.mode === 'file' ? '替换 Cookie 文件' : '导入 Cookie 文件'}
            </Button>
            <Button
              className="settings-accent-action"
              disabled={disabled || !saved.firefox_available}
              busy={pending === 'open_firefox'}
              onClick={() => void run('open_firefox')}
            >
              <ArrowUpRight size={15} aria-hidden="true" />
              打开 Firefox 登录
            </Button>
          </div>
        )}
        {!saved && !pending && <Button onClick={() => void run('status')}>重新读取</Button>}
      </div>
      {saved && !waiting && (
        <div className="download-login-row download-login-path">
          <div className="download-login-location">
            <span>Firefox 安装路径</span>
            <span className="download-login-value" translate="no">
              {path || '未自动找到，请选择安装目录中的 firefox.exe'}
            </span>
            {path && !saved.firefox_available && (
              <span className="error">程序不可用，请重新选择。</span>
            )}
          </div>
          <div className="settings-actions">
            {saved.custom_path && (
              <Button disabled={disabled} variant="ghost" onClick={() => void run('reset_firefox')}>
                <RotateCcw size={14} aria-hidden="true" />
                恢复自动识别
              </Button>
            )}
            <Button
              disabled={disabled}
              busy={pending === 'choose_firefox'}
              onClick={() => void run('choose_firefox')}
            >
              <FolderOpen size={15} aria-hidden="true" />
              选择程序
            </Button>
          </div>
        </div>
      )}
      {waiting && (
        <div className="download-login-row download-login-path">
          <p role="status">
            请在专用 Firefox 窗口登录
            YouTube，关闭该窗口后再确认。下载器将使用这个专用窗口的登录状态。
          </p>
          <div className="settings-actions">
            <Button
              disabled={!!pending}
              onClick={() => {
                setStep('idle');
                setError('');
              }}
            >
              取消
            </Button>
            <Button
              variant="primary"
              disabled={disabled}
              busy={pending === 'use_firefox'}
              onClick={() => void run('use_firefox')}
            >
              确认使用 Firefox
            </Button>
          </div>
        </div>
      )}
      {working && <p className="hint">请先暂停并等待任务结束，再更改下载登录。</p>}
      {saved && !saved.available && (
        <p className="hint">请重新登录 Firefox、导入有效文件或恢复匿名下载。</p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {step === 'clear' && (
        <ConfirmationDialog
          title="恢复匿名下载？"
          busy={pending === 'clear'}
          cancel={() => setStep('idle')}
          confirmDisabled={blocked || working}
          confirmLabel="确认恢复"
          confirm={() => void run('clear')}
        >
          <p>
            后续任务将匿名访问片源。
            {saved?.mode === 'file'
              ? '将移除本机保存的副本，原文件保留。'
              : '如需退出 YouTube，请在专用 Firefox 窗口退出。'}
          </p>
        </ConfirmationDialog>
      )}
    </section>
  );
}
