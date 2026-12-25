import * as React from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from './utils';

function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'peer inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-[20px] border border-[var(--control-border)] bg-[var(--subtle)] p-[3px] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[3px] focus-visible:outline-[var(--accent)] data-[state=checked]:border-[var(--primary)] data-[state=checked]:bg-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-4 rounded-full bg-[var(--muted)] transition-transform duration-150 data-[state=checked]:translate-x-[14px] data-[state=checked]:bg-[var(--accent-text)]"
      />
    </SwitchPrimitive.Root>
  );
}

/** Semantic switch input primitive preserving invisible-input track accessibility contracts. */
function SwitchInput({
  className,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type' | 'role'>) {
  return (
    <input
      {...props}
      type="checkbox"
      role="switch"
      data-slot="switch-input"
      className={cn(className)}
    />
  );
}

export { Switch, SwitchInput };
