'use client';

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useClickOutside } from '@mantine/hooks';
import { Button } from '@gitroom/frontend/components/matrix/ui';

// A disclosure, not a listbox. The panel contains native controls in document tab order.
export function CalendarFilterMenu({
  label,
  icon,
  children,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  const root = useClickOutside<HTMLDivElement>(() => setOpen(false));
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = () => {
    setOpen(false);
    root.current?.querySelector('button')?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const anchor = root.current;
    const menu = panel.current;
    if (!open || !anchor || !menu) return;
    // The calendar scrolls independently. Keep the panel next to its trigger on resize/scroll.
    const place = (event?: Event) => {
      if (event?.target === menu) return;
      const rect = anchor.getBoundingClientRect();
      if (event?.type === 'resize' && rect.width === 0) {
        setOpen(false);
        anchor
          .closest('.vh-date-tools')
          ?.querySelector<HTMLButtonElement>('[data-mobile-filters]')
          ?.focus({ preventScroll: true });
        return;
      }
      const inset = 8;
      const gap = 4;
      const below = window.innerHeight - rect.bottom - gap - inset;
      const above = rect.top - gap - inset;
      const flip = below < Math.min(menu.scrollHeight, 320) && above > below;
      const width = menu.offsetWidth;
      menu.style.maxHeight = `${Math.max(0, Math.min(320, flip ? above : below))}px`;
      menu.style.left = `${Math.max(
        inset,
        Math.min(rect.right - width, window.innerWidth - width - inset),
      )}px`;
      menu.style.top = flip ? 'auto' : `${rect.bottom + gap}px`;
      menu.style.bottom = flip ? `${window.innerHeight - rect.top + gap}px` : 'auto';
    };
    place();
    menu.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, root]);

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
      <Button
        variant="toolbar"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-tooltip-id="tooltip"
        data-tooltip-content={label}
        onClick={() => setOpen(!open)}
      >
        {icon}
      </Button>
      {open && (
        <div
          className="vh-date-popover fixed z-[500] w-[280px] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-lg border border-newTableBorder bg-newBgColorInner p-2 shadow-menu"
          role="group"
          aria-label={label}
          id={id}
          ref={panel}
        >
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  );
}
