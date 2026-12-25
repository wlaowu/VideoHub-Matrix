import * as React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn, mergeRefs, usePopperZoomFix, usePortalContainer } from './utils';

function TooltipProvider({
  delayDuration = 400,
  skipDelayDuration = 120,
  disableHoverableContent = true,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      skipDelayDuration={skipDelayDuration}
      disableHoverableContent={disableHoverableContent}
      {...props}
    />
  );
}

function TooltipRoot({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

function TooltipTrigger({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

const TooltipContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<typeof TooltipPrimitive.Content> & {
    container?: HTMLElement | null;
  }
>(function TooltipContent(
  { className, sideOffset = 8, collisionPadding = 12, container, ...props },
  ref,
) {
  const portalContainer = usePortalContainer();
  const innerRef = React.useRef<HTMLDivElement>(null);
  const [contentNode, setContentNode] = React.useState<HTMLDivElement | null>(null);
  const refs = mergeRefs(ref, innerRef, setContentNode);
  usePopperZoomFix(innerRef);

  React.useLayoutEffect(() => {
    if (!contentNode) return;
    const wrapper = contentNode.closest<HTMLElement>('[data-radix-popper-content-wrapper]');
    if (!wrapper) return;
    const syncPlacement = () => {
      const transform = wrapper.style.transform;
      if (transform && !transform.includes('-200%')) {
        const nextPlacement = contentNode.dataset.side || 'bottom';
        if (contentNode.dataset.placement !== nextPlacement) {
          contentNode.dataset.placement = nextPlacement;
        }
      } else if (contentNode.dataset.placement !== undefined) {
        delete contentNode.dataset.placement;
      }
    };
    syncPlacement();
    const observer = new MutationObserver(syncPlacement);
    observer.observe(wrapper, { attributes: true, attributeFilter: ['style'] });
    observer.observe(contentNode, { attributes: true, attributeFilter: ['data-side'] });
    return () => observer.disconnect();
  }, [contentNode]);

  return (
    <TooltipPrimitive.Portal container={container ?? portalContainer ?? undefined}>
      <TooltipPrimitive.Content
        ref={refs}
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'ui-tooltip pointer-events-none z-[100] max-h-[min(240px,calc(100dvh-24px))] w-max max-w-[min(360px,calc(100vw-24px))] overflow-auto rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-3 py-[9px] text-[13px] leading-[1.65] font-normal whitespace-pre-wrap text-[var(--text)] shadow-[var(--menu-shadow)] wrap-anywhere',
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
});

export { TooltipProvider, TooltipRoot, TooltipTrigger, TooltipContent };
