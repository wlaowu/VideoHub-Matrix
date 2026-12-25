import * as React from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { cn, mergeRefs, usePopperZoomFix, usePortalContainer } from './utils';

function Popover({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverAnchor({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;
}

const PopoverContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<typeof PopoverPrimitive.Content> & {
    container?: HTMLElement | null;
  }
>(function PopoverContent(
  { className, align = 'start', sideOffset = 6, collisionPadding = 12, container, ...props },
  ref,
) {
  const portalContainer = usePortalContainer();
  const innerRef = React.useRef<HTMLDivElement>(null);
  const refs = mergeRefs(ref, innerRef);
  usePopperZoomFix(innerRef);
  return (
    <PopoverPrimitive.Portal container={container ?? portalContainer ?? undefined}>
      <PopoverPrimitive.Content
        ref={refs}
        data-slot="popover-content"
        data-ui-popup
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'ui-choice-popup z-[100] max-w-[min(460px,calc(100vw-24px))] overflow-auto rounded-[10px] border border-[var(--border)] bg-[var(--surface)] text-sm leading-normal text-[var(--text)] shadow-[var(--menu-shadow)] outline-none',
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
});

export { Popover, PopoverAnchor, PopoverContent, PopoverTrigger };
