'use client';

import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import clsx from 'clsx';

// Postiz owns the modal stack and Escape handling. Only the top panel can
// receive input, and closing a nested panel returns to its original opener.
export function DialogPanel({
  active,
  titleId,
  destructive,
  sized,
  fullScreen,
  children,
  ...props
}: Pick<ComponentProps<'div'>, 'style' | 'onClick' | 'children'> & {
  active: boolean;
  titleId?: string;
  destructive?: boolean;
  sized?: boolean;
  fullScreen?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!document.body.classList.contains('vh-surface')) return;
    const opener = document.activeElement;
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || !active || !document.body.classList.contains('vh-surface')) return;
    const previous = previousFocus.current;
    const target =
      previous?.isConnected && !previous.matches(':disabled')
        ? previous
        : el.querySelector<HTMLButtonElement>('[data-dismiss]') ?? el;
    target.focus({ preventScroll: true });
  }, [active]);
  return (
    <div
      {...props}
      className={clsx(
        'matrix-modal-panel gap-[40px] p-[32px] mobile:gap-[24px] mobile:p-[16px]',
        'bg-newBgColorInner mx-auto flex flex-col w-fit rounded-[24px] mobile:rounded-[16px] relative mobile:!max-w-full',
        destructive && 'border-2 border-red-700',
        !sized && 'min-w-[600px] mobile:min-w-0 mobile:w-full',
        fullScreen && 'h-full',
      )}
      ref={panel}
      role="dialog"
      inert={!active}
      aria-modal={active}
      aria-labelledby={titleId}
      tabIndex={-1}
      onFocusCapture={(event) => {
        previousFocus.current = event.target;
      }}
      onKeyDown={(event) => {
        if (!active || event.key !== 'Tab') return;
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled, input:enabled, textarea:enabled, select:enabled, a[href], [tabindex="0"]',
          ),
        ).filter((el) => el.tabIndex >= 0 && !el.closest('[inert]') && el.getClientRects().length);
        const first = controls[0],
          last = controls.at(-1);
        if (
          !first ||
          document.activeElement === event.currentTarget ||
          (event.shiftKey && document.activeElement === first) ||
          (!event.shiftKey && document.activeElement === last)
        ) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
    >
      {children}
    </div>
  );
}
