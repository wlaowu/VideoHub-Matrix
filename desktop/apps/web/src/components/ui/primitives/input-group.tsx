import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './utils';
import { Button } from './button';
import { Input } from './input';

function InputGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="input-group"
      role="group"
      className={cn(
        'group/input-group relative flex w-full min-w-0 items-center rounded-[var(--radius-control)] border border-[var(--control-border)] bg-[var(--surface)] transition-[border-color,box-shadow] duration-150 outline-none',
        'min-h-[var(--control-height,40px)]',
        'hover:not-has-[:disabled]:border-[var(--muted)]',
        'has-[[data-slot=input-group-control]:focus-visible]:border-[var(--accent)] has-[[data-slot=input-group-control]:focus-visible]:shadow-[var(--focus-ring)]',
        'has-[[data-slot][aria-invalid=true]]:border-[var(--error)]',
        'has-[:disabled]:bg-[var(--subtle)]',
        className,
      )}
      {...props}
    />
  );
}

const inputGroupAddonVariants = cva(
  'flex h-auto items-center justify-center gap-1.5 text-sm text-[var(--muted)] select-none [&_svg]:shrink-0',
  {
    variants: {
      align: {
        'inline-start': 'order-first pl-3',
        'inline-end': 'order-last pr-1.5',
      },
    },
    defaultVariants: {
      align: 'inline-start',
    },
  },
);

function InputGroupAddon({
  className,
  align = 'inline-start',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof inputGroupAddonVariants>) {
  return (
    <div
      data-slot="input-group-addon"
      data-align={align}
      className={cn(inputGroupAddonVariants({ align }), className)}
      {...props}
    />
  );
}

function InputGroupButton({
  className,
  type = 'button',
  variant = 'ghost',
  size = 'icon-sm',
  ...props
}: React.ComponentProps<typeof Button>) {
  return <Button type={type} variant={variant} size={size} className={cn(className)} {...props} />;
}

function InputGroupInput({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <Input
      data-slot="input-group-control"
      className={cn(
        'flex-1 rounded-none border-0 bg-transparent shadow-none focus-visible:border-0 focus-visible:shadow-none disabled:bg-transparent',
        className,
      )}
      {...props}
    />
  );
}

export { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput };
