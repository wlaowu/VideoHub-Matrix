'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  CircleAlert,
  Wallet,
  SlidersHorizontal,
  Moon,
  Sun,
  History,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Monitor,
  UserRoundCog,
  UsersRound,
  LibraryBig,
  X,
} from 'lucide-react';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { LogoutComponent } from '@gitroom/frontend/components/layout/logout.component';
import NotificationComponent from '@gitroom/frontend/components/notifications/notification.component';
import { AccessDeniedState, Button } from '@gitroom/frontend/components/matrix/ui';
import { isMatrixAdmin, matrixHome } from '@gitroom/frontend/matrix/web';
import { destinations, sections, type Destination } from '@gitroom/frontend/matrix/navigation';

const glyphs = {
  '/overview': LayoutDashboard,
  '/workstations': Monitor,
  '/creators': UsersRound,
  '/resources': LibraryBig,
  '/launches': CalendarDays,
  '/members': UserRoundCog,
  '/events': History,
  '/collection': ClipboardList,
  '/collection/issues': CircleAlert,
  '/collection/usage': Wallet,
  '/collection/settings': SlidersHorizontal,
};

export function MatrixWorkspace({ route, children }: { route: Destination; children: ReactNode }) {
  const user = useUser();
  const admin = isMatrixAdmin(user);
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
  const [compact, setCompact] = useState(false);
  const iconsOnly = compact && !drawer;
  useEffect(() => {
    try {
      setCompact(localStorage.getItem('videohub.matrix.rail') === 'compact');
    } catch {
      // Keep the full menu when site storage is unavailable.
    }
  }, []);
  function toggleWidth() {
    setCompact(!compact);
    try {
      localStorage.setItem('videohub.matrix.rail', compact ? 'full' : 'compact');
    } catch {
      // The in-memory choice still works in this window.
    }
  }
  const [dark, setDark] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      setDark(window.localStorage.getItem('videohub.matrix.theme') === 'dark');
    } catch {
      setDark(false);
    }
  }, []);
  useEffect(() => {
    if (dark === null) return;
    try {
      window.localStorage.setItem('videohub.matrix.theme', dark ? 'dark' : 'light');
    } catch {
      // Preference persistence is optional and must not block navigation.
    }
  }, [dark]);
  useEffect(() => {
    if (dark === null) return;
    const body = document.body;
    body.classList.toggle('dark', dark);
    body.classList.toggle('light', !dark);
    return () => {
      body.classList.remove('dark');
      body.classList.add('light');
    };
  }, [dark]);
  const [closed, setClosed] = useState<string[]>([]);
  const rail = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLDivElement>(null);
  const section = sections.find((group) => group.routes.some((path) => path === route));
  const canSee = admin || route === matrixHome;
  useEffect(() => {
    setDrawer(false);
    if (section) setClosed((old) => old.filter((name) => name !== section.name));
  }, [route, section]);
  useEffect(() => {
    if (!drawer) return;
    // Keep this in sync with workspace.css. CSS alone cannot clear inert.
    const narrow = window.matchMedia('(max-width: 879px)');
    if (!narrow.matches) {
      setDrawer(false);
      return;
    }
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (!event.matches) setDrawer(false);
    };
    narrow.addEventListener('change', closeOnDesktop);
    const previous = toggle.current?.querySelector('button');
    const menu = rail.current;
    const initial =
      menu?.querySelector<HTMLElement>('[aria-current="page"]') ?? menu?.querySelector('button');
    initial?.focus();
    const escape = (event: KeyboardEvent) => {
      // A confirmation dialog opened from the drawer owns its own key events.
      if (!menu || !event.composedPath().includes(menu)) return;
      if (event.key === 'Tab') {
        const controls = Array.from(
          menu.querySelectorAll<HTMLElement>('button:enabled, a[href]'),
        ).filter((el) => el.getClientRects().length);
        const first = controls[0],
          last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
      if (event.key === 'Escape') {
        setDrawer(false);
        toggle.current?.querySelector('button')?.focus();
      }
    };
    window.addEventListener('keydown', escape);
    return () => {
      narrow.removeEventListener('change', closeOnDesktop);
      window.removeEventListener('keydown', escape);
      if (narrow.matches && previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [drawer]);
  const go = (path: Destination) => {
    const Glyph = glyphs[path];
    return (
      <Button
        type="button"
        key={path}
        variant="navigation"
        title={iconsOnly ? destinations[path] : undefined}
        aria-label={destinations[path]}
        aria-current={route === path ? 'page' : undefined}
        onClick={() => {
          setDrawer(false);
          router.push(path);
        }}
      >
        <Glyph size={18} aria-hidden />
        {!iconsOnly && <span>{destinations[path]}</span>}
      </Button>
    );
  };
  const name = user.name?.trim() || user.email?.split('@')[0] || '当前用户';
  return (
    <div
      className="vh-shell"
      data-matrix-theme="emerald"
      data-open={drawer}
      data-compact={iconsOnly}
    >
      {!drawer && (
        <a className="vh-skip" href="#workspace-main">
          跳到主要内容
        </a>
      )}
      {drawer && <div className="vh-dimmer" aria-hidden onClick={() => setDrawer(false)} />}
      <div
        className="vh-rail"
        ref={rail}
        id="workspace-nav"
        role={drawer ? 'dialog' : 'complementary'}
        aria-modal={drawer || undefined}
        aria-label="工作区导航"
      >
        <div className="vh-brand">
          <img src="/icons/videohub.svg" width="32" height="32" alt="" />
          {!iconsOnly && (
            <span>
              VideoHub <strong>Matrix</strong>
            </span>
          )}
          <div className="vh-close">
            <Button variant="icon" aria-label="关闭导航" onClick={() => setDrawer(false)}>
              <X size={18} />
            </Button>
          </div>
        </div>
        <nav aria-label="工作区">
          {admin && go('/overview')}
          {sections.map((group) => {
            const paths = group.routes.filter((p) => admin || p === matrixHome);
            const open = iconsOnly || !closed.includes(group.name);
            if (!paths.length) return null;
            return (
              <section key={group.name} aria-label={iconsOnly ? group.name : undefined}>
                {!iconsOnly && (
                  <Button
                    variant="section"
                    aria-expanded={open}
                    onClick={() =>
                      setClosed((old) =>
                        open ? [...old, group.name] : old.filter((g) => g !== group.name),
                      )
                    }
                  >
                    {group.name}
                    <ChevronDown size={14} aria-hidden />
                  </Button>
                )}
                {open && paths.map(go)}
              </section>
            );
          })}
        </nav>
        <div className="vh-person">
          <span className="vh-avatar" title={name}>
            {Array.from(name)[0]?.toUpperCase()}
          </span>
          {!iconsOnly && (
            <div>
              <b title={name}>{name}</b>
              <small>
                {user.role === 'SUPERADMIN' ? '超级管理员' : admin ? '矩阵管理员' : '运营成员'}
              </small>
            </div>
          )}
          <LogoutComponent workspace />
        </div>
      </div>
      <div className="vh-work" inert={drawer}>
        <header className="vh-top">
          <div className="vh-menu" ref={toggle}>
            <Button
              variant="icon"
              aria-label="打开导航"
              aria-expanded={drawer}
              aria-controls="workspace-nav"
              onClick={() => setDrawer(true)}
            >
              <Menu size={20} />
            </Button>
          </div>
          <div className="vh-resize-rail">
            <Button
              variant="icon"
              aria-label={compact ? '展开侧栏' : '收起侧栏'}
              title={compact ? '展开侧栏' : '收起侧栏'}
              aria-controls="workspace-nav"
              aria-expanded={!compact}
              onClick={toggleWidth}
            >
              {compact ? (
                <PanelLeftOpen size={18} aria-hidden />
              ) : (
                <PanelLeftClose size={18} aria-hidden />
              )}
            </Button>
          </div>
          <div className="vh-trail" role="group" aria-label="当前位置">
            {section && (
              <>
                <span>{section.name}</span>
                <ChevronRight size={14} />
              </>
            )}
            <b>{section ? destinations[route] : '工作区'}</b>
          </div>
          <div className="vh-org">
            <Building2 size={16} />
            <span title={user.orgName}>{user.orgName}</span>
          </div>
          <div className="vh-tools">
            <Button
              variant="icon"
              aria-label={dark ? '切换为浅色' : '切换为深色'}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </Button>
            <NotificationComponent workspace />
          </div>
        </header>
        <main className="vh-body" id="workspace-main" tabIndex={-1}>
          {canSee ? (
            children
          ) : (
            <AccessDeniedState
              description={
                route === '/workstations'
                  ? '仅矩阵管理员可管理工作站。'
                  : '该页面仅限矩阵管理员访问。'
              }
            />
          )}
        </main>
      </div>
    </div>
  );
}
