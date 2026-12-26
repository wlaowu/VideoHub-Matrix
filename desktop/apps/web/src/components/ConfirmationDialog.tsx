import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Info, X } from 'lucide-react';
import { OverlayVisibilityContext } from './ui/OverlayVisibility';
import { Button } from './ui/primitives/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/primitives/dialog';

const scrollLocks = new WeakMap<Document, { count: number; release: () => void }>();

function focusableElements(node: HTMLElement) {
  return Array.from(
    node.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]'),
  ).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled') &&
      !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility === 'visible',
  );
}

function lockPageScroll(document: Document) {
  const existing = scrollLocks.get(document);
  if (existing) existing.count++;
  else {
    const root = document.documentElement;
    const view = document.defaultView;
    const overflow = root.style.overflow;
    const padding = root.style.paddingRight;
    const x = view?.scrollX ?? 0;
    const y = view?.scrollY ?? 0;
    // Compensate only an existing page scrollbar; desktop panes scroll independently.
    const scrollbar = view ? Math.max(0, view.innerWidth - root.clientWidth) : 0;
    const currentPadding = view ? parseFloat(view.getComputedStyle(root).paddingRight) || 0 : 0;
    root.style.overflow = 'hidden';
    if (scrollbar) root.style.paddingRight = `${currentPadding + scrollbar}px`;
    scrollLocks.set(document, {
      count: 1,
      release: () => {
        root.style.overflow = overflow;
        root.style.paddingRight = padding;
        if (view && (view.scrollX !== x || view.scrollY !== y)) view.scrollTo(x, y);
      },
    });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const lock = scrollLocks.get(document);
    if (lock && --lock.count === 0) {
      lock.release();
      scrollLocks.delete(document);
    }
  };
}

export function ConfirmationDialog({
  title,
  children,
  busy,
  confirm,
  cancel,
  confirmLabel = '确认',
  cancelLabel = '取消',
  confirmDisabled = false,
  confirmVariant = 'primary',
  extraActions,
  className,
  icon = <Info size={20} aria-hidden="true" />,
  showClose = true,
  initialFocus = 'button',
  returnFocus,
  formId,
}: {
  title: string;
  children: ReactNode;
  busy: boolean;
  confirm?: () => void;
  cancel: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmDisabled?: boolean;
  confirmVariant?: 'primary' | 'danger';
  extraActions?: ReactNode;
  className?: string;
  icon?: ReactNode;
  showClose?: boolean;
  initialFocus?: 'input' | 'button';
  returnFocus?: HTMLElement | null;
  formId?: string;
}) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const [dialogNode, setDialogNode] = useState<HTMLDialogElement | null>(null);
  const setDialogRefs = useCallback((node: HTMLDialogElement | null) => {
    dialog.current = node;
    setDialogNode(node);
  }, []);
  const visible = useContext(OverlayVisibilityContext);
  const returnFocusRef = useRef<HTMLElement | null | undefined>(returnFocus);
  returnFocusRef.current = returnFocus;
  const initialFocusRef = useRef(initialFocus);
  initialFocusRef.current = initialFocus;

  useEffect(() => {
    if (!visible) return;
    const previous = returnFocusRef.current ?? document.activeElement;
    const releaseScroll = lockPageScroll(dialog.current?.ownerDocument ?? document);
    return () => {
      releaseScroll();
      const restore = returnFocusRef.current ?? previous;
      if (restore instanceof HTMLElement && restore.isConnected) {
        restore.focus({ preventScroll: true });
      }
    };
  }, [visible]);

  useLayoutEffect(() => {
    if (!visible || !dialogNode) return;
    const targets = focusableElements(dialogNode);
    const target =
      initialFocusRef.current === 'input'
        ? targets.find((element) =>
            element.matches(
              'input, textarea, select, [role="spinbutton"], [role="combobox"], [data-ui-select]',
            ),
          )
        : targets.find((element) => element.matches('button:not(.dialog-close)'));
    (target ?? targets[0] ?? dialogNode).focus({ preventScroll: true });
  }, [visible, dialogNode]);

  if (!visible) return null;

  return (
    <Dialog
      open
      modal
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) cancel();
      }}
    >
      <DialogContent
        ref={setDialogRefs}
        className={className}
        aria-modal="true"
        aria-busy={busy || undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Tab' || event.defaultPrevented) return;
          const targets = focusableElements(event.currentTarget);
          const first = targets[0];
          const last = targets[targets.length - 1];
          if (!first || !last) {
            event.preventDefault();
            return;
          }
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          event.preventDefault();
        }}
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
      >
        <DialogHeader>
          {icon && (
            <span className="dialog-icon" aria-hidden="true">
              {icon}
            </span>
          )}
          <DialogTitle>{title}</DialogTitle>
          {showClose && (
            <Button
              type="button"
              variant="ghost"
              size="none"
              className="dialog-close"
              aria-label="关闭弹窗"
              disabled={busy}
              onClick={cancel}
            >
              <X size={18} aria-hidden="true" />
            </Button>
          )}
        </DialogHeader>
        <DialogDescription asChild>
          <div className="dialog-content">{children}</div>
        </DialogDescription>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={busy} onClick={cancel}>
            {cancelLabel}
          </Button>
          {extraActions}
          {(confirm || formId) && (
            <Button
              variant={confirmVariant === 'danger' ? 'destructive' : 'default'}
              className={confirmVariant === 'danger' ? 'ui-button ui-button-danger' : 'primary'}
              disabled={busy || confirmDisabled}
              type={formId ? 'submit' : 'button'}
              form={formId}
              onClick={formId ? undefined : confirm}
            >
              {busy ? '正在处理…' : confirmLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
