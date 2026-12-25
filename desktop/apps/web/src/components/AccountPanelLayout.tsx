import { useEffect, useRef, type ReactNode } from 'react';
import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleUserRound,
  Clock3,
  HelpCircle,
  Info,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { AccountStatus } from '../../../../contracts/publisher';
import { PageHeader } from './PageHeader';
import { BrandLockup } from './BrandLockup';
import { Button } from './ui';
import '../styles/account.css';

export function expiry(value: string | null | undefined) {
  if (!value) return '未提供到期时间';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '到期时间暂不可用' : date.toLocaleString('zh-CN');
}

export function AccountPanelLayout({
  account,
  standalone = false,
  online = account?.online,
  busy,
  refresh,
  error,
  message,
  accessLabel,
  accessTone,
  accessExpiry,
  workspaceReady,
  loginExpiresAt,
  email = account?.account?.email,
  authorizationFacts,
  authorizationControls,
  sessionControls,
}: {
  account?: AccountStatus;
  standalone?: boolean;
  online?: boolean;
  busy: boolean;
  refresh: () => void;
  error?: string;
  message?: string;
  accessLabel: string;
  accessTone: 'allowed' | 'warning' | 'unknown';
  accessExpiry: string;
  workspaceReady?: boolean;
  loginExpiresAt?: string | null;
  email?: string;
  authorizationFacts?: ReactNode;
  authorizationControls?: ReactNode;
  sessionControls?: ReactNode;
}) {
  const feedback = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) feedback.current?.focus();
  }, [error]);
  const AccessIcon =
    accessTone === 'allowed' ? CircleCheck : accessTone === 'warning' ? CircleAlert : HelpCircle;
  const sessionFacts = (
    <dl className="account-facts">
      <div>
        <dt>登录有效期</dt>
        <dd>{expiry(loginExpiresAt)}</dd>
      </div>
      <div>
        <dt>本机登录记录</dt>
        <dd>{account?.has_saved_session ? '已保存' : '未保存'}</dd>
      </div>
    </dl>
  );
  return (
    <div className={`account-page${standalone ? ' is-standalone' : ''}`}>
      {standalone ? (
        <header className="account-access-heading">
          <BrandLockup />
          <div>
            <h1>账号与授权</h1>
            <p>查看账号状态，管理此设备的发布授权。</p>
          </div>
        </header>
      ) : (
        <PageHeader
          title="账号与授权"
          description="会员身份与设备安全 · 管理软件登录身份、发布授权与此设备的连接状态"
        />
      )}
      <section className="account-sheet" aria-label="当前软件账号">
        <header className="account-identity">
          <span className="account-identity-badge" aria-hidden="true">
            <CircleUserRound size={19} />
          </span>
          <div className="account-identity-copy">
            <p className="section-kicker">软件账号</p>
            <h2 translate="no">{email ?? '账号信息暂不可用'}</h2>
            <span className={`account-connection ${online ? 'is-online' : 'is-offline'}`}>
              <span aria-hidden="true" />
              {online ? '账号服务已连接' : '账号服务当前离线'}
            </span>
          </div>
          <Button className="account-refresh" disabled={busy} onClick={refresh}>
            <RefreshCw size={16} aria-hidden="true" />
            刷新账号状态
          </Button>
        </header>
        {error && (
          <p ref={feedback} tabIndex={-1} role="alert" className="error account-feedback">
            {error}
          </p>
        )}
        <div className="account-overview">
          <section className="account-authorization" aria-label="发布授权" data-tone={accessTone}>
            <div className="account-authorization-heading">
              <h3>
                <ShieldCheck size={18} aria-hidden="true" />
                发布授权
              </h3>
              <p className="account-access">
                <AccessIcon size={22} aria-hidden="true" />
                {accessLabel}
              </p>
            </div>
            <dl className="account-facts">
              <div>
                <dt>授权有效期</dt>
                <dd>{accessExpiry}</dd>
              </div>
              {authorizationFacts}
              <div>
                <dt>当前工作区</dt>
                <dd>{workspaceReady ? '已载入' : '暂不可用'}</dd>
              </div>
            </dl>
            {authorizationControls}
          </section>
          {standalone ? (
            <details className="account-session-details">
              <summary>
                <Clock3 size={17} aria-hidden="true" />
                <span>当前登录</span>
                <span className="account-session-saved">
                  {account?.has_saved_session ? '已保存到此设备' : '未保存到此设备'}
                </span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              {sessionFacts}
            </details>
          ) : (
            <section className="account-session-card" aria-label="当前登录">
              <h3>
                <Clock3 size={18} aria-hidden="true" />
                当前登录
              </h3>
              <p className="account-session-description">此设备的登录期限与保存状态</p>
              {sessionFacts}
              {sessionControls}
            </section>
          )}
        </div>
        {message && (
          <footer className="account-message" role="status" aria-live="polite" aria-atomic="true">
            <Info size={15} aria-hidden="true" />
            <span>账号反馈：{message}</span>
          </footer>
        )}
      </section>
    </div>
  );
}
