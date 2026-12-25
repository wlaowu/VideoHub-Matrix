import * as React from 'react';
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';
import { cn } from './utils';

function RadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return (
    <RadioGroupPrimitive.Root
      data-slot="radio-group"
      className={cn('grid gap-3', className)}
      {...props}
    />
  );
}

function RadioGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      className={cn(
        'inline-grid size-[17px] shrink-0 cursor-pointer appearance-none place-content-center rounded-full border border-[var(--control-border)] bg-[var(--surface)] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] data-[state=checked]:border-[var(--primary)] data-[state=checked]:bg-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-45',
        className,
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="grid place-content-center"
      >
        <span className="block size-2 rounded-full bg-[var(--accent-text)]" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  );
}

/** Semantic radio input primitive preserving native form/label/radio group contracts. */
function RadioInput({ className, ...props }: Omit<React.ComponentProps<'input'>, 'type'>) {
  return (
    <input
      {...props}
      type="radio"
      data-slot="radio-input"
      className={cn(
        'inline-grid size-[17px] min-h-[17px] shrink-0 cursor-pointer appearance-none place-content-center rounded-full border border-[var(--control-border)] bg-[var(--surface)] p-0 align-middle focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] checked:border-[var(--primary)] checked:bg-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-45',
        className,
      )}
    />
  );
}

export { RadioGroup, RadioGroupItem, RadioInput };
