import {
  cloneElement,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ReactElement,
} from 'react';
import { OverlayVisibilityContext } from './OverlayVisibility';
import { TooltipContent, TooltipProvider, TooltipRoot, TooltipTrigger } from './primitives/tooltip';

type Trigger = ReactElement<ComponentProps<'button'>, 'button'>;

/** Supplementary help only. Keep errors, unavailable reasons and actions visible in the page. */
export function Tooltip({ content, children }: { content?: string; children: Trigger }) {
  return content?.trim() ? <TooltipBody content={content} trigger={children} /> : children;
}

function TooltipBody({ content, trigger }: { content: string; trigger: Trigger }) {
  const visible = useContext(OverlayVisibilityContext);
  const [open, setOpen] = useState(false);
  const disabled = Boolean(trigger.props.disabled) || !visible;

  useEffect(() => {
    setOpen(false);
  }, [content, disabled]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onScroll = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('.ui-tooltip')) return;
      setOpen(false);
    };
    window.addEventListener('resize', close);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={120} disableHoverableContent>
      <TooltipRoot
        open={open && !disabled}
        onOpenChange={(next) => {
          if (!disabled) setOpen(next);
          else setOpen(false);
        }}
      >
        <TooltipTrigger asChild aria-describedby={trigger.props['aria-describedby']}>
          {cloneElement(trigger, {
            title: undefined,
            'aria-describedby': undefined,
          })}
        </TooltipTrigger>
        <TooltipContent sideOffset={8} collisionPadding={12}>
          {content}
        </TooltipContent>
      </TooltipRoot>
    </TooltipProvider>
  );
}
