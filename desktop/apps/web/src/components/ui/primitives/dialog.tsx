import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn, PortalContainerContext } from './utils';

function Dialog({ modal = false, ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" modal={modal} {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn('fixed inset-0 z-50 bg-[var(--scrim)]', className)}
      {...props}
    />
  );
}

const DialogContent = React.forwardRef<
  HTMLDialogElement,
  React.ComponentProps<typeof DialogPrimitive.Content> & {
    showCloseButton?: boolean;
    closeLabel?: string;
    closeDisabled?: boolean;
  }
>(function DialogContent(
  {
    className,
    children,
    showCloseButton = false,
    closeLabel = '关闭弹窗',
    closeDisabled = false,
    ...props
  },
  forwardedRef,
) {
  const [contentNode, setContentNode] = React.useState<HTMLDialogElement | null>(null);
  const setRefs = React.useCallback(
    (node: HTMLDialogElement | null) => {
      setContentNode(node);
      if (typeof forwardedRef === 'function') forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    },
    [forwardedRef],
  );

  return (
    <DialogPortal>
      <div
        data-slot="dialog-overlay"
        aria-hidden="true"
        className="fixed inset-0 z-50 bg-[var(--scrim)]"
      />
      <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center">
        <DialogPrimitive.Content asChild {...props}>
          <dialog
            ref={setRefs}
            open
            data-slot="dialog-content"
            className={cn(
              'pointer-events-auto relative m-0 flex max-h-[calc(100dvh-40px)] w-[min(460px,calc(100%-32px))] flex-col overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-6 text-sm leading-[1.8] text-[var(--text)] shadow-[var(--dialog-shadow)] outline-none',
              className,
            )}
          >
            <PortalContainerContext.Provider value={contentNode}>
              {children}
              {showCloseButton && (
                <DialogPrimitive.Close
                  data-slot="dialog-close"
                  disabled={closeDisabled}
                  aria-label={closeLabel}
                  className="dialog-close absolute top-5 right-5 inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] border border-transparent bg-transparent p-1.5 text-[var(--muted)] hover:enabled:bg-[var(--subtle)] disabled:cursor-not-allowed disabled:opacity-[0.48]"
                >
                  <X size={18} aria-hidden="true" />
                </DialogPrimitive.Close>
              )}
            </PortalContainerContext.Provider>
          </dialog>
        </DialogPrimitive.Content>
      </div>
    </DialogPortal>
  );
});

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('dialog-header mb-5 flex shrink-0 items-center gap-3', className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        'form-actions dialog-actions mt-6 flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-4',
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        'm-0 min-w-0 flex-1 text-xl leading-[1.4] font-semibold text-balance',
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        !props.asChild && 'dialog-description m-0 mb-5 text-sm text-[var(--muted)]',
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
