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

type Trigger = ReactElement<
  Pick<ComponentProps<'button'>, 'disabled' | 'title' | 'aria-describedby'>,
  'button' | 'a'
>;
type Side = 'top' | 'right';

/** Supplementary help only. Keep errors, unavailable reasons and actions visible in the page. */
export function Tooltip({
  content,
  children,
  side = 'top',
}: {
  content?: string;
  children: Trigger;
  side?: Side;
}) {
  return content?.trim() ? (
    <TooltipBody content={content} trigger={children} side={side} />
  ) : (
    children
  );
}

function TooltipBody({
  content,
  trigger,
  side,
}: {
  content: string;
  trigger: Trigger;
  side: Side;
}) {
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
        <TooltipContent side={side} sideOffset={8} collisionPadding={12}>
          {content}
        </TooltipContent>
      </TooltipRoot>
    </TooltipProvider>
  );
}
