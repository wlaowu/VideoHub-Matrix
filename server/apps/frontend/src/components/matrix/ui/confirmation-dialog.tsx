'use client';

import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ShieldQuestion, TriangleAlert } from 'lucide-react';
import { Button } from './button';
import './dialog.css';

export function ConfirmationDialog({
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  busy = false,
  destructive = false,
  returnFocus,
  onConfirm,
  onCancel,
}: {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  destructive?: boolean;
  returnFocus?: HTMLElement | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef(returnFocus);
  const Icon = destructive ? TriangleAlert : ShieldQuestion;
  useLayoutEffect(() => {
    const el = dialog.current!;
    const previous = opener.current ?? document.activeElement;
    el.showModal();
    return () => {
      el.close();
      // Wait until React has removed inert and restored the trigger's disabled state.
      queueMicrotask(() => {
        if (document.querySelector('dialog[open]')) return;
        if (
          previous instanceof HTMLElement &&
          previous.isConnected &&
          previous.matches(':enabled, a[href], [tabindex]')
        )
          previous.focus({ preventScroll: true });
        else document.querySelector<HTMLElement>('#workspace-main')?.focus({ preventScroll: true });
      });
    };
  }, []);
  useLayoutEffect(() => {
    const el = dialog.current!;
    if (busy) el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    else el.querySelector('button')?.focus({ preventScroll: true });
  }, [busy]);
  return (
    <dialog
      ref={dialog}
      className="matrix-confirm"
      aria-modal="true"
      aria-labelledby={id}
      aria-describedby={id + '-description'}
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled, a[href], input:enabled, select:enabled, textarea:enabled',
          ),
        );
        const first = controls[0],
          last = controls.at(-1);
        if (busy || !first) {
          event.preventDefault();
          return;
        }
        if (
          (event.shiftKey && document.activeElement === first) ||
          (!event.shiftKey && document.activeElement === last)
        ) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
    >
      <div className="matrix-confirm-title" data-danger={destructive}>
        <Icon size={21} aria-hidden="true" />
        <h2 id={id} tabIndex={-1}>
          {title}
        </h2>
      </div>
      <div id={id + '-description'} className="matrix-confirm-description">
        {description}
      </div>
      <div className="matrix-confirm-actions">
        <Button secondary disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button
          loading={busy}
          variant={destructive ? 'destructive' : undefined}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
