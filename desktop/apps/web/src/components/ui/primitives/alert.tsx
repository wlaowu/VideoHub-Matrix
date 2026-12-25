import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './utils';

const alertVariants = cva(
  'flex items-start gap-2.5 rounded-[var(--radius-control)] border border-current px-3.5 py-3 text-sm leading-[1.7] [&_svg]:mt-[3px] [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        neutral: 'bg-[var(--subtle)] text-[var(--muted)]',
        success: 'bg-[var(--success-bg)] text-[var(--success)]',
        warning: 'bg-[var(--warning-bg)] text-[var(--warning)]',
        error: 'bg-[var(--error-bg)] text-[var(--error)]',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

function Alert({
  className,
  variant = 'neutral',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return <div data-slot="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}

function AlertTitle({ className, ...props }: React.ComponentProps<'strong'>) {
  return <strong data-slot="alert-title" className={cn('block', className)} {...props} />;
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-description"
      className={cn('min-w-0 wrap-anywhere', className)}
      {...props}
    />
  );
}

export { Alert, AlertTitle, AlertDescription };
