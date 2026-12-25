import * as React from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { cn, mergeRefs, usePopperZoomFix, usePortalContainer } from './utils';

function Select({ ...props }: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

function SelectGroup({ ...props }: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

function SelectValue({ ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

const SelectTrigger = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<typeof SelectPrimitive.Trigger>
>(function SelectTrigger({ className, children, role = 'button', ...props }, ref) {
  return (
    <SelectPrimitive.Trigger
      ref={ref}
      data-slot="select-trigger"
      className={cn(
        'ui-input ui-select-trigger flex min-h-[var(--control-height,40px)] w-full items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--control-border)] bg-[var(--surface)] px-3 py-2 text-left text-sm leading-[1.45] font-normal text-[var(--text)] transition-[border-color,box-shadow] duration-150 outline-none hover:enabled:border-[var(--muted)] focus-visible:border-[var(--accent)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none data-[state=open]:border-[var(--accent)] data-[state=open]:shadow-[var(--focus-ring)] disabled:cursor-not-allowed disabled:bg-[var(--subtle)] disabled:text-[var(--muted)] disabled:opacity-[0.48] aria-[invalid=true]:border-[var(--error)]',
        className,
      )}
      {...props}
      role={role}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown
          size={16}
          className="ui-select-chevron shrink-0 text-[var(--muted)]"
          aria-hidden="true"
        />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
});

const SelectContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<typeof SelectPrimitive.Content> & {
    container?: HTMLElement | null;
  }
>(function SelectContent(
  {
    className,
    children,
    position = 'popper',
    sideOffset = 6,
    collisionPadding = 12,
    container,
    onKeyDown,
    ...props
  },
  ref,
) {
  const portalContainer = usePortalContainer();
  const innerRef = React.useRef<HTMLDivElement>(null);
  const refs = mergeRefs(ref, innerRef);
  usePopperZoomFix(innerRef);
  return (
    <SelectPrimitive.Portal container={container ?? portalContainer ?? undefined}>
      <SelectPrimitive.Content
        ref={refs}
        data-slot="select-content"
        data-ui-popup
        position={position}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented) return;
          if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
            let candidates = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>(
                '[data-slot="select-item"]:not([data-disabled])',
              ),
            );
            if (['ArrowUp', 'End'].includes(event.key)) {
              candidates = candidates.slice().reverse();
            }
            if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
              const currentIndex = candidates.indexOf(event.target as HTMLElement);
              candidates = candidates.slice(currentIndex + 1);
            }
            const nextNode = candidates[0];
            if (nextNode) {
              nextNode.focus();
              nextNode.scrollIntoView({ block: 'nearest' });
            }
            event.preventDefault();
          }
        }}
        className={cn(
          'ui-choice-popup z-[100] min-w-[var(--radix-select-trigger-width)] max-w-[min(460px,calc(100vw-24px))] overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--surface)] text-sm leading-normal text-[var(--text)] shadow-[var(--menu-shadow)] outline-none',
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport className="ui-choice-list max-h-[320px] w-full overflow-auto p-[5px]">
          {children}
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
});

const SelectItem = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<typeof SelectPrimitive.Item>
>(function SelectItem({ className, children, ...props }, ref) {
  return (
    <SelectPrimitive.Item
      ref={ref}
      data-slot="select-item"
      className={cn(
        'ui-choice-option relative flex min-h-[38px] w-full cursor-default items-center justify-between gap-4 rounded-[6px] px-2.5 py-2 text-sm outline-none select-none wrap-anywhere focus:bg-[var(--subtle)] focus:shadow-[inset_0_0_0_1px_var(--selected-border)] data-[state=checked]:bg-[var(--selected)] data-[state=checked]:font-medium data-[state=checked]:text-[var(--accent)] data-[disabled]:pointer-events-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45',
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <span className="inline-flex size-4 shrink-0 items-center justify-center text-[var(--accent)]">
        <SelectPrimitive.ItemIndicator>
          <Check size={16} aria-hidden="true" />
        </SelectPrimitive.ItemIndicator>
      </span>
    </SelectPrimitive.Item>
  );
});

function SelectHiddenSelect({
  name,
  value,
  disabled,
}: {
  name: string;
  value: string;
  disabled?: boolean;
}) {
  return (
    <select
      hidden
      aria-hidden="true"
      tabIndex={-1}
      name={name}
      value={value}
      disabled={disabled}
      onChange={() => {}}
    >
      <option value={value}>{value}</option>
    </select>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectHiddenSelect,
  SelectItem,
  SelectTrigger,
  SelectValue,
};
