import { PointsCenter } from './PointsCenter';
import { PublisherBillingPrices } from './PublisherBillingPrices';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Clapperboard,
  LayoutGrid,
  Plug,
  Wallet,
  Radio,
  UserRound,
  Settings,
  LogOut,
  Pause,
  PanelLeft,
  Search,
} from 'lucide-react';
import { useSettings } from '../hooks/useSettings';
import { useTheme } from '../hooks/useTheme';
import { useAppearancePreferences } from '../hooks/useAppearancePreferences';
import { useCloseGuard } from '../hooks/useCloseGuard';
import { usePublisher } from '../hooks/usePublisher';
import { useResizeFocus } from '../hooks/useResizeFocus';
import { useDesktopWindow } from '../hooks/useDesktopWindow';
import { publisherApi } from '../api/publisher';
import { type AccessStatus, youtubeAccess } from '../api/youtubeAccess';
import { DraftNavigationContext, useDraftNavigation } from '../hooks/useDraftNavigation';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { ApplicationSettings } from './ApplicationSettings';
import { ConfirmationDialog } from './ConfirmationDialog';
import { useWorkspaceView } from '../hooks/useWorkspaceView';
import { AccountPanel } from './AccountPanel';
import YouTubeWorkspacePage from './YouTubeWorkspacePage';
import { ServicesPage } from './ServicesPage';
import { MaterialWorkspace } from './MaterialWorkspace';
import { ResourceLibrary } from './ResourceLibrary';
import { GooglePanel } from './GooglePanel';
import { AuthPage, type AuthMode } from './AuthPage';
import { YouTubeEntryLoading } from './YouTubeAccountEntry';
import { YouTubeEntryNotice } from './YouTubeEntryNotice';
import { BrandLockup } from './BrandLockup';
import { WindowTitleBar } from './WindowTitleBar';
import { WorkspaceNotifications } from './WorkspaceNotifications';
import { useSidebarNavigation } from '../hooks/useSidebarNavigation';
import {
  SidebarAccountCard,
  WorkspaceAccountMenu,
  type YouTubeCreditsSummary,
} from './WorkspaceAccount';
import { Tooltip, IconButton, Button, Input } from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';
import { SoftwareUpdatePanel } from './SoftwareUpdates';
import { SoftwareUpdateContext, useSoftwareUpdates } from '../hooks/useSoftwareUpdates';
import { WorkspaceOverlays } from './SourceVerification';

type Page = 'resources' | 'workspace' | 'channels' | 'services' | 'settings' | 'account' | 'points';
const operationPendingNotice = '当前操作尚未完成，请稍候。';
const pages = [
  { id: 'workspace', name: '任务工作台', icon: Clapperboard },
  { id: 'resources', name: '资源库', icon: LayoutGrid },
  { id: 'channels', name: '发布频道', icon: Radio },
  { id: 'services', name: '服务连接', icon: Plug },
  { id: 'points', name: '积分中心', icon: Wallet },
  { id: 'account', name: '账号与授权', icon: UserRound },
  { id: 'settings', name: '应用设置', icon: Settings },
] satisfies { id: Page; name: string; icon: typeof Clapperboard }[];

export function PublisherApp() {
  const drafts = useDraftNavigation();
  const [billingBusy, setBillingBusy] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [page, setPage] = useState<Page>('workspace');
  const [batchJob, setBatchJob] = useState<string>();
  const [initialAutomatic, setInitialAutomatic] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [navigationError, setNavigationError] = useState('');
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [updateAccount, setUpdateAccount] = useState(false);
  const [enteredScope, setEnteredScope] = useState<string | null>(null);
  const [checkingModels, setCheckingModels] = useState(false);
  const [youtubeCredits, setYoutubeCredits] = useState<YouTubeCreditsSummary | null>(null);
  const settings = useSettings();
  const appearance = useAppearancePreferences();
  const sidebar = useSidebarNavigation();
  const publisher = usePublisher();
  const workspaceView = useWorkspaceView(publisher.snapshot);
  const ready = publisher.snapshot?.workspace_ready === true;
  const signedIn = publisher.snapshot?.account.logged_in === true;
  const youtubeWorkspace = publisher.snapshot?.account.workspace_provider === 'youtube';
  const currentPage = !ready && !['settings', 'points'].includes(page) ? 'account' : page;
  const busy = settings.busy || publisher.busy || billingBusy;
  const navigationBusy =
    settings.busy || billingBusy || (publisher.busy && !publisher.canNavigateWhileBusy);
  const mainContent = useRef<HTMLElement>(null);
  const work = publisher.backgroundWork;
  const working = work?.tasks === true || work?.branding === true;
  const blocked = dirty || drafts.dirty || busy || working;
  // Snapshot validation and installer verification are independent. Wait briefly for
  // a normal legacy login before offering the public updater on a stalled start.
  const [slowStartup, setSlowStartup] = useState(false);
  const awaitingSnapshot = !publisher.snapshot;
  useEffect(() => {
    if (!awaitingSnapshot) {
      setSlowStartup(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowStartup(true), 4000);
    return () => window.clearTimeout(timer);
  }, [awaitingSnapshot]);
  const startupRecovery = awaitingSnapshot && (slowStartup || !!publisher.readError);
  const updates = useSoftwareUpdates(
    publisher.snapshot?.account ?? null,
    busy || working || (!startupRecovery && !!publisher.readError),
    startupRecovery,
  );
  const admission = updates.status?.admission;
  const needsYouTubeAccount =
    youtubeWorkspace &&
    signedIn &&
    (!publisher.snapshot?.account.online ||
      !publisher.snapshot?.account.access?.canStart ||
      admission === 'license_required' ||
      admission === 'signed_out');
  const businessEntered =
    enteredScope !== null && enteredScope === publisher.snapshot?.account.session_scope;
  const updateBlocked =
    signedIn &&
    (youtubeWorkspace
      ? needsYouTubeAccount ||
        admission === 'required' ||
        (!businessEntered &&
          !updates.error &&
          (!admission || admission === 'checking' || admission === 'pending') &&
          updates.status?.phase !== 'failed')
      : admission !== 'allowed' && admission !== 'development');
  const managedScope =
    youtubeWorkspace && signedIn && ready && !updateBlocked
      ? publisher.snapshot?.account.session_scope
      : null;
  const showUpdateAccount =
    updateAccount ||
    (admission === 'license_required' && publisher.snapshot?.account.online) ||
    !publisher.snapshot?.account.access?.canStart;
  // A late restriction must keep a mounted workspace and its drafts at their current size.
  const compactEntry = youtubeWorkspace
    ? !signedIn || (updateBlocked && !businessEntered)
    : !signedIn && authMode === 'login';
  const windowState = useDesktopWindow(
    compactEntry
      ? 'auth'
      : signedIn && (youtubeWorkspace || !updateBlocked)
        ? 'workspace'
        : 'auth-expanded',
  );
  const entryLoading =
    youtubeWorkspace && signedIn && !businessEntered && !updateBlocked && windowState.resizing;
  const settingsUpdateAvailable =
    youtubeWorkspace &&
    admission === 'allowed' &&
    !updates.deferred &&
    !updates.disabled &&
    Boolean(
      updates.status?.target_version &&
      updates.status.target_version !== updates.status.current_version,
    );
  const installingUpdate =
    updates.action === 'install' ||
    updates.status?.phase === 'preparing' ||
    updates.status?.phase === 'installing';
  useEffect(() => {
    if (!signedIn) setEnteredScope(null);
    else if (!updateBlocked && !entryLoading)
      setEnteredScope(publisher.snapshot?.account.session_scope ?? null);
  }, [signedIn, updateBlocked, entryLoading, publisher.snapshot?.account.session_scope]);
  useEffect(() => {
    if (!managedScope) return;
    let active = true;
    setCheckingModels(true);
    void publisherApi.checkAi().then(
      () => {
        if (active) setCheckingModels(false);
      },
      () => {
        if (active) setCheckingModels(false);
      },
    );
    return () => {
      active = false;
    };
  }, [managedScope]);
  const notifyClose = () => {
    if (installingUpdate) {
      setNavigationError('正在准备安装，请等待当前步骤完成。');
      return;
    }
    if (working || busy) {
      setNavigationError('请先暂停并等待当前任务结束，再关闭窗口。');
      return;
    }
    drafts.request(() => void windowState.perform('close'));
  };
  useTheme(settings.settings?.theme ?? 'system');
  useResizeFocus();
  useCloseGuard(blocked || installingUpdate, notifyClose);
  useEffect(() => {
    // The task list restores its own page position after detail or sidebar navigation.
    if (currentPage !== 'workspace' || workspaceView.selected) {
      mainContent.current?.scrollTo({ top: 0 });
    }
  }, [currentPage, signedIn]);
  useEffect(() => {
    drafts.reset();
    setLogoutOpen(false);
    setQuickJumpOpen(false);
    setPage('workspace');
    setInitialAutomatic(false);
    setAuthMode('login');
    setUpdateAccount(false);
    setNavigationError('');
    setYoutubeCredits(null);
  }, [signedIn, youtubeWorkspace, publisher.snapshot?.account.profile_key]);
  const updateCredits = useCallback((status: AccessStatus | null) => {
    setYoutubeCredits(
      status?.access === 'active' && !status.balance_error
        ? { points: status.points, availableCny: status.available_cny, rate: status.rate }
        : null,
    );
  }, []);
  useEffect(() => {
    setYoutubeCredits(null);
  }, [publisher.snapshot?.account.session_scope]);
  useEffect(() => {
    if (!managedScope) {
      setYoutubeCredits(null);
      return;
    }
    // The account and ledger pages already read the same balance on load and refresh.
    if (currentPage === 'points' || currentPage === 'account') return;
    let active = true;
    void youtubeAccess.status(false).then(
      (status) => {
        if (active) updateCredits(status);
      },
      () => {
        if (active) updateCredits(null);
      },
    );
    return () => {
      active = false;
    };
  }, [
    managedScope,
    currentPage,
    publisher.snapshot?.account.profile_key,
    publisher.snapshot?.jobs.length,
    updateCredits,
  ]);
  useEffect(() => {
    if (!signedIn || updateBlocked || entryLoading) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        if (navigationBusy || event.repeat || event.isComposing) return;
        const openDialog = document.querySelector('dialog[open]');
        if (openDialog && !openDialog.classList.contains('workspace-quick-jump-dialog')) return;
        event.preventDefault();
        setQuickJumpOpen((current) => !current);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [signedIn, updateBlocked, entryLoading, navigationBusy]);
  useEffect(() => {
    if (!blocked) setNavigationError('');
  }, [blocked]);
  useEffect(() => {
    if (!navigationBusy && navigationError === operationPendingNotice) setNavigationError('');
  }, [navigationBusy, navigationError]);
  const reportDirty = useCallback((value: boolean) => {
    setDirty(value);
    if (!value) setNavigationError('');
  }, []);
  const navigate = (next: Page, jobId?: string, batchJobId?: string, automatic = false) => {
    if (!jobId && next === currentPage) return;
    if (navigationBusy) {
      setNavigationError(operationPendingNotice);
      return;
    }
    drafts.request(() => {
      publisher.dismissError();
      setNavigationError('');
      setBatchJob(batchJobId);
      setInitialAutomatic(automatic);
      setPage(next);
      if (jobId) workspaceView.setSelected(jobId);
    });
  };
  const openChannels = () => navigate('channels');
  const logout = async () => {
    const result = await publisher.perform(async () => {
      if (youtubeWorkspace) await youtubeAccess.logout();
      return publisherApi.logout();
    });
    if (result.ok) setLogoutOpen(false);
  };
  const requestLogout = () =>
    drafts.request(() => {
      publisher.dismissError();
      setLogoutOpen(true);
    });
  const switchYouTubeAccount = () => {
    if (busy || working || installingUpdate) return;
    if (businessEntered || drafts.dirty || dirty) requestLogout();
    else void logout();
  };
  const titleBar = (
    <WindowTitleBar
      workspace={signedIn && !compactEntry && !entryLoading}
      compactAuth={youtubeWorkspace && (compactEntry || entryLoading)}
      maximized={windowState.maximized}
      perform={windowState.perform}
      themeDisabled={!settings.settings || busy || dirty || drafts.dirty}
      toggleTheme={() =>
        void settings.changeTheme(
          document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark',
        )
      }
      close={() => {
        if (blocked || installingUpdate) notifyClose();
        else void windowState.perform('close');
      }}
    />
  );
  const navigationPending = navigationError === operationPendingNotice;
  const frameError =
    (!navigationPending && navigationError) ||
    windowState.error ||
    (!signedIn ? settings.error : '');
  if (!signedIn || entryLoading)
    return (
      <SoftwareUpdateContext.Provider value={updates}>
        <div
          className={`desktop-frame auth-page${youtubeWorkspace ? ' youtube-auth-page' : ''}${windowState.maximized ? ' is-maximized' : ''}`}
        >
          {titleBar}
          {frameError && (
            <div className="frame-notice" role="alert">
              {frameError}
              {settings.error && (
                <PrimitiveButton disabled={settings.busy} onClick={() => void settings.reload()}>
                  重试读取设置
                </PrimitiveButton>
              )}
            </div>
          )}
          {(youtubeWorkspace || startupRecovery) && admission === 'required' ? (
            <YouTubeEntryNotice
              state={publisher}
              updates={updates}
              needsAccount={false}
              busy={busy}
            />
          ) : entryLoading ? (
            <YouTubeEntryLoading message="正在进入工作台…" />
          ) : (
            <AuthPage state={publisher} mode={authMode} onModeChange={setAuthMode} />
          )}
        </div>
      </SoftwareUpdateContext.Provider>
    );
  return (
    <SoftwareUpdateContext.Provider value={updates}>
      <PublisherBillingPrices
        key={JSON.stringify([
          publisher.snapshot?.account.profile_key,
          publisher.snapshot?.account.session_scope,
        ])}
        account={publisher.snapshot?.account.account?.id ?? ''}
        profile={publisher.snapshot?.account.profile_key ?? ''}
        ready={
          !youtubeWorkspace &&
          signedIn &&
          !!publisher.snapshot?.account.profile_key &&
          publisher.snapshot.account.access?.state !== 'suspended'
        }
        workspaceReady={ready}
        capable={
          !youtubeWorkspace &&
          (publisher.snapshot?.workspace_features.includes('publisher_billing_center_v1') ?? false)
        }
        session={publisher.snapshot?.account.session_scope ?? ''}
        openCenter={() => navigate('points')}
        onBusyChange={setBillingBusy}
        snapshot={publisher.snapshot}
        aiBase={publisher.snapshot?.settings?.ai_base_url ?? ''}
        exempt={publisher.snapshot?.account.access?.operatorExempt === true}
      >
        <DraftNavigationContext.Provider value={drafts.navigation}>
          {updateBlocked && youtubeWorkspace && (
            <div
              className={`desktop-frame auth-page youtube-auth-page${windowState.maximized ? ' is-maximized' : ''}`}
            >
              {titleBar}
              {frameError && (
                <div className="frame-notice" role="alert">
                  {frameError}
                </div>
              )}
              <YouTubeEntryNotice
                state={publisher}
                updates={updates}
                needsAccount={needsYouTubeAccount && admission !== 'required'}
                busy={busy}
                switchAccount={switchYouTubeAccount}
              />
            </div>
          )}
          {updateBlocked && !youtubeWorkspace && (
            <div className="desktop-frame auth-page software-update-frame">
              {titleBar}
              <main
                className={`software-update-access${showUpdateAccount ? ' is-account-access' : ''}`}
                id="update-content"
                tabIndex={-1}
              >
                <div
                  className={`software-update-access-content${showUpdateAccount ? ' is-account' : ''}`}
                >
                  {!showUpdateAccount && (
                    <header className="software-update-access-header">
                      <BrandLockup />
                    </header>
                  )}
                  {showUpdateAccount && publisher.snapshot ? (
                    <AccountPanel
                      account={publisher.snapshot.account}
                      state={publisher}
                      standalone
                    />
                  ) : (
                    <SoftwareUpdatePanel mandatory />
                  )}
                  {navigationError && (
                    <p className="error" role="alert">
                      {navigationError}
                    </p>
                  )}
                  <nav className="software-update-access-actions" aria-label="账号与应用操作">
                    {publisher.snapshot?.account.access?.canStart &&
                      (updates.status?.admission !== 'license_required' ||
                        !publisher.snapshot.account.online) && (
                        <Button variant="ghost" onClick={() => setUpdateAccount(!updateAccount)}>
                          {updateAccount ? '返回版本核验' : '账号与授权'}
                        </Button>
                      )}
                    {work?.tasks && (
                      <Button onClick={() => void publisher.perform(publisherApi.pause)}>
                        暂停当前任务
                      </Button>
                    )}
                    {work?.branding && (
                      <Button
                        disabled={busy}
                        onClick={() => void publisher.perform(publisherApi.cancelBranding)}
                      >
                        停止频道生成
                      </Button>
                    )}
                    <Button variant="ghost" onClick={requestLogout}>
                      切换账号
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={
                        updates.status?.phase === 'preparing' ||
                        updates.status?.phase === 'installing'
                      }
                      onClick={() => {
                        void updates.run('cancel').then(notifyClose);
                      }}
                    >
                      退出应用
                    </Button>
                  </nav>
                </div>
              </main>
            </div>
          )}
          {(!updateBlocked || businessEntered) && (
            <WorkspaceOverlays
              state={publisher}
              visible={!updateBlocked}
              scope={managedScope}
              dirty={dirty || drafts.dirty}
              blocked={busy || working || !!logoutOpen || !!quickJumpOpen || drafts.open}
            >
              <div
                hidden={updateBlocked}
                data-rail={appearance.railTone}
                data-page={currentPage}
                className={`desktop-frame desktop-workspace-frame${windowState.maximized ? ' is-maximized' : ''}`}
              >
                <a className="skip-link" href="#main-content">
                  跳到主要内容
                </a>
                {titleBar}
                <div className={`app-shell${sidebar.collapsed ? ' is-sidebar-collapsed' : ''}`}>
                  <aside className="sidebar">
                    <div className="brand">
                      {!sidebar.collapsed && <BrandLockup tagline="视频创作与发布" />}
                      <IconButton
                        variant="ghost"
                        className="sidebar-collapse-toggle"
                        label={sidebar.collapsed ? '展开导航' : '收起导航'}
                        aria-expanded={!sidebar.collapsed}
                        aria-controls="primary-navigation"
                        onClick={sidebar.toggle}
                      >
                        <PanelLeft size={17} strokeWidth={1.75} aria-hidden="true" />
                      </IconButton>
                    </div>
                    <div className="sidebar-navigation" id="primary-navigation">
                      <nav aria-label="主导航">
                        {pages.map(({ id, name, icon: Icon }) => {
                          const itemDisabled =
                            navigationBusy ||
                            (!ready && !['account', 'points', 'settings'].includes(id));
                          return (
                            <Tooltip
                              key={id}
                              content={
                                !ready && !['account', 'points', 'settings'].includes(id)
                                  ? '当前工作区不可用，请先查看账号状态'
                                  : name
                              }
                            >
                              <PrimitiveButton
                                variant="ghost"
                                size="none"
                                aria-current={currentPage === id ? 'page' : undefined}
                                disabled={itemDisabled}
                                aria-label={name}
                                aria-description={
                                  id === 'settings' && settingsUpdateAvailable
                                    ? '有可用更新'
                                    : undefined
                                }
                                data-update={
                                  (id === 'settings' && settingsUpdateAvailable) || undefined
                                }
                                data-count={
                                  id === 'workspace' &&
                                  publisher.snapshot &&
                                  publisher.snapshot.jobs.length > 0
                                    ? String(publisher.snapshot.jobs.length)
                                    : undefined
                                }
                                onClick={() => navigate(id)}
                              >
                                <Icon
                                  className="navigation-icon"
                                  size={16.5}
                                  strokeWidth={1.8}
                                  aria-hidden="true"
                                />
                                <span>{name}</span>
                              </PrimitiveButton>
                            </Tooltip>
                          );
                        })}
                      </nav>
                    </div>
                    <div className="sidebar-bottom">
                      {publisher.snapshot && (
                        <SidebarAccountCard
                          account={publisher.snapshot.account}
                          busy={busy}
                          current={currentPage === 'account'}
                          pointsCurrent={currentPage === 'points'}
                          youtubeCredits={youtubeCredits}
                          openAccount={() => navigate('account')}
                          openPoints={() => navigate('points')}
                        />
                      )}
                    </div>
                  </aside>
                  <div className="content-shell">
                    <header className="workspace-bar">
                      <div className="workspace-navigation-tools">
                        <nav className="workspace-location" aria-label="当前位置">
                          <span>
                            {['points', 'account', 'settings'].includes(currentPage)
                              ? '账户与系统'
                              : '创作与发布'}
                          </span>
                          <i className="workspace-location-sep" aria-hidden="true">
                            /
                          </i>
                          <strong>{pages.find((item) => item.id === currentPage)?.name}</strong>
                        </nav>
                        {(working || !ready) && (
                          <span
                            className={`workspace-live-pill${!ready ? ' is-warn' : ''}`}
                            aria-hidden="true"
                          >
                            <i className="workspace-live-dot" />
                            <span>{working ? '后台任务执行中' : '等待授权核验'}</span>
                          </span>
                        )}
                      </div>
                      <div className="global-work-status">
                        {updates.status?.target_version &&
                          updates.status.phase !== 'development' &&
                          (!youtubeWorkspace || updates.status.phase === 'ready') && (
                            <Button variant="ghost" onClick={() => navigate('settings')}>
                              {updates.status.phase === 'ready' ? '更新已就绪' : '软件更新'}
                            </Button>
                          )}
                        {work?.tasks && (
                          <PrimitiveButton
                            disabled={busy}
                            onClick={() => void publisher.perform(publisherApi.pause)}
                          >
                            <Pause size={14} aria-hidden="true" />
                            暂停任务
                          </PrimitiveButton>
                        )}
                        {work?.branding && (
                          <PrimitiveButton
                            disabled={busy}
                            onClick={() => void publisher.perform(publisherApi.cancelBranding)}
                          >
                            <Pause size={14} aria-hidden="true" />
                            停止频道生成
                          </PrimitiveButton>
                        )}
                        <Tooltip content="快速跳转 (Ctrl+K)">
                          <PrimitiveButton
                            type="button"
                            variant="ghost"
                            size="none"
                            className="workspace-quick-jump"
                            aria-label="快速跳转页面"
                            aria-keyshortcuts="Control+k Meta+k"
                            aria-haspopup="dialog"
                            disabled={navigationBusy}
                            onClick={() => setQuickJumpOpen(true)}
                          >
                            <Search size={15} strokeWidth={1.85} aria-hidden="true" />
                            <span className="workspace-quick-jump-text">快速跳转</span>
                            <kbd className="workspace-quick-jump-kbd" translate="no">
                              Ctrl K
                            </kbd>
                          </PrimitiveButton>
                        </Tooltip>
                        <WorkspaceNotifications
                          key={publisher.snapshot?.account.profile_key}
                          snapshot={publisher.snapshot}
                          readError={publisher.readError}
                          busy={busy}
                          navigate={(target) => navigate(target.page, target.jobId)}
                        />
                        <WorkspaceAccountMenu
                          account={publisher.snapshot?.account ?? null}
                          busy={busy}
                          openAccount={() => navigate('account')}
                          openPoints={() => navigate('points')}
                          openSettings={() => navigate('settings')}
                          logout={requestLogout}
                        />
                      </div>
                    </header>
                    <main
                      ref={mainContent}
                      id="main-content"
                      tabIndex={-1}
                      className={`main-content page-${currentPage}`}
                    >
                      <div
                        className={`workspace-content${['account', 'settings', 'services'].includes(currentPage) ? ' content-constrained' : ''}`}
                      >
                        {navigationPending && busy && (
                          <p role="status" className="notice">
                            {operationPendingNotice}
                          </p>
                        )}
                        {frameError && (
                          <p role="alert" className="error">
                            {frameError}
                          </p>
                        )}
                        {publisher.readError && (
                          <div className="notice" role="alert">
                            <span>
                              状态读取暂时失败，当前内容与修改已保留。{publisher.readError}
                            </span>
                            <PrimitiveButton
                              disabled={busy}
                              onClick={() => void publisher.perform(async () => undefined)}
                            >
                              重试读取状态
                            </PrimitiveButton>
                          </div>
                        )}
                        {publisher.snapshot?.execution_error && (
                          <p role="alert" className="error">
                            {publisher.snapshot.execution_error.message}{' '}
                            任务状态未能完整保存，请保留文件，关闭并重新打开后核对已完成的步骤。
                          </p>
                        )}
                        {publisher.snapshot?.background_error && (
                          <p role="alert" className="error">
                            {publisher.snapshot.background_error.message}{' '}
                            {youtubeWorkspace
                              ? '请在「服务连接」中检测。'
                              : '请在服务连接手动检测并核对结果。'}
                          </p>
                        )}
                        {settings.error &&
                        !settings.settings &&
                        !['points', 'settings'].includes(currentPage) ? (
                          <section className="failure">
                            <h1>设置暂时无法读取</h1>
                            <p role="alert" className="error">
                              {settings.error}
                            </p>
                            <PrimitiveButton
                              onClick={() => void settings.reload()}
                              disabled={settings.busy}
                            >
                              重试
                            </PrimitiveButton>
                          </section>
                        ) : youtubeWorkspace &&
                          (currentPage === 'points' || currentPage === 'account') ? (
                          <YouTubeWorkspacePage
                            key={currentPage}
                            section={currentPage}
                            onStatus={ready ? updateCredits : undefined}
                            recovery={
                              !ready && currentPage === 'account'
                                ? {
                                    busy,
                                    error: publisher.error || publisher.snapshot?.account.message,
                                    retry: () => void publisher.perform(publisherApi.refresh),
                                  }
                                : undefined
                            }
                            snapshot={publisher.snapshot}
                            onLogout={currentPage === 'account' ? requestLogout : undefined}
                          />
                        ) : currentPage === 'points' && publisher.snapshot ? (
                          <PointsCenter
                            snapshot={publisher.snapshot}
                            openJob={(id) => navigate('workspace', id)}
                          />
                        ) : currentPage === 'account' && publisher.snapshot ? (
                          <AccountPanel account={publisher.snapshot.account} state={publisher} />
                        ) : currentPage === 'services' &&
                          (youtubeWorkspace || settings.settings) ? (
                          <ServicesPage
                            publisher={publisher}
                            reportDirty={reportDirty}
                            checkingModels={checkingModels}
                          />
                        ) : currentPage === 'settings' ? (
                          <ApplicationSettings preferences={settings} publisher={publisher} />
                        ) : currentPage === 'resources' && publisher.snapshot ? (
                          <ResourceLibrary
                            account={publisher.snapshot.account}
                            batchJob={batchJob}
                            initialAutomatic={initialAutomatic}
                            closeBatch={() => setBatchJob(undefined)}
                            snapshot={publisher.snapshot}
                            state={publisher}
                            openJob={(id) => navigate('workspace', id)}
                            openChannels={openChannels}
                          />
                        ) : currentPage === 'channels' && publisher.snapshot ? (
                          <GooglePanel
                            key={publisher.snapshot.account.session_scope}
                            snapshot={publisher.snapshot}
                            state={publisher}
                          />
                        ) : currentPage === 'workspace' && publisher.snapshot ? (
                          <MaterialWorkspace
                            key={JSON.stringify([
                              publisher.snapshot.account.profile_key,
                              publisher.snapshot.account.session_scope,
                            ])}
                            snapshot={publisher.snapshot}
                            state={publisher}
                            youtubeCredits={youtubeCredits}
                            reportDirty={reportDirty}
                            view={workspaceView}
                            openResources={(automatic) =>
                              navigate('resources', undefined, undefined, automatic)
                            }
                            openBatch={(id) => navigate('resources', undefined, id)}
                            openChannels={openChannels}
                          />
                        ) : (
                          <p role="status">正在读取设置…</p>
                        )}
                      </div>
                    </main>
                  </div>
                </div>
              </div>
            </WorkspaceOverlays>
          )}
          {drafts.open && <UnsavedChangesDialog navigation={drafts} />}
          {quickJumpOpen && !updateBlocked && (
            <QuickJump
              currentPage={currentPage}
              ready={ready}
              busy={navigationBusy}
              close={() => setQuickJumpOpen(false)}
              navigate={navigate}
            />
          )}
          {logoutOpen && (
            <ConfirmationDialog
              title={working ? '请先暂停运行中的任务' : '退出登录？'}
              className="logout-dialog"
              icon={<LogOut size={20} aria-hidden="true" />}
              showClose
              busy={busy || installingUpdate}
              cancel={() => setLogoutOpen(false)}
              confirmLabel={working ? '返回并暂停' : '退出登录'}
              confirm={() => {
                if (working) {
                  setLogoutOpen(false);
                  setNavigationError(
                    '请使用顶部的暂停或停止入口，等待任务安全停止后再次退出登录。',
                  );
                } else void logout();
              }}
            >
              <p>
                {working
                  ? '任务停止前不能退出。已完成内容会保留；安全停止后请再次点击退出登录。'
                  : '退出当前软件账号并返回登录窗口。本地任务和文件会保留。'}
              </p>
              {publisher.error && (
                <p className="error" role="alert">
                  {publisher.error}
                </p>
              )}
            </ConfirmationDialog>
          )}
        </DraftNavigationContext.Provider>
      </PublisherBillingPrices>
    </SoftwareUpdateContext.Provider>
  );
}

function QuickJump({
  currentPage,
  ready,
  busy,
  close,
  navigate,
}: {
  currentPage: Page;
  ready: boolean;
  busy: boolean;
  close: () => void;
  navigate: (page: Page) => void;
}) {
  const [query, setQuery] = useState('');
  const matches = pages.filter(({ id, name }) => {
    const keywords =
      id === 'settings'
        ? '外观 主题 深色 浅色 保存位置 目录 高级网络 代理 关于 版本 更新 日志 诊断'
        : '';
    return [name, group(id), keywords].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  });
  function group(id: Page) {
    return ['points', 'account', 'settings'].includes(id) ? '账户与设置' : '创作工作流';
  }
  return (
    <ConfirmationDialog
      title="快速跳转工作区"
      className="workspace-quick-jump-dialog"
      icon={<Search size={18} aria-hidden="true" />}
      showClose
      initialFocus="input"
      busy={busy}
      cancelLabel="关闭"
      cancel={close}
    >
      <div
        className="workspace-quick-jump-body"
        onKeyDown={(event) => {
          if (
            !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229 ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
          )
            return;
          const input = event.currentTarget.querySelector('input');
          const actions = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'),
          );
          if (!input || !actions.length) return;
          if (event.key === 'Enter' && event.target === input && query.trim()) {
            event.preventDefault();
            actions[0].click();
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const stops: HTMLElement[] = [input, ...actions];
            const index = stops.findIndex((node) => node === event.target);
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            stops[(index + delta + stops.length) % stops.length].focus();
          }
        }}
      >
        <div className="field">
          <label htmlFor="workspace-quick-jump-input" className="sr-only">
            搜索功能页面
          </label>
          <Input
            id="workspace-quick-jump-input"
            name="quick-jump"
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            placeholder="搜索页面或功能，如资源库、代理…"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="workspace-quick-jump-list" role="group" aria-label="可跳转页面">
          {matches.map(({ id, name, icon: Icon }) => (
            <PrimitiveButton
              key={id}
              variant="ghost"
              size="none"
              className={`workspace-quick-jump-item${currentPage === id ? ' is-active' : ''}`}
              aria-current={currentPage === id ? 'page' : undefined}
              disabled={busy || (!ready && !['account', 'points', 'settings'].includes(id))}
              onClick={() => {
                close();
                navigate(id);
              }}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{name}</span>
              <small>{group(id)}</small>
            </PrimitiveButton>
          ))}
          {!matches.length && <p role="status">没有匹配的页面，试试“资源库”或“设置”。</p>}
        </div>
      </div>
    </ConfirmationDialog>
  );
}
