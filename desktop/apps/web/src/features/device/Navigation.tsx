import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Menu,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { Button, IconButton, StatusLabel, Tooltip, type StatusTone } from '../../components/ui';
import { Brand } from '../appearance/Brand';
import { groups, home, href, type Destination, type Group, type PageId } from './routes';

type Props = {
  page: PageId;
  deviceName: string;
  sessionAction: ReactNode;
  status: string;
  tone: StatusTone;
  simulated?: boolean;
  children: ReactNode;
};

export function StationLayout({
  page,
  deviceName,
  sessionAction,
  status,
  tone,
  children,
  simulated,
}: Props) {
  const active = page;
  const section = groups.find((g) => g.pages.some((p) => p.id === active));
  const currentTitle = section?.pages.find((p) => p.id === active)?.title ?? home.title;
  const [compact, setCompact] = useState(() => {
    try {
      return window.localStorage.getItem('videohub.desktop.sidebar-density') === 'compact';
    } catch {
      return false;
    }
  });
  useLayoutEffect(() => {
    try {
      window.localStorage.setItem(
        'videohub.desktop.sidebar-density',
        compact ? 'compact' : 'comfortable',
      );
    } catch {
      // Keep the manual toggle available when local storage is unavailable.
    }
  }, [compact]);
  const [closed, setClosed] = useState<Group[]>([]);
  const [mobile, setMobile] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  const main = useRef<HTMLElement>(null);
  const last = useRef(page);
  const pendingFocus = useRef<'trigger' | 'main' | null>(null);

  useLayoutEffect(() => {
    if (section) setClosed((prev) => prev.filter((id) => id !== section.id));
    if (page !== last.current) {
      last.current = page;
      pendingFocus.current = 'main';
      setMobile(false);
      if (main.current) main.current.scrollTop = 0;
    }
    // Both targets live in the inert body until React commits the close.
    if (!mobile && pendingFocus.current) {
      const target = pendingFocus.current === 'trigger' ? trigger : main;
      pendingFocus.current = null;
      target.current?.focus({ preventScroll: true });
    }
  }, [page, compact, mobile, section]);
  useLayoutEffect(() => {
    if (!mobile) return;
    nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    const screen = window.matchMedia?.('(max-width: 700px)');
    const close = () => setMobile(false);
    screen?.addEventListener('change', close);
    return () => screen?.removeEventListener('change', close);
  }, [mobile]);
  const icons = compact && !mobile;
  const toggle = (id: Group) =>
    setClosed((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));
  function link({ id, title, icon: Icon }: Destination) {
    return (
      <Tooltip key={id} content={icons ? title : undefined} side="right">
        <a
          href={href(id)}
          aria-label={title}
          aria-current={active === id ? 'page' : undefined}
          onClick={() => {
            if (mobile && active === id) pendingFocus.current = 'main';
            setMobile(false);
          }}
        >
          <Icon size={18} aria-hidden="true" />
          {!icons && <span>{title}</span>}
        </a>
      </Tooltip>
    );
  }
  function closeMenu() {
    pendingFocus.current = 'trigger';
    setMobile(false);
  }
  return (
    <div
      className="station-frame"
      data-density="compact"
      data-compact={icons}
      data-open={mobile}
      onKeyDown={(e) => {
        // A dialog opened from the drawer is portalled outside the navigation.
        if (!mobile || !(e.target instanceof Node) || !nav.current?.contains(e.target)) return;
        if (e.key === 'Tab') {
          const links = Array.from(
            nav.current?.querySelectorAll<HTMLElement>('a[href],button:enabled') ?? [],
          ).filter((node) => node.tabIndex >= 0 && node.getClientRects().length);
          const first = links[0];
          const last = links.at(-1);
          if (e.shiftKey ? e.target === first : e.target === last) {
            e.preventDefault();
            (e.shiftKey ? last : first)?.focus();
          }
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeMenu();
        }
      }}
    >
      {!mobile && (
        <a
          className="station-skip"
          href="#station-main"
          onClick={(event) => {
            // The hash belongs to the page router. Skipping must preserve the current route.
            event.preventDefault();
            main.current?.focus({ preventScroll: true });
          }}
        >
          跳到主要内容
        </a>
      )}
      {mobile && <div className="station-shade" aria-hidden="true" onClick={closeMenu} />}
      <nav ref={nav} className="station-nav" aria-label="工作站导航" id="station-nav">
        <div className="station-brand-row">
          <Brand variant={icons ? 'icon' : 'sidebar'} />
          {mobile && (
            <IconButton label="关闭导航" variant="ghost" onClick={closeMenu}>
              <X size={17} aria-hidden />
            </IconButton>
          )}
        </div>
        <div className="station-links">
          {link(home)}
          {groups.map(({ id, title, icon: Icon, pages }) => {
            const expanded = icons || !closed.includes(id);
            return (
              <div
                key={id}
                className="station-section"
                data-expanded={expanded}
                data-current={section?.id === id}
              >
                {!icons && (
                  <Button
                    variant="navigation"
                    aria-label={title}
                    aria-current={!expanded && section?.id === id ? 'location' : undefined}
                    aria-expanded={expanded}
                    aria-controls={'station-group-' + id}
                    onClick={() => toggle(id)}
                  >
                    <span className="station-group">
                      {!expanded && <Icon size={18} aria-hidden="true" />}
                      {title}
                      {!expanded && (
                        <span className="station-group-context" aria-hidden="true">
                          {section?.id === id ? currentTitle : pages.length}
                        </span>
                      )}
                      <ChevronDown size={15} aria-hidden="true" />
                    </span>
                  </Button>
                )}
                <div
                  className="station-sublinks"
                  id={'station-group-' + id}
                  role="group"
                  aria-label={title}
                  hidden={!expanded}
                >
                  {pages.map(link)}
                </div>
              </div>
            );
          })}
        </div>
        <div className="station-session" role="group" aria-label="当前工作站">
          <a
            className="station-name"
            href={href('info')}
            aria-label={'查看工作站信息，' + deviceName}
            title={deviceName}
            onClick={() => {
              if (mobile && active === 'info') pendingFocus.current = 'main';
              setMobile(false);
            }}
          >
            <span className="station-avatar">
              <Monitor size={18} aria-hidden />
            </span>
            {!icons && (
              <span>
                <bdi>{deviceName}</bdi>
                <small>当前工作站</small>
              </span>
            )}
          </a>
          {sessionAction}
        </div>
      </nav>
      <div className="station-body" inert={mobile}>
        <header className="station-top">
          <div className="station-open">
            <IconButton
              ref={trigger}
              variant="ghost"
              label="打开导航"
              aria-expanded={mobile}
              aria-controls="station-nav"
              onClick={() => setMobile(true)}
            >
              <Menu size={18} aria-hidden />
            </IconButton>
          </div>
          <div className="station-fold">
            <IconButton
              variant="ghost"
              label={icons ? '展开导航' : '收起导航'}
              aria-expanded={!icons}
              aria-controls="station-nav"
              onClick={() => setCompact(!compact)}
            >
              {icons ? (
                <PanelLeftOpen size={18} aria-hidden />
              ) : (
                <PanelLeftClose size={18} aria-hidden />
              )}
            </IconButton>
          </div>
          <div className="station-trail" role="group" aria-label="当前位置">
            <span>{section?.title ?? '工作站'}</span>
            <ChevronRight size={13} aria-hidden="true" />
            <strong>{currentTitle}</strong>
          </div>
          <div className="station-top-device" title={deviceName}>
            <Monitor size={15} aria-hidden="true" />
            <bdi>{deviceName}</bdi>
          </div>
          <div
            className="station-top-status"
            role="status"
            aria-label="连接状态"
            aria-atomic="true"
          >
            {simulated && (
              <span className="source-mode">
                <FlaskConical size={13} aria-hidden="true" />
                模拟数据源
              </span>
            )}
            <StatusLabel tone={tone} pending={status === '正在复核'}>
              {status}
            </StatusLabel>
          </div>
        </header>
        <main id="station-main" className="station-main" ref={main} tabIndex={-1}>
          <div className="station-content">{children}</div>
        </main>
      </div>
    </div>
  );
}
