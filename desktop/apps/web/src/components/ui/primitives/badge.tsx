import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './utils';

const badgeVariants = cva(
  'inline-flex max-w-full items-center gap-1.5 rounded-[6px] px-2 py-[5px] text-xs leading-[1.6] font-normal [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-[var(--selected)] text-[var(--accent)]',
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

function Badge({
  className,
  variant = 'neutral',
  asChild = false,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'span';
  const usesLegacyStatusClass = typeof className === 'string' && /\bui-status\b/.test(className);
  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={usesLegacyStatusClass ? className : cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
