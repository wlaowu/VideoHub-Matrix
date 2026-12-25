import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { LoadingState } from '@videobuddy/platform-ui/components/ui/LoadingState';
import { api, useLocation } from './member-api';
import { Alert, Button, useMutation } from './shared';
import { StoryLogin, type AdminSession } from './StoryLogin';
import { Workspace, sections } from './Workspace';
import { CertificateProvider } from './CertificateMonitor';
import { UsersPage, UserPage, CardsPage, OrdersPage } from './pages';
import { ConfirmationProvider, useConfirm } from '@videobuddy/platform-ui';
import {
  confirmAdminLeave,
  replaceAdminUrl,
  handleAdminLinkClick,
  startAdminNavigation,
} from './admin-navigation';

const MailSettingsPage = lazy(() =>
  import('./MailSettingsPage').then(({ MailSettingsPage }) => ({ default: MailSettingsPage })),
);
const SystemSettingsPage = lazy(() =>
  import('./SystemSettingsPage').then(({ SystemSettingsPage }) => ({
    default: SystemSettingsPage,
  })),
);
const OperationsPage = lazy(() => import('./OperationsPage'));
const DesktopReleasesPage = lazy(() =>
  import('./DesktopReleasesPage').then(({ DesktopReleasesPage }) => ({
    default: DesktopReleasesPage,
  })),
);
const CertificatesPage = lazy(() => import('./CertificatesPage'));
const HotVideos = lazy(() => import('./HotVideos'));
const ChannelReferencesPage = lazy(() => import('./ChannelReferencesPage'));

export default function AdminApp() {
  return (
    <ConfirmationProvider>
      <Administrator />
    </ConfirmationProvider>
  );
}

function Administrator() {
  const [admin, setAdmin] = useState<AdminSession | null | undefined>(undefined);
  const [hint, setHint] = useState('');
  const [sessionError, setSessionError] = useState('');
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('youtube-theme') === 'dark' ? 'dark' : 'light',
  );
  const [location, navigate] = useLocation();
  const returnTo = useRef('/admin/members');
  const logout = useMutation();
  const confirm = useConfirm();
  useEffect(
    () =>
      startAdminNavigation(({ message, locked }) =>
        confirm(message, {
          title: locked ? '等待操作确认' : '未保存的修改',
          confirmLabel: locked ? false : '放弃修改并离开',
        }),
      ),
    [confirm],
  );
  useEffect(() => {
    if (!admin) return;
    document.addEventListener('click', handleAdminLinkClick);
    return () => document.removeEventListener('click', handleAdminLinkClick);
  }, [admin]);
  useEffect(() => {
    const abort = new AbortController();
    api<AdminSession>('/auth/session', { signal: abort.signal }).then(
      (result) => {
        if (!abort.signal.aborted) setAdmin(result);
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        const status =
          typeof (error as { status?: unknown })?.status === 'number'
            ? (error as { status: number }).status
            : 0;
        if (status === 401) setAdmin(null);
        else setSessionError(error instanceof Error ? error.message : String(error));
      },
    );
    const expire = () => {
      setHint('会话已失效，请重新登录');
      setAdmin(null);
    };
    window.addEventListener('admin-expired', expire);
    return () => {
      abort.abort();
      window.removeEventListener('admin-expired', expire);
    };
  }, [sessionAttempt]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#0b1311' : '#f4f6fa');
    localStorage.setItem('youtube-theme', theme);
  }, [theme]);
  useEffect(() => {
    if (admin === undefined) return;
    if (!admin && location.pathname !== '/admin/login') {
      returnTo.current = location.pathname + location.search + location.hash;
      replaceAdminUrl('/admin/login');
    } else if (admin && ['/admin', '/admin/', '/admin/login'].includes(location.pathname)) {
      replaceAdminUrl(
        returnTo.current === '/admin' || returnTo.current === '/admin/'
          ? '/admin/members'
          : returnTo.current,
      );
    }
  }, [admin, location.href]);
  if (
    admin === undefined ||
    (admin && ['/admin', '/admin/', '/admin/login'].includes(location.pathname))
  )
    return (
      <main
        className="story-session-loading"
        data-login={location.pathname === '/admin/login' || undefined}
      >
        {sessionError ? (
          <div className="story-session-error">
            <Alert>无法验证管理会话。{sessionError}</Alert>
            <Button
              onClick={() => {
                setSessionError('');
                setSessionAttempt((value) => value + 1);
              }}
            >
              重试
            </Button>
          </div>
        ) : (
          <LoadingState label="正在验证管理会话" />
        )}
      </main>
    );
  if (!admin)
    return (
      <StoryLogin
        onLogin={setAdmin}
        hint={hint}
        theme={theme}
        onTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
      />
    );
  const [, , path, id] = location.pathname.split('/');
  const section = sections.find((item) => item.key === path) || sections[0];
  const props = {
    location,
    navigate,
    query: location.searchParams.get('q') || '',
    page: Math.max(1, Number(location.searchParams.get('page')) || 1),
  };
  return (
    <CertificateProvider>
      <Workspace
        section={section}
        detail={section.key === 'members' && Boolean(id)}
        pathname={location.pathname}
        navigate={navigate}
        theme={theme}
        onTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
        onPasswordChanged={() => {
          setHint('');
          setAdmin(null);
        }}
        logoutPending={logout.pending}
        logoutError={logout.error}
        onLogout={async () => {
          if (await confirmAdminLeave())
            await logout.run(async () => {
              await api('/auth/logout', { data: {} });
              setHint('');
              setAdmin(null);
            });
        }}
      >
        {section.key === 'members' ? (
          id ? (
            <UserPage key={id} {...props} id={id} />
          ) : (
            <UsersPage {...props} />
          )
        ) : section.key === 'cards' ? (
          <CardsPage {...props} />
        ) : section.key === 'orders' ? (
          <OrdersPage {...props} />
        ) : section.key === 'mail-settings' ? (
          <Suspense fallback={<LoadingState label="正在加载邮件设置" />}>
            <MailSettingsPage />
          </Suspense>
        ) : section.key === 'system-settings' ? (
          <Suspense fallback={<LoadingState label="正在加载系统设置" />}>
            <SystemSettingsPage />
          </Suspense>
        ) : section.key === 'desktop-releases' ? (
          <Suspense fallback={<LoadingState label="正在加载客户端版本" />}>
            <DesktopReleasesPage />
          </Suspense>
        ) : section.key === 'operations' ? (
          <Suspense fallback={<LoadingState label="正在加载运行与安全" />}>
            <OperationsPage />
          </Suspense>
        ) : section.key === 'certificates' ? (
          <Suspense fallback={<LoadingState label="正在加载证书管理" />}>
            <CertificatesPage />
          </Suspense>
        ) : id === 'channel-references' ? (
          <Suspense fallback={<LoadingState label="正在加载频道参考库" />}>
            <ChannelReferencesPage />
          </Suspense>
        ) : (
          <Suspense fallback={<LoadingState label="正在加载资源库" />}>
            <HotVideos requested={id} />
          </Suspense>
        )}
      </Workspace>
    </CertificateProvider>
  );
}
