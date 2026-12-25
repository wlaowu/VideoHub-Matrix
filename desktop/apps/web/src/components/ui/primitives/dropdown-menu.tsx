import * as React from 'react';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { cn, mergeRefs, usePopperZoomFix, usePortalContainer } from './utils';

function DropdownMenu({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function DropdownMenuPortal({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />;
}

function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

const DropdownMenuContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<typeof DropdownMenuPrimitive.Content> & {
    container?: HTMLElement | null;
  }
>(function DropdownMenuContent(
  { className, sideOffset = 6, collisionPadding = 12, container, ...props },
  forwardedRef,
) {
  const portalContainer = usePortalContainer();
  const innerRef = React.useRef<HTMLDivElement>(null);
  const refs = mergeRefs(forwardedRef, innerRef);
  usePopperZoomFix(innerRef);
  return (
    <DropdownMenuPrimitive.Portal container={container ?? portalContainer ?? undefined}>
      <DropdownMenuPrimitive.Content
        ref={refs}
        data-slot="dropdown-menu-content"
        data-ui-popup
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'ui-choice-popup z-[100] max-w-[min(460px,calc(100vw-24px))] overflow-auto rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-[5px] text-sm leading-normal text-[var(--text)] shadow-[var(--menu-shadow)] outline-none',
          className,
        )}
        {...props}
        {...(props['aria-label'] && props['aria-labelledby'] === undefined
          ? { 'aria-labelledby': undefined }
          : {})}
      />
    </DropdownMenuPrimitive.Portal>
  );
});

function DropdownMenuGroup({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

function DropdownMenuItem({
  className,
  variant = 'default',
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  variant?: 'default' | 'destructive';
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-variant={variant}
      className={cn(
        'ui-choice-option relative flex min-h-[38px] cursor-default items-center justify-between gap-4 rounded-[6px] px-2.5 py-2 text-sm outline-none select-none wrap-anywhere focus:bg-[var(--subtle)] focus:shadow-[inset_0_0_0_1px_var(--selected-border)] data-[disabled]:pointer-events-none data-[disabled]:opacity-45 [&_svg]:shrink-0',
        variant === 'destructive' && 'danger-action text-[var(--error)]',
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      className={cn('px-2.5 py-1.5 text-xs font-medium text-[var(--muted)]', className)}
      {...props}
    />
  );
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn('my-1 h-px bg-[var(--border)]', className)}
      {...props}
    />
  );
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuSeparator,
};
