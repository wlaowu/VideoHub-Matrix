import * as React from 'react';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Check, Minus } from 'lucide-react';
import { cn } from './utils';

function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        'peer inline-grid size-[15px] shrink-0 cursor-pointer appearance-none place-content-center rounded-[4px] border border-[#c7d0df] bg-[var(--surface)] text-[var(--accent-text)] shadow-[inset_0_1px_1px_rgb(15_23_42/4%)] transition-[border-color,background-color,box-shadow] duration-150 hover:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] data-[state=checked]:border-[var(--primary)] data-[state=checked]:bg-[var(--primary)] data-[state=checked]:shadow-none data-[state=indeterminate]:border-[var(--primary)] data-[state=indeterminate]:bg-[var(--primary)] data-[state=indeterminate]:shadow-none disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/22',
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current"
      >
        {props.checked === 'indeterminate' ? (
          <Minus size={12} strokeWidth={2.75} aria-hidden="true" />
        ) : (
          <Check size={12} strokeWidth={2.75} aria-hidden="true" />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/** Semantic checkbox input primitive preserving native indeterminate/form/change contracts. */
function CheckboxInput({
  className,
  indeterminate = false,
  ref,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'> & {
  indeterminate?: boolean;
}) {
  const innerRef = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => {
    if (innerRef.current) innerRef.current.indeterminate = indeterminate;
  }, [indeterminate, props.checked]);

  return (
    <input
      {...props}
      ref={(node) => {
        innerRef.current = node;
        if (node) node.indeterminate = indeterminate;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      }}
      type="checkbox"
      data-slot="checkbox-input"
      className={cn(
        'inline-grid size-[15px] min-h-[15px] shrink-0 cursor-pointer appearance-none place-content-center rounded-[4px] border border-[#c7d0df] bg-[var(--surface)] p-0 align-middle shadow-[inset_0_1px_1px_rgb(15_23_42/4%)] transition-[border-color,background-color,box-shadow] duration-150 hover:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] checked:border-[var(--primary)] checked:bg-[var(--primary)] checked:shadow-none indeterminate:border-[var(--primary)] indeterminate:bg-[var(--primary)] indeterminate:shadow-none disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/22',
        className,
      )}
    />
  );
}

export { Checkbox, CheckboxInput };
