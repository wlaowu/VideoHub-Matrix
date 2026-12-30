import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Menu,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { Button, IconButton, StatusLabel, type StatusTone } from '../../components/ui';
import logo from '../../../../../crates/desktop-shell/icons/source.svg';
import { groups, home, href, rehearsal, type Destination, type Group, type PageId } from './routes';

export function Brand() {
  return (
    <div className="station-brand" translate="no">
      <img src={logo} width={34} height={34} alt="" />
      <strong>
        VideoHub <span>Matrix</span>
      </strong>
    </div>
  );
}

type Props = {
  page: PageId;
  deviceName: string;
  status: string;
  tone: StatusTone;
  children: ReactNode;
};

export function StationLayout({ page, deviceName, status, tone, children }: Props) {
  const practiceMine = page === 'practice-mine' ? rehearsal : null;
  const active = practiceMine ? 'discover' : page;
  const section = groups.find((g) => g.pages.some((p) => p.id === active));
  const title = practiceMine
    ? practiceMine.mine
    : (section?.pages.find((p) => p.id === active)?.title ?? home.title);
  const [compact, setCompact] = useState(false);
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
      <a
        key={id}
        href={href(id)}
        aria-label={title}
        title={icons ? title : undefined}
        aria-current={active === id ? 'page' : undefined}
        onClick={() => setMobile(false)}
      >
        <Icon size={18} aria-hidden="true" />
        <span>{title}</span>
      </a>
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
        if (e.key === 'Escape' && mobile) {
          e.preventDefault();
          closeMenu();
        }
      }}
    >
      {mobile && <div className="station-shade" aria-hidden="true" onClick={closeMenu} />}
      <nav ref={nav} className="station-nav" aria-label="工作站导航" id="station-nav">
        <div className="station-brand-row">
          <Brand />
          {mobile && (
            <IconButton label="关闭导航" variant="ghost" onClick={closeMenu}>
              <X size={17} />
            </IconButton>
          )}
        </div>
        <div className="station-links">
          {link(home)}
          {groups.map(({ id, title, icon: Icon, pages }) => {
            const expanded = icons || !closed.includes(id);
            return (
              <div key={id} className="station-section" data-current={section?.id === id}>
                {!icons && (
                  <Button
                    variant="navigation"
                    aria-expanded={expanded}
                    aria-controls={'station-group-' + id}
                    onClick={() => toggle(id)}
                  >
                    <span className="station-group">
                      <Icon size={17} aria-hidden="true" />
                      {title}
                      <ChevronDown size={14} aria-hidden="true" />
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
      </nav>
      <div className="station-body" inert={mobile}>
        <header className="station-top">
          <div className="station-open">
            <Button
              ref={trigger}
              variant="ghost"
              aria-label="打开导航"
              aria-expanded={mobile}
              aria-controls="station-nav"
              onClick={() => setMobile(true)}
            >
              <Menu size={18} />
            </Button>
          </div>
          <div className="station-fold">
            <IconButton
              variant="ghost"
              label={icons ? '展开导航' : '收起导航'}
              aria-expanded={!icons}
              aria-controls="station-nav"
              onClick={() => setCompact(!compact)}
            >
              {icons ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </IconButton>
          </div>
          <div className="station-trail" aria-label="当前位置">
            <span>{section?.title ?? '工作站'}</span>
            <ChevronRight size={13} />
            <strong>{title}</strong>
          </div>
          <a
            className="station-name"
            href={href('info')}
            aria-label={'查看工作站信息，' + deviceName}
            title={deviceName}
          >
            <Monitor size={16} />
            <bdi>{deviceName}</bdi>
          </a>
          <StatusLabel tone={tone} pending={status === '正在复核'}>
            {status}
          </StatusLabel>
        </header>
        <main className="station-main" ref={main} tabIndex={-1}>
          <div className="station-content">{children}</div>
        </main>
      </div>
    </div>
  );
}
