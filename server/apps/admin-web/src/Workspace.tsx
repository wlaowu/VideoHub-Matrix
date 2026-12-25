import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  MonitorDown,
  ServerCog,
  BadgeCheck,
  BookMarked,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Compass,
  Flame,
  KeyRound,
  LibraryBig,
  LockKeyhole,
  LogOut,
  Mail,
  Moon,
  PanelLeft,
  ReceiptText,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Tv,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { ActionMenu } from '@videobuddy/platform-ui/components/ui/ActionMenu';
import { PasswordDialog } from './PasswordDialog';
import { Tooltip } from '@videobuddy/platform-ui/components/ui/Tooltip';
import { CertificateReminder } from './CertificateMonitor';
import { StoryBrand } from './platform/StoryBrand';
import { brand } from './brand';
import type { NavigateFn } from './member-api';
import { Alert, Button, Link, Modal, TextField } from './shared';

export type WorkspaceSectionKey =
  | 'members'
  | 'cards'
  | 'orders'
  | 'resource-library'
  | 'mail-settings'
  | 'system-settings'
  | 'desktop-releases'
  | 'operations'
  | 'certificates';

export interface WorkspaceSection {
  key: WorkspaceSectionKey;
  label: string;
  icon: LucideIcon;
}

const resourceGroup = {
  id: 'resource-library' as const,
  label: '资源库',
  icon: LibraryBig,
  items: (
    [
      ['rankings', '资源榜单', Flame],
      ['channels', '频道资源', Tv],
      ['channel-references', '频道参考库', BookMarked],
      ['discovery', '发现与导入', Compass],
      ['candidates', '审核记录', ClipboardCheck],
      ['published', '已发布资源', BadgeCheck],
      ['jobs', '采集任务', Activity],
      ['settings', '规则与设置', SlidersHorizontal],
    ] as const
  ).map(([key, label, icon]) => ({ key, path: 'resource-library/' + key, label, icon })),
};

export const sections: WorkspaceSection[] = [
  { key: 'members', label: '用户管理', icon: Users },
  { key: 'cards', label: '卡密管理', icon: KeyRound },
  { key: 'orders', label: '积分充值单', icon: ReceiptText },
  { key: resourceGroup.id, label: resourceGroup.label, icon: resourceGroup.icon },
  { key: 'mail-settings', label: '邮件设置', icon: Mail },
  { key: 'system-settings', label: '系统设置', icon: Settings },
  { key: 'desktop-releases', label: '客户端版本', icon: MonitorDown },
  { key: 'operations', label: '运行与安全', icon: ServerCog },
  { key: 'certificates', label: '证书管理', icon: ShieldCheck },
];

interface SearchEntry {
  href: string;
  label: string;
  group?: string;
  icon: LucideIcon;
}

const searchEntries: SearchEntry[] = [
  ...sections
    .filter((item) => item.key !== resourceGroup.id)
    .map(({ key, label, icon }) => ({ href: '/admin/' + key, label, icon })),
  ...resourceGroup.items.map((item) => ({
    href: '/admin/' + item.path,
    label: item.label,
    group: resourceGroup.label,
    icon: item.icon,
  })),
];

function PageSearch({ onClose, navigate }: { onClose: () => void; navigate: NavigateFn }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const keyword = query.trim().toLowerCase();
  const entries = searchEntries.filter(
    ({ label, group }) =>
      label.toLowerCase().includes(keyword) || (group && group.toLowerCase().includes(keyword)),
  );
  function choose(href: string) {
    void navigate(href);
    onClose();
  }
  return (
    <Modal
      title="搜索管理页面"
      className="workspace-page-search"
      initialFocus="#story-page-search"
      onClose={onClose}
    >
      <div className="workspace-search-input">
        <TextField
          id="story-page-search"
          label="搜索管理页面"
          layout="hidden"
          icon={<Search size={16} aria-hidden="true" />}
          placeholder="输入页面或功能名称…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={(e) => {
            if (!entries.length) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              choose(entries[selected].href);
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setSelected(
                (selected + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length,
              );
            }
          }}
        />
      </div>
      <div className="workspace-search-results" aria-label="匹配页面">
        {entries.length ? (
          entries.map(({ href, label, group, icon: Icon }, index) => (
            <Button
              key={href}
              variant="ghost"
              size="none"
              className={index === selected ? 'is-selected' : ''}
              onClick={() => choose(href)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>
                {label}
                {group && <small>{group}</small>}
              </span>
              <ChevronRight size={14} aria-hidden="true" />
            </Button>
          ))
        ) : (
          <p>没有匹配页面。</p>
        )}
      </div>
    </Modal>
  );
}

export function Workspace({
  section,
  detail,
  pathname,
  navigate,
  theme,
  onTheme,
  onPasswordChanged,
  onLogout,
  logoutPending,
  logoutError,
  children,
}: {
  section: WorkspaceSection;
  detail: boolean;
  pathname: string;
  navigate: NavigateFn;
  theme: 'light' | 'dark';
  onTheme: () => void;
  onPasswordChanged: () => void;
  onLogout: () => void | Promise<void>;
  logoutPending: boolean;
  logoutError: string;
  children: ReactNode;
}) {
  const [compact, setCompact] = useState(
    () => localStorage.getItem('youtube-navigation') === 'compact',
  );
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 760px)').matches);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [resourceOpen, setResourceOpen] = useState(() => section.key === resourceGroup.id);
  const content = useRef<HTMLElement>(null);
  const collapsed = mobile ? !mobileOpen : compact;
  const name = '超级管理员';

  useEffect(() => {
    const m = matchMedia('(max-width: 760px)');
    const change = () => {
      setMobile(m.matches);
      setMobileOpen(false);
    };
    m.addEventListener('change', change);
    return () => m.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    localStorage.setItem('youtube-navigation', compact ? 'compact' : 'full');
  }, [compact]);
  useEffect(() => {
    delete document.documentElement.dataset.font;
    localStorage.removeItem('youtube-font-style');
  }, []);
  useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [pathname]);
  useEffect(() => {
    if (section.key === resourceGroup.id) setResourceOpen(true);
  }, [pathname, section.key]);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (!passwordOpen && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((value) => !value);
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [passwordOpen]);

  const resourceRoute = pathname.split('/')[3] || 'rankings';
  const activeResourceItem =
    resourceGroup.items.find((item) => item.key === resourceRoute) ?? resourceGroup.items[0];

  function go(url: string) {
    setMobileOpen(false);
    void navigate(url);
  }
  const home = '/admin/members';

  function renderSectionItem({ key, label, icon: Icon }: WorkspaceSection) {
    if (key === resourceGroup.id) {
      const isOpen = !collapsed && resourceOpen;
      const isCurrentGroup = section.key === key;
      return (
        <div key={key} className="workspace-nav-disclosure" data-open={isOpen ? 'true' : undefined}>
          <Tooltip content={collapsed ? label : undefined}>
            <Button
              variant="ghost"
              size="none"
              className={'workspace-nav-trigger' + (isCurrentGroup ? ' is-current' : '')}
              data-state={isOpen ? 'open' : 'closed'}
              aria-expanded={isOpen}
              aria-controls="youtube-resource-links"
              aria-label={label}
              onClick={() => {
                if (collapsed) {
                  if (mobile) setMobileOpen(true);
                  else setCompact(false);
                  setResourceOpen(true);
                } else {
                  setResourceOpen((value) => !value);
                }
              }}
            >
              <span className="workspace-nav-icon" aria-hidden="true">
                <Icon size={18} />
              </span>
              <span className="workspace-nav-text">{label}</span>
              <ChevronRight size={15} className="workspace-nav-chevron" aria-hidden="true" />
            </Button>
          </Tooltip>
          <div
            id="youtube-resource-links"
            className="workspace-nav-submenu"
            data-state={isOpen ? 'open' : 'closed'}
          >
            {resourceGroup.items.map((item) => {
              const isCurrent = isCurrentGroup && item.key === activeResourceItem.key;
              const SubIcon = item.icon;
              return (
                <Link
                  key={item.path}
                  href={'/admin/' + item.path}
                  navigate={go}
                  className="workspace-subnav-link"
                  aria-label={item.label}
                  aria-current={isCurrent ? 'page' : undefined}
                >
                  <span className="workspace-subnav-icon" aria-hidden="true">
                    <SubIcon size={18} />
                  </span>
                  <span className="workspace-nav-text">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      );
    }

    return (
      <Tooltip key={key} content={collapsed ? label : undefined}>
        <Link
          href={'/admin/' + key}
          navigate={go}
          className="workspace-overview-link"
          aria-label={label}
          aria-current={section.key === key ? 'page' : undefined}
        >
          <span className="workspace-nav-icon" aria-hidden="true">
            <Icon size={18} />
          </span>
          <span className="workspace-nav-text">{label}</span>
        </Link>
      </Tooltip>
    );
  }

  return (
    <div
      className="admin-shell"
      data-navigation={collapsed ? 'compact' : 'full'}
      data-workspace-mobile={mobile || undefined}
    >
      <Link href="#admin-content" className="admin-skip-link">
        跳转到主要内容
      </Link>
      <aside className="admin-sidebar">
        <div className="admin-sidebar-brand">
          {!collapsed ? (
            <>
              <Link href={home} navigate={go} className="admin-home-link" aria-label={brand.name}>
                <StoryBrand />
              </Link>
              <Button
                variant="ghost"
                size="icon"
                className="admin-sidebar-toggle"
                aria-label="收起侧栏"
                aria-expanded={true}
                onClick={() => (mobile ? setMobileOpen(false) : setCompact(true))}
              >
                <PanelLeft size={17.5} strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </>
          ) : (
            <Tooltip content="展开侧栏">
              <Button
                variant="ghost"
                size="icon"
                className="admin-sidebar-expand-brand"
                aria-label="展开侧栏"
                aria-expanded={false}
                onClick={() => (mobile ? setMobileOpen(true) : setCompact(false))}
              >
                <img
                  src="/assets/videohub-admin-logo.svg"
                  alt=""
                  width={34}
                  height={34}
                  className="admin-compact-brand-img"
                  draggable={false}
                />
                <PanelLeft
                  size={17.5}
                  strokeWidth={1.75}
                  className="admin-compact-expand-icon"
                  aria-hidden="true"
                />
              </Button>
            </Tooltip>
          )}
        </div>

        <nav className="workspace-simple-nav" aria-label="管理导航">
          {sections.map(renderSectionItem)}
        </nav>
      </aside>
      {mobile && mobileOpen && (
        <Button
          variant="ghost"
          size="none"
          className="story-nav-scrim"
          aria-label="关闭导航"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <div className="admin-main">
        <header className="admin-topbar">
          <div className="admin-topbar-left">
            <nav className="admin-breadcrumb" aria-label="页面路径">
              <Link href={home} navigate={go}>
                管理台
              </Link>
              <ChevronRight size={14} aria-hidden="true" />
              {detail ? (
                <>
                  <Link href={home} navigate={go}>
                    {section.label}
                  </Link>
                  <ChevronRight size={14} aria-hidden="true" />
                  <strong aria-current="page">用户详情</strong>
                </>
              ) : section.key === resourceGroup.id ? (
                <>
                  <Link href="/admin/resource-library/rankings" navigate={go}>
                    {resourceGroup.label}
                  </Link>
                  <ChevronRight size={14} aria-hidden="true" />
                  <strong aria-current="page">{activeResourceItem.label}</strong>
                </>
              ) : (
                <strong aria-current="page">{section.label}</strong>
              )}
            </nav>
          </div>
          <div className="admin-header-actions">
            <Button
              size="none"
              variant="ghost"
              className="workspace-search-trigger"
              aria-label="搜索页面"
              aria-haspopup="dialog"
              aria-keyshortcuts="Control+K Meta+K"
              onClick={() => setSearchOpen(true)}
            >
              <Search size={17} aria-hidden="true" />
              <span>搜索页面</span>
              <kbd>Ctrl K</kbd>
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="admin-icon-button"
              aria-label="切换主题"
              onClick={onTheme}
            >
              {theme === 'light' ? (
                <Moon size={18} aria-hidden="true" />
              ) : (
                <Sun size={18} aria-hidden="true" />
              )}
            </Button>
            <span className="admin-header-divider" aria-hidden="true" />
            <ActionMenu
              className="workspace-account"
              triggerClassName="workspace-account-trigger"
              triggerSize="none"
              menuClassName="workspace-account-menu"
              label="管理员选项"
              triggerContent={
                <>
                  <span className="workspace-avatar">{name.slice(0, 1)}</span>
                  <span>{name}</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </>
              }
              header={
                <div className="workspace-account-summary">
                  <span className="workspace-avatar">{name.slice(0, 1)}</span>
                  <div className="workspace-account-copy">
                    <strong>{name}</strong>
                    <small>系统管理员</small>
                  </div>
                </div>
              }
              actions={[
                {
                  label: '修改密码',
                  icon: <LockKeyhole size={16} aria-hidden="true" />,
                  onSelect: () => setPasswordOpen(true),
                  disabled: logoutPending,
                },
                {
                  label: '退出',
                  icon: <LogOut size={16} aria-hidden="true" />,
                  onSelect: () => void onLogout(),
                  busy: logoutPending,
                  danger: true,
                },
              ]}
            />
          </div>
        </header>
        <main ref={content} id="admin-content" className="admin-content" tabIndex={-1}>
          <Alert>{logoutError}</Alert>
          <CertificateReminder pathname={pathname} navigate={navigate} />
          {children}
        </main>
      </div>
      {passwordOpen && (
        <PasswordDialog onClose={() => setPasswordOpen(false)} onChanged={onPasswordChanged} />
      )}
      {searchOpen && <PageSearch onClose={() => setSearchOpen(false)} navigate={go} />}
    </div>
  );
}
