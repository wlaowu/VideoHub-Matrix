import {
  cloneElement,
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useId,
  useState,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react';
import * as Primitive from '@radix-ui/react-tooltip';
import '../../styles/tooltip.css';

const TooltipContext = createContext(false);

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipContext.Provider value={true}>
      <Primitive.Provider delayDuration={400} skipDelayDuration={200}>
        {children}
      </Primitive.Provider>
    </TooltipContext.Provider>
  );
}

/** Text-only supplementary help; keep actions and essential information in the page. */
type TooltipProps = {
  content?: string;
  children: ReactElement<HTMLAttributes<HTMLElement>>;
  overflowOnly?: boolean;
};

export function Tooltip(props: TooltipProps) {
  const provided = useContext(TooltipContext);
  if (!props.content) return props.children;
  return provided ? (
    <TooltipBody {...props} />
  ) : (
    <TooltipProvider>
      <TooltipBody {...props} />
    </TooltipProvider>
  );
}

function TooltipBody({
  content,
  children,
  overflowOnly = false,
}: {
  content?: string;
  children: ReactElement<HTMLAttributes<HTMLElement>>;
  overflowOnly?: boolean;
}) {
  const id = useId();
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useCallback((node: HTMLElement | null) => setTrigger(node), []);
  useLayoutEffect(() => {
    if (!trigger || !overflowOnly) return;
    const measure = () =>
      setTruncated(
        trigger.scrollWidth > trigger.clientWidth + 1 ||
          trigger.scrollHeight > trigger.clientHeight + 1,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(trigger);
    return () => observer.disconnect();
  }, [trigger, content, overflowOnly]);
  if (!content) return children;
  const enabled = !overflowOnly || truncated;
  const container = trigger?.closest<HTMLElement>('dialog[open], [popover]') ?? undefined;
  const staticTrigger =
    trigger &&
    !trigger.closest('a[href], button, input, select, textarea, [contenteditable="true"]') &&
    !trigger.closest('[aria-hidden="true"], [hidden], [inert]') &&
    children.props['aria-hidden'] !== true &&
    children.props['aria-hidden'] !== 'true';
  const describedBy =
    [children.props['aria-describedby'], enabled && open ? id : undefined]
      .filter(Boolean)
      .join(' ') || undefined;
  return (
    <Primitive.Root open={enabled && open} onOpenChange={(next) => setOpen(enabled && next)}>
      <Primitive.Trigger
        asChild
        ref={ref}
        data-ui-tooltip-trigger={staticTrigger ? 'text' : undefined}
      >
        {cloneElement(children, {
          title: undefined,
          tabIndex: children.props.tabIndex ?? (enabled && staticTrigger ? 0 : undefined),
          'aria-describedby': describedBy,
        })}
      </Primitive.Trigger>
      <Primitive.Portal container={container}>
        <Primitive.Content
          id={id}
          className="ui-tooltip"
          sideOffset={8}
          collisionPadding={12}
          collisionBoundary={container}
          hideWhenDetached
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }}
        >
          {content}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
