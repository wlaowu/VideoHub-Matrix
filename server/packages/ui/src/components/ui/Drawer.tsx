import { useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../../console/primitives/sheet';
import { Button } from './controls';
import '../../styles/table-drawer.css';

export function Drawer({
  title,
  description,
  children,
  onClose,
  busy = false,
  footer,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  footer?: ReactNode;
}) {
  const previousFocusRef = useRef<Element | null>(
    typeof document !== 'undefined' ? document.activeElement : null,
  );
  return (
    <Sheet
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) onClose();
      }}
    >
      <SheetContent
        side="right"
        aria-busy={busy || undefined}
        className="ui-drawer p-0"
        onCloseAutoFocus={(event) => {
          const previous = previousFocusRef.current;
          if (previous instanceof HTMLElement && previous.isConnected) {
            event.preventDefault();
            previous.focus({ preventScroll: true });
          }
        }}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <div className="modal-title">
          <div className="modal-heading">
            <div>
              <SheetTitle>{title}</SheetTitle>
              {description ? (
                <SheetDescription>{description}</SheetDescription>
              ) : (
                <SheetDescription className="sr-only">{title}</SheetDescription>
              )}
            </div>
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="modal-close"
            disabled={busy}
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
        <div className="ui-drawer-content">{children}</div>
        {footer && <div className="ui-drawer-footer">{footer}</div>}
      </SheetContent>
    </Sheet>
  );
}
