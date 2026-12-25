import { useContext, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Coins,
  LogOut,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  Wallet,
} from 'lucide-react';
import type { AccountStatus } from '../../../../contracts/publisher';
import { accountInitials } from './accountInitials';
import { useBillingCenter } from './PublisherBillingPrices';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui';
import { OverlayVisibilityContext } from './ui/OverlayVisibility';
import { Button as PrimitiveButton } from './ui/primitives/button';

function authorization(account: AccountStatus) {
  const access = account.access;
  const allowed =
    !!access && access.state !== 'suspended' && (access.operatorExempt || access.canStart);
  const label = !access
    ? '授权未知'
    : access.state === 'suspended'
      ? '已停用'
      : access.operatorExempt
        ? '管理员授权'
        : access.canStart
          ? '已授权'
          : '未开通或到期';
  const description = allowed
    ? access.operatorExempt
      ? '管理员授权'
      : '发布业务已开通'
    : !access
      ? '发布授权状态未知'
      : access.state === 'suspended'
        ? '发布业务已停用'
        : '发布业务未开通或已到期';
  const date = access?.expiresAt ? new Date(access.expiresAt) : null;
  const validDate = date && Number.isFinite(date.getTime());
  const expiry = access?.operatorExempt
    ? '不限期限'
    : validDate
      ? `至 ${date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })}`
      : '期限未提供';
  return { label, description, expiry, allowed };
}

export interface YouTubeCreditsSummary {
  points?: string;
  availableCny?: string;
  rate?: string;
}

function formatCompactPoints(raw?: string) {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.includes('.') ? trimmed.replace(/\.?0+$/, '') || '0' : trimmed;
  const [intPart, decPart] = normalized.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decPart ? `${grouped}.${decPart}` : grouped;
}

export function SidebarAccountCard({
  account,
  busy,
  current,
  pointsCurrent = false,
  youtubeCredits,
  openAccount,
  openPoints,
}: {
  account: AccountStatus;
  busy: boolean;
  current: boolean;
  pointsCurrent?: boolean;
  youtubeCredits?: YouTubeCreditsSummary | null;
  openAccount: () => void;
  openPoints: () => void;
}) {
  const billing = useBillingCenter();
  const summaryId = useId();
  const pointsId = useId();
  const email = account.account?.email ?? '账号信息暂不可用';
  const avatarInitial = accountInitials(account.account?.email, 1);
  const access = authorization(account);
  const walletState = billing.statuses.wallet;
  const balance = billing.wallet?.availableCredits;
  const amount =
    balance === undefined
      ? walletState.busy
        ? '读取中…'
        : walletState.error
          ? '读取失败'
          : '暂不可用'
      : balance.toLocaleString('zh-CN');
  const balanceNote =
    balance === undefined
      ? walletState.error || amount
      : walletState.error
        ? '余额暂未刷新，显示上次读取结果'
        : walletState.stale
          ? '余额待更新'
          : '已读取当前账号可用积分';
  const isYoutube = account.workspace_provider === 'youtube';
  const AccessIcon = access.allowed ? ShieldCheck : ShieldAlert;
  const ytPointsFormatted = formatCompactPoints(youtubeCredits?.points);
  return (
    <section
      className={`sidebar-account${isYoutube ? ' is-youtube-account' : ''}`}
      aria-label="当前软件账号"
    >
      <Button
        variant="ghost"
        className="sidebar-identity"
        aria-current={current ? 'page' : undefined}
        aria-label="查看当前账号资料"
        aria-describedby={summaryId}
        disabled={busy}
        title={
          busy
            ? '当前操作正在处理，完成后可查看账号资料。'
            : `${email}\n${access.description} · ${access.expiry}`
        }
        onClick={openAccount}
      >
        <span className="sidebar-identity-heading">
          <span className="user-avatar" aria-hidden="true">
            {isYoutube ? (
              <AccessIcon size={21} strokeWidth={1.8} aria-hidden="true" />
            ) : avatarInitial ? (
              <span className="user-avatar-initial">{avatarInitial}</span>
            ) : (
              <UserRound size={16} />
            )}
          </span>
          <span className="sidebar-account-copy">
            <strong className="account-email" translate="no">
              {email}
            </strong>
            {isYoutube && (
              <span className="sidebar-access-line">
                <span className={`sidebar-yt-badge${access.allowed ? ' is-ok' : ''}`}>
                  {access.label}
                </span>
                {account.access?.expiresAt && access.allowed && !account.access.operatorExempt && (
                  <span className="sidebar-access-until" translate="no">
                    {access.expiry}
                  </span>
                )}
              </span>
            )}
          </span>
          {!isYoutube && (
            <ChevronRight
              size={14}
              strokeWidth={1.85}
              className="sidebar-row-chevron"
              aria-hidden="true"
            />
          )}
        </span>
        {!isYoutube && (
          <span className="sidebar-account-meta">
            <span className={`sidebar-authorization${access.allowed ? ' is-authorized' : ''}`}>
              <ShieldCheck size={14} aria-hidden="true" />
              {access.label}
            </span>
            <span className="sidebar-account-expiry">{access.expiry}</span>
          </span>
        )}
      </Button>
      <span id={summaryId} className="sr-only">
        {email}，{access.description}，{access.expiry}
      </span>
      {isYoutube ? (
        <>
          <div className="sidebar-account-sep" aria-hidden="true" />
          <Button
            variant="ghost"
            className="sidebar-wallet is-youtube-wallet"
            aria-label="积分中心"
            aria-describedby={ytPointsFormatted !== undefined ? pointsId : undefined}
            aria-current={pointsCurrent ? 'page' : undefined}
            title={
              ytPointsFormatted === undefined
                ? '打开积分中心'
                : `可用积分 ${ytPointsFormatted} · 打开积分中心`
            }
            data-active={pointsCurrent || undefined}
            disabled={busy}
            onClick={openPoints}
          >
            <span className="sidebar-wallet-label">
              <Coins
                size={16}
                strokeWidth={1.85}
                className="sidebar-yt-wallet-svg"
                aria-hidden="true"
              />
              <span>{ytPointsFormatted !== undefined ? '可用积分' : '积分中心'}</span>
            </span>
            {ytPointsFormatted !== undefined && (
              <strong id={pointsId} className="sidebar-yt-points-num" translate="no">
                {ytPointsFormatted}
              </strong>
            )}
          </Button>
        </>
      ) : (
        <Button
          variant="ghost"
          className="sidebar-wallet"
          aria-label="查看可用积分与积分中心"
          disabled={busy}
          title={
            busy
              ? '当前操作正在处理，完成后可查看积分中心。'
              : `可用积分：${amount}${balance === undefined ? '' : ' 积分'}\n${balanceNote}，前往积分中心核对。`
          }
          onClick={openPoints}
          data-stale={
            (balance !== undefined && (walletState.stale || !!walletState.error)) || undefined
          }
        >
          <span className="sidebar-wallet-label">
            <Wallet size={15} aria-hidden="true" />
            <span>可用积分</span>
          </span>
          <span
            className="sidebar-wallet-value"
            data-long={(balance !== undefined && balance >= 1e9) || undefined}
          >
            <strong translate="no">{amount}</strong>
            {balance !== undefined && <small>积分</small>}
            <ArrowUpRight size={13} aria-hidden="true" />
          </span>
        </Button>
      )}
    </section>
  );
}

export function WorkspaceAccountMenu({
  account,
  busy,
  openAccount,
  openPoints,
  openSettings,
  logout,
}: {
  account: AccountStatus | null;
  busy: boolean;
  openAccount: () => void;
  openPoints: () => void;
  openSettings: () => void;
  logout: () => void;
}) {
  const visible = useContext(OverlayVisibilityContext);
  const inactive = busy || !visible;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const actionClosingRef = useRef(false);
  const identityId = useId();

  useEffect(() => {
    if (inactive) setOpen(false);
  }, [inactive]);

  const email = account?.account?.email ?? '';
  const initials = accountInitials(email);

  const youtube = account?.workspace_provider === 'youtube';
  const selectAction = (action: () => void) => {
    actionClosingRef.current = true;
    flushSync(() => setOpen(false));
    // The menu item is unmounted before a draft/confirmation dialog records focus.
    trigger.current?.focus({ preventScroll: true });
    action();
  };

  return (
    <div className="workspace-account-menu" data-youtube={youtube || undefined}>
      <DropdownMenu
        open={open && !inactive}
        onOpenChange={(next) => {
          if (!inactive) setOpen(next);
          else setOpen(false);
        }}
      >
        <DropdownMenuTrigger asChild>
          <PrimitiveButton
            ref={trigger}
            variant="ghost"
            size="none"
            className="workspace-account-trigger"
            aria-label="账号菜单"
            aria-describedby={identityId}
            disabled={busy}
          >
            <span className="workspace-account-initials" aria-hidden="true" translate="no">
              {initials || <UserRound size={16} aria-hidden="true" />}
            </span>
            {youtube && <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />}
          </PrimitiveButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          aria-label="账号操作"
          className="workspace-account-popup ui-choice-list workspace-account-options"
          onCloseAutoFocus={(event) => {
            if (actionClosingRef.current) {
              actionClosingRef.current = false;
              event.preventDefault();
            }
          }}
        >
          {youtube && email && (
            <DropdownMenuLabel className="workspace-menu-identity" translate="no">
              {email}
            </DropdownMenuLabel>
          )}
          <DropdownMenuItem onSelect={() => selectAction(openAccount)}>
            <ShieldCheck size={16} aria-hidden="true" />
            账号与授权
          </DropdownMenuItem>
          {youtube && (
            <>
              <DropdownMenuItem onSelect={() => selectAction(openPoints)}>
                <Coins size={16} aria-hidden="true" />
                积分中心
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => selectAction(openSettings)}>
                <Settings size={16} aria-hidden="true" />
                应用设置
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="workspace-account-logout"
            onSelect={() => selectAction(logout)}
          >
            <LogOut size={16} aria-hidden="true" />
            退出登录
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <span id={identityId} className="sr-only">
        {email || '软件账号'}
      </span>
    </div>
  );
}
