import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-[7px] rounded-[var(--radius-control)] border text-sm leading-[1.35] font-medium transition-[background-color,border-color,color,box-shadow,opacity] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[3px] focus-visible:outline-[var(--accent)] disabled:opacity-[0.48] disabled:cursor-not-allowed [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default:
          'primary border-[var(--primary)] bg-[var(--primary)] text-[var(--accent-text)] font-semibold shadow-[0_1px_2px_rgb(26_38_65/12%)] hover:enabled:bg-[var(--primary-hover)] hover:enabled:border-[var(--primary-hover)] active:enabled:bg-[var(--primary-active)] active:enabled:border-[var(--primary-active)]',
        secondary:
          'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:enabled:bg-[var(--subtle)] hover:enabled:border-[var(--control-border)] active:enabled:bg-[var(--selected)]',
        ghost:
          'border-transparent bg-transparent text-[var(--text)] hover:enabled:bg-[var(--subtle)] hover:enabled:border-[var(--control-border)] active:enabled:bg-[var(--selected)]',
        link: 'text-button border-transparent bg-transparent text-[var(--muted)] hover:enabled:bg-[var(--subtle)] hover:enabled:border-[var(--control-border)] active:enabled:bg-[var(--selected)]',
        destructive:
          'border-[var(--error)] bg-[var(--surface)] text-[var(--error)] hover:enabled:bg-[var(--error-bg)] hover:enabled:border-[var(--error)] active:enabled:bg-[var(--error-bg)]',
      },
      size: {
        default: 'min-h-[var(--control-height,40px)] px-[13px] py-2',
        sm: 'min-h-[33px] px-2.5 py-[7px] text-xs',
        xs: 'min-h-[30px] px-2 py-1.5 text-xs',
        icon: 'min-h-[var(--control-height,40px)] w-[var(--control-height,40px)] shrink-0 p-2',
        'icon-sm': 'min-h-8 w-8 shrink-0 p-1.5',
        none: '',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'secondary',
  size = 'default',
  asChild = false,
  type = 'button',
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : 'button';

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
