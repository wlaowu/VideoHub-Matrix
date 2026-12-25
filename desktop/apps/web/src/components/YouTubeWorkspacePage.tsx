import { useEffect, useId, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  CircleUserRound,
  KeyRound,
  LogOut,
  Monitor,
  ReceiptText,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Wallet,
} from 'lucide-react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import { accountInitials } from './accountInitials';
import {
  type AccessEntries,
  type AccessStatus,
  youtubeAccess,
  youtubeAccountError,
} from '../api/youtubeAccess';
import {
  Button,
  ConfirmationDialog,
  Input,
  LoadingState,
  Notice,
  PageHeader,
  Pagination,
  PasswordField,
  StatusLabel,
} from './ui';
import { SplitDecimal } from './ui/SplitDecimal';
import '../styles/account.css';

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : dateFormat.format(date);
}

function formatExpiry(value: string | null | undefined) {
  if (!value) return '未提供到期时间';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '到期时间暂不可用' : dateFormat.format(date);
}

type StatusListener = (status: AccessStatus | null) => void;
type WorkspaceRecovery = { busy: boolean; error?: string; retry: () => void };

function useWorkspaceRead(onStatus?: StatusListener) {
  const [read, setRead] = useState<{
    phase: 'loading' | 'error' | 'ready';
    value?: AccessStatus | null;
  }>({
    phase: 'loading',
  });
  const [attempt, setAttempt] = useState(0);

  function refresh() {
    setRead((current) => ({ ...current, phase: 'loading' }));
    setAttempt((current) => current + 1);
  }

  useEffect(() => {
    let active = true;
    void youtubeAccess.status().then(
      (value) => {
        if (!active) return;
        setRead({ phase: 'ready', value });
        onStatus?.(value);
      },
      () => {
        if (!active) return;
        setRead((current) => ({ ...current, phase: 'error' }));
        onStatus?.(null);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, onStatus]);

  return { read, refresh, attempt };
}

export default function YouTubeWorkspacePage({
  section,
  snapshot,
  onLogout,
  onStatus,
  recovery,
}: {
  section: 'account' | 'points';
  snapshot: PublisherSnapshot | null;
  onLogout?: () => void;
  onStatus?: StatusListener;
  recovery?: WorkspaceRecovery;
}) {
  if (section === 'points') {
    return (
      <YouTubePointsCenter
        key={snapshot?.account.session_scope}
        settings={snapshot?.settings}
        onStatus={onStatus}
      />
    );
  }
  return (
    <YouTubeAccount
      onStatus={onStatus}
      recovery={recovery}
      key={snapshot?.account.session_scope}
      snapshot={snapshot}
      onLogout={onLogout}
    />
  );
}

const accessLabels = {
  active: '已激活',
  pending: '等待管理员审核',
  rejected: '审核未通过',
  activation: '待激活本机',
  expired: '卡密已到期',
  disabled: '卡密已停用',
  other_device: '卡密已绑定其他设备',
};

const balanceUnavailable = '积分查询暂不可用，请稍后重试。';

function YouTubeAccount({
  snapshot,
  onLogout,
  onStatus,
  recovery,
}: {
  snapshot: PublisherSnapshot | null;
  onLogout?: () => void;
  onStatus?: StatusListener;
  recovery?: WorkspaceRecovery;
}) {
  const { read, refresh } = useWorkspaceRead(onStatus);
  const [changing, setChanging] = useState(false);
  const [action, setAction] = useState<'password' | 'devices' | null>(null);
  const [passwordChanged, setPasswordChanged] = useState(false);
  const [otherDevicesRevoked, setOtherDevicesRevoked] = useState(false);
  const [actionError, setActionError] = useState('');
  const [passwordErrors, setPasswordErrors] = useState<{
    current?: string;
    next?: string;
    confirm?: string;
  }>({});
  const passwordForm = useId();
  const status = read.value;
  const member = status?.access === 'active' ? status : null;
  const sessions = member?.sessions ?? [];
  const login = sessions.find((session) => session.current);
  const email = status?.email ?? snapshot?.account.account?.email;
  const initials = accountInitials(email);
  const online = read.phase !== 'error' && status != null;
  const canManage = !!member && read.phase !== 'error';
  const busy = action !== null || !!recovery?.busy;
  const readError =
    read.phase === 'error'
      ? '暂时无法读取账号状态，请刷新后重试。'
      : read.phase === 'ready' && status === null
        ? '登录会话已过期，请重新登录。'
        : undefined;
  const accessLabel = status
    ? accessLabels[status.access]
    : read.phase === 'loading'
      ? '正在读取授权…'
      : '授权状态未知';

  function clearFeedback() {
    setActionError('');
    setPasswordChanged(false);
    setOtherDevicesRevoked(false);
  }

  async function logoutOthers() {
    if (busy) return;
    clearFeedback();
    setAction('devices');
    try {
      await youtubeAccess.logoutOthers();
      setOtherDevicesRevoked(true);
      refresh();
    } catch {
      setActionError('暂时无法退出其他设备，请重试。');
    } finally {
      setAction(null);
    }
  }

  return (
    <div className="yt-center-page yt-account-page" data-view="account">
      <PageHeader title="账号与授权" description="管理工作台登录账号、本机发布授权与登录设备" />

      <section className="yt-center-card yt-account-identity-bar" aria-label="当前软件账号">
        <div className="yt-account-identity">
          <span className="yt-account-avatar" aria-hidden="true" translate="no">
            {initials || <CircleUserRound size={24} />}
          </span>
          <div className="yt-account-identity-copy">
            <div className="yt-account-identity-title">
              <h2 translate="no">{email ?? '账号信息暂不可用'}</h2>
              <StatusLabel tone={online ? 'success' : 'warning'}>
                {online ? '账号服务已连接' : '账号服务当前离线'}
              </StatusLabel>
            </div>
            <p>
              {login?.expires ? (
                <>
                  当前会话有效至{' '}
                  <time dateTime={login.expires} translate="no">
                    {formatDate(login.expires)}
                  </time>
                </>
              ) : (
                '当前会话有效期暂不可用'
              )}
            </p>
          </div>
        </div>
        <div className="yt-account-identity-actions">
          <Button disabled={read.phase === 'loading' || busy} onClick={recovery?.retry ?? refresh}>
            <RefreshCw size={14} aria-hidden="true" />
            刷新状态
          </Button>
          {member && (
            <Button
              disabled={!canManage || busy}
              onClick={() => {
                clearFeedback();
                setChanging(true);
              }}
            >
              <KeyRound size={14} aria-hidden="true" />
              修改密码
            </Button>
          )}
          {onLogout && (
            <Button className="yt-account-exit" variant="ghost" disabled={busy} onClick={onLogout}>
              <LogOut size={14} aria-hidden="true" />
              退出登录
            </Button>
          )}
        </div>
      </section>

      {recovery?.error && <Notice tone="error">{recovery.error}</Notice>}
      {readError && <Notice tone="error">{readError}</Notice>}
      {passwordChanged && (
        <Notice tone="success" announce>
          密码已修改，其他设备已退出。
        </Notice>
      )}

      <div className="yt-account-bento-grid">
        <section className="yt-center-card yt-license-card" aria-label="发布授权">
          <header className="yt-card-heading">
            <div className="yt-card-heading-lead">
              <Shield size={17} aria-hidden="true" />
              <h2>本机发布授权</h2>
            </div>
            <span
              className="yt-license-badge"
              data-tone={member ? 'ok' : status ? 'warn' : 'neutral'}
            >
              {accessLabel}
            </span>
          </header>
          <dl className="yt-license-facts">
            <div>
              <dt>授权状态</dt>
              <dd>{member ? '本机卡密授权已生效' : accessLabel}</dd>
            </div>
            <div>
              <dt>激活时间</dt>
              <dd translate="no">{member ? formatDate(member.activated_at) : '—'}</dd>
            </div>
            <div>
              <dt>授权有效期</dt>
              <dd translate={member?.expires_at ? 'no' : undefined}>
                {formatExpiry(member?.expires_at)}
              </dd>
            </div>
          </dl>
        </section>

        <section className="yt-center-card yt-devices-card" aria-label="设备与登录">
          <header className="yt-card-heading">
            <div className="yt-card-heading-lead">
              <Monitor size={17} aria-hidden="true" />
              <h2>登录设备管理</h2>
            </div>
            {sessions.some((session) => !session.current) && (
              <Button
                disabled={!canManage || busy || read.phase === 'loading'}
                busy={action === 'devices'}
                busyLabel="正在退出其他设备…"
                onClick={logoutOthers}
              >
                退出其他设备
              </Button>
            )}
          </header>
          {sessions.length ? (
            <ul className="yt-device-list">
              {sessions.map((session, index) => (
                <li key={index} className="yt-device-record" data-current={session.current}>
                  <span className="yt-record-icon" aria-hidden="true">
                    <Monitor size={17} />
                  </span>
                  <div className="yt-device-copy">
                    <div className="yt-device-title">
                      <strong>{session.device || '未命名设备'}</strong>
                      {session.current && <StatusLabel tone="success">本机</StatusLabel>}
                    </div>
                    <p>
                      {session.current ? '当前激活设备' : '其他登录设备'}
                      <span className="yt-device-expiry">
                        有效至{' '}
                        <time dateTime={session.expires} translate="no">
                          {formatDate(session.expires)}
                        </time>
                      </span>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="yt-device-empty">
              {read.phase === 'loading' ? '正在同步登录设备会话…' : '暂无设备会话记录。'}
            </p>
          )}
          {actionError && !changing && (
            <p className="yt-device-feedback error" role="alert">
              {actionError}
            </p>
          )}
          {otherDevicesRevoked && (
            <p className="yt-device-feedback" role="status">
              其他设备已退出。
            </p>
          )}
        </section>
      </div>

      {changing && (
        <ConfirmationDialog
          className="youtube-password-dialog"
          title="修改密码"
          icon={<KeyRound size={17} aria-hidden="true" />}
          confirmLabel={busy ? '正在保存…' : '保存密码'}
          formId={passwordForm}
          cancel={() => {
            setActionError('');
            setPasswordErrors({});
            setChanging(false);
          }}
          busy={busy}
          initialFocus="input"
        >
          <form
            id={passwordForm}
            className="youtube-password-form"
            noValidate
            onInvalidCapture={(event) => event.preventDefault()}
            onChange={() => {
              setActionError('');
              setPasswordErrors({});
            }}
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy) return;
              const form = event.currentTarget;
              const values = new FormData(form);
              const current = String(values.get('current') ?? '');
              const next = String(values.get('next') ?? '');
              const confirmValue = String(values.get('confirm') ?? '');
              const currentField = form.querySelector<HTMLInputElement>('[name="current"]');
              const nextField = form.querySelector<HTMLInputElement>('[name="next"]');
              const confirm = form.querySelector<HTMLInputElement>('[name="confirm"]');
              if (!current) {
                setPasswordErrors({ current: '请输入当前密码。' });
                currentField?.focus();
                return;
              }
              if (!next) {
                setPasswordErrors({ next: '请输入新密码。' });
                nextField?.focus();
                return;
              }
              if ([...next].length < 8) {
                setPasswordErrors({ next: '新密码至少需要 8 个字符。' });
                nextField?.focus();
                return;
              }
              if (next !== confirmValue) {
                setPasswordErrors({ confirm: '两次填写的新密码不一致。' });
                confirm?.focus();
                return;
              }
              setAction('password');
              setPasswordErrors({});
              setActionError('');
              try {
                await youtubeAccess.changePassword(current, next);
                setPasswordChanged(true);
                setChanging(false);
                refresh();
              } catch (failure) {
                setActionError(youtubeAccountError(failure, '密码未修改，请核对当前密码后重试。'));
              } finally {
                setAction(null);
              }
            }}
          >
            {actionError && <Notice tone="error">{actionError}</Notice>}
            <PasswordField
              label="当前密码"
              name="current"
              placeholder="输入当前密码"
              error={passwordErrors.current}
              autoComplete="current-password"
              required
              disabled={busy}
            />
            <PasswordField
              label="新密码"
              name="next"
              placeholder="设置新密码"
              hint="至少 8 个字符"
              error={passwordErrors.next}
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
              disabled={busy}
            />
            <PasswordField
              label="确认新密码"
              name="confirm"
              placeholder="再次输入新密码"
              error={passwordErrors.confirm}
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
              disabled={busy}
            />
          </form>
        </ConfirmationDialog>
      )}
    </div>
  );
}

type LedgerFilter = 'all' | 'usage' | 'receipt' | 'refund';

const ledgerFilters: { id: LedgerFilter; label: string }[] = [
  { id: 'all', label: '全部流水' },
  { id: 'usage', label: '消费扣减' },
  { id: 'receipt', label: '充值入账' },
  { id: 'refund', label: '退回记录' },
];

const entryLabels = new Map([
  ['receipt', '充值'],
  ['consumption', '消费'],
  ['usage', '消费'],
  ['refund', '退款'],
]);

function classifyEntryBucket(kind: string): Exclude<LedgerFilter, 'all'> {
  if (kind === 'receipt') return 'receipt';
  if (kind === 'refund') return 'refund';
  return 'usage';
}

function sumDecimalMagnitudes(values: string[]): string {
  if (values.length === 0) return '0';
  const parsed = values.map((raw) => {
    const unsigned = raw.trim().replace(/^[+-]/, '');
    const [whole = '0', frac = ''] = unsigned.split('.');
    return { whole, frac };
  });
  const scale = parsed.reduce((max, item) => Math.max(max, item.frac.length), 0);
  let total = 0n;
  for (const { whole, frac } of parsed) {
    total += BigInt(whole + frac.padEnd(scale, '0'));
  }
  if (scale === 0 || total === 0n) return total.toString();
  const digits = total.toString().padStart(scale + 1, '0');
  const intPart = digits.slice(0, -scale);
  const fracPart = digits.slice(-scale).replace(/0+$/, '');
  return fracPart ? `${intPart}.${fracPart}` : intPart;
}

function billingDescription(settings: PublisherSnapshot['settings'] | undefined) {
  if (!settings) return '这里只显示平台积分余额与历史流水';
  const channels = settings.ai_channels;
  const textOnPlatform = !channels || channels.text.preset === 'platform';
  const imageOnPlatform = !channels || channels.image.preset === 'platform';
  if (textOnPlatform && imageOnPlatform) return '当前文案和封面均使用平台积分';
  if (!textOnPlatform && !imageOnPlatform)
    return '当前文案和封面均由自定义服务商计费，不扣平台积分';
  return textOnPlatform
    ? '当前仅文案使用平台积分，封面由自定义服务商计费'
    : '当前仅封面使用平台积分，文案由自定义服务商计费';
}

function YouTubePointsCenter({
  settings,
  onStatus,
}: {
  settings: PublisherSnapshot['settings'] | undefined;
  onStatus?: StatusListener;
}) {
  const { read, refresh } = useWorkspaceRead(onStatus);
  const [pages, setPages] = useState<AccessEntries[]>([]);
  const [page, setPage] = useState(1);
  const [request, setRequest] = useState<{ before?: string; page: number; nonce: number }>({
    page: 1,
    nonce: 0,
  });
  const [entriesPhase, setEntriesPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [filter, setFilter] = useState<LedgerFilter>('all');
  const [search, setSearch] = useState('');

  const member = read.value?.access === 'active' ? read.value : undefined;
  const balanceError =
    read.phase === 'error' ||
    (read.phase === 'ready' && (member?.balance_error || member?.points === undefined));
  const pointsKnown = !balanceError && member?.points !== undefined;
  const current = pages[page - 1];
  const isMultiPage = pages.length > 1 || Boolean(current?.next_cursor);

  useEffect(() => {
    let active = true;
    void youtubeAccess.entries(request.before).then(
      (entries) => {
        if (!active) return;
        setPages((previous) =>
          request.page === 1 && !request.before ? [entries] : [...previous, entries],
        );
        setPage(request.page);
        setEntriesPhase('ready');
      },
      () => {
        if (active) setEntriesPhase('error');
      },
    );
    return () => {
      active = false;
    };
  }, [request]);

  function loadEntries(before: string | undefined, target: number) {
    setEntriesPhase('loading');
    setRequest((prev) => ({ before, page: target, nonce: prev.nonce + 1 }));
  }

  function refreshAll() {
    refresh();
    setPages([]);
    setPage(1);
    setFilter('all');
    setSearch('');
    loadEntries(undefined, 1);
  }

  function changePage(target: number) {
    if (target <= pages.length) {
      setPage(target);
    } else if (current?.next_cursor) {
      loadEntries(current.next_cursor, target);
    }
  }

  const ledgerSummary = useMemo(() => {
    if (!current) return null;
    const receipts: string[] = [];
    const usages: string[] = [];
    const refunds: string[] = [];
    for (const item of current.entries) {
      const bucket = classifyEntryBucket(item.kind);
      if (bucket === 'receipt') receipts.push(item.points);
      else if (bucket === 'refund') refunds.push(item.points);
      else usages.push(item.points);
    }
    return {
      allCount: current.entries.length,
      receiptCount: receipts.length,
      usageCount: usages.length,
      refundCount: refunds.length,
      receiptTotal: sumDecimalMagnitudes(receipts),
      usageTotal: sumDecimalMagnitudes(usages),
    };
  }, [current]);

  const filteredEntries = useMemo(() => {
    if (!current) return [];
    const q = search.trim().toLowerCase();
    return current.entries.filter((entry) => {
      if (filter !== 'all' && classifyEntryBucket(entry.kind) !== filter) return false;
      if (q && !entry.id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [current, filter, search]);

  const offset = pages.slice(0, page - 1).reduce((count, item) => count + item.entries.length, 0);
  const scopePrefix = isMultiPage ? '本页 ' : '';
  const hasFilter = filter !== 'all' || search.trim().length > 0;

  const filterCounts: Record<LedgerFilter, number> = {
    all: ledgerSummary?.allCount ?? 0,
    usage: ledgerSummary?.usageCount ?? 0,
    receipt: ledgerSummary?.receiptCount ?? 0,
    refund: ledgerSummary?.refundCount ?? 0,
  };

  return (
    <div className="yt-center-page yt-credits-page" data-view="credits">
      <PageHeader
        title="积分中心"
        description={billingDescription(settings)}
        actions={
          <Button disabled={read.phase === 'loading'} onClick={refreshAll}>
            <RefreshCw size={14} aria-hidden="true" />
            刷新积分
          </Button>
        }
      />

      <section className="yt-center-card yt-bento-tray" aria-label="发布积分">
        <div className="yt-bento-grid">
          <div className="yt-bento-cell">
            <span className="yt-bento-icon is-blue" aria-hidden="true">
              <Wallet size={16.5} strokeWidth={1.85} />
            </span>
            <div className="yt-bento-body">
              <span className="yt-bento-label">可用积分余额</span>
              <div className="yt-bento-foot">
                <div className="yt-bento-value-group" translate="no">
                  <strong className="yt-bento-value">
                    <SplitDecimal value={pointsKnown ? member?.points : undefined} />
                  </strong>
                  {pointsKnown && <span className="yt-bento-unit">积分</span>}
                </div>
                <span role="status">
                  <StatusLabel
                    tone={
                      read.phase === 'loading' ? 'neutral' : pointsKnown ? 'success' : 'warning'
                    }
                  >
                    {read.phase === 'loading' ? '正在查询' : pointsKnown ? '已同步' : '暂不可用'}
                  </StatusLabel>
                </span>
              </div>
            </div>
          </div>
          <div
            className="yt-bento-cell"
            data-zero={ledgerSummary?.receiptCount === 0 ? 'true' : undefined}
          >
            <span className="yt-bento-icon is-emerald" aria-hidden="true">
              <ArrowDownLeft size={16.5} strokeWidth={1.85} />
            </span>
            <div className="yt-bento-body">
              <span className="yt-bento-label">充值入账积分</span>
              <div className="yt-bento-foot">
                <div className="yt-bento-value-group" translate="no">
                  <strong className="yt-bento-value">
                    <SplitDecimal value={ledgerSummary?.receiptTotal} />
                  </strong>
                  {ledgerSummary && <span className="yt-bento-unit">积分</span>}
                </div>
                <span className="yt-bento-meta">
                  {!ledgerSummary
                    ? '正在统计'
                    : ledgerSummary.receiptCount > 0
                      ? `${scopePrefix}${ledgerSummary.receiptCount} 笔入账`
                      : '暂无入账记录'}
                </span>
              </div>
            </div>
          </div>
          <div
            className="yt-bento-cell"
            data-zero={ledgerSummary?.usageCount === 0 ? 'true' : undefined}
          >
            <span className="yt-bento-icon is-indigo" aria-hidden="true">
              <Sparkles size={16.5} strokeWidth={1.85} />
            </span>
            <div className="yt-bento-body">
              <span className="yt-bento-label">消费扣减积分</span>
              <div className="yt-bento-foot">
                <div className="yt-bento-value-group" translate="no">
                  <strong className="yt-bento-value">
                    <SplitDecimal value={ledgerSummary?.usageTotal} />
                  </strong>
                  {ledgerSummary && <span className="yt-bento-unit">积分</span>}
                </div>
                <span className="yt-bento-meta">
                  {!ledgerSummary
                    ? '正在统计'
                    : ledgerSummary.refundCount > 0
                      ? `${scopePrefix}${ledgerSummary.usageCount} 笔消费 · ${ledgerSummary.refundCount} 笔退回`
                      : ledgerSummary.usageCount > 0
                        ? `${scopePrefix}${ledgerSummary.usageCount} 笔消费`
                        : '暂无消费记录'}
                </span>
              </div>
            </div>
          </div>
        </div>
        {balanceError && (
          <p className="yt-balance-feedback error" role="alert">
            {balanceUnavailable}
          </p>
        )}
      </section>

      <section className="yt-center-card yt-ledger-card" aria-label="积分流水">
        <header className="yt-ledger-toolbar">
          <h2 className="sr-only">积分变动流水</h2>
          <div className="yt-ledger-tabs" role="group" aria-label="流水类型筛选">
            {ledgerFilters.map((tab) => (
              <Button
                key={tab.id}
                variant="ghost"
                data-kind={tab.id}
                data-nonzero={current && filterCounts[tab.id] > 0 ? 'true' : undefined}
                aria-pressed={filter === tab.id}
                onClick={() => setFilter(tab.id)}
              >
                <span>{tab.label}</span>
                {current && (
                  <span className="yt-ledger-tab-count" translate="no">
                    {filterCounts[tab.id]}
                  </span>
                )}
              </Button>
            ))}
          </div>
          <div className="yt-ledger-tools">
            <div className="yt-ledger-search">
              <Search size={14} aria-hidden="true" />
              <Input
                type="search"
                name="ledger-search"
                aria-label="搜索流水单号"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索流水单号…"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            {hasFilter && (
              <Button
                variant="ghost"
                className="yt-ledger-reset"
                onClick={() => {
                  setFilter('all');
                  setSearch('');
                }}
              >
                重置
              </Button>
            )}
          </div>
        </header>
        {entriesPhase === 'loading' && <LoadingState label="正在读取积分明细…" />}
        {entriesPhase === 'error' && (
          <Notice tone="error">
            <div className="yt-ledger-query-error">
              <span>暂时无法读取积分明细。</span>
              <Button onClick={() => loadEntries(request.before, request.page)}>重试读取</Button>
            </div>
          </Notice>
        )}
        {current && (
          <YouTubeEntries
            entries={filteredEntries}
            totalOnPage={current.entries.length}
            onResetFilter={
              hasFilter
                ? () => {
                    setFilter('all');
                    setSearch('');
                  }
                : undefined
            }
          />
        )}
        {current && (current.entries.length > 0 || pages.length > 1 || current.next_cursor) && (
          <Pagination
            label="积分明细"
            page={page}
            pageSize={50}
            itemCount={current.entries.length}
            itemOffset={offset}
            hasNextPage={
              page < pages.length || (entriesPhase !== 'error' && Boolean(current.next_cursor))
            }
            disabled={entriesPhase === 'loading'}
            onChange={changePage}
          />
        )}
      </section>
    </div>
  );
}

function YouTubeEntries({
  entries,
  totalOnPage,
  onResetFilter,
}: {
  entries: AccessEntries['entries'];
  totalOnPage: number;
  onResetFilter?: () => void;
}) {
  return (
    <div className="yt-ledger-table-wrap" role="region" aria-label="流水表格" tabIndex={0}>
      <table className="yt-ledger-table" aria-label="积分变动流水">
        <thead>
          <tr>
            <th scope="col">变动类型</th>
            <th scope="col">流水单号</th>
            <th scope="col">记录时间</th>
            <th scope="col">积分变动</th>
          </tr>
        </thead>
        <tbody>
          {entries.length === 0 && (
            <tr>
              <td className="yt-ledger-empty" colSpan={4}>
                <div className="yt-ledger-empty-state">
                  <span className="yt-ledger-empty-icon" aria-hidden="true">
                    <ReceiptText size={18} strokeWidth={1.75} />
                  </span>
                  <strong>{totalOnPage > 0 ? '没有匹配的积分流水' : '暂无积分流水'}</strong>
                  <span>
                    {totalOnPage > 0
                      ? '当前筛选条件下未找到记录，可切换类型或重置搜索词'
                      : '这里只记录平台积分的充值、消费和退回。'}
                  </span>
                  {totalOnPage > 0 && onResetFilter && (
                    <Button className="yt-ledger-empty-reset" onClick={onResetFilter}>
                      重置筛选
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          )}
          {entries.map((entry) => {
            const positive = !entry.points.startsWith('-') && /[1-9]/.test(entry.points);
            return (
              <tr key={JSON.stringify([entry.kind, entry.id])}>
                <td>
                  <span className="yt-ledger-kind" data-kind={classifyEntryBucket(entry.kind)}>
                    {entryLabels.get(entry.kind) ?? '积分变动'}
                  </span>
                </td>
                <td>
                  <span className="yt-mono-id" title={entry.id} translate="no">
                    {entry.id}
                  </span>
                </td>
                <td>
                  <time dateTime={entry.created_at} translate="no">
                    {formatDate(entry.created_at)}
                  </time>
                </td>
                <td>
                  <strong
                    className={positive ? 'yt-ledger-points is-positive' : 'yt-ledger-points'}
                    translate="no"
                  >
                    <SplitDecimal value={`${positive ? '+' : ''}${entry.points}`} suffix=" 积分" />
                  </strong>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
