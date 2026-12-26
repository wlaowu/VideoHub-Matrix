import * as React from 'react';
import { cn } from './utils';

function Card({
  className,
  as: Tag = 'section',
  ...props
}: React.ComponentProps<'section'> & { as?: 'section' | 'aside' }) {
  return (
    <Tag
      data-slot="card"
      className={cn(
        'min-w-0 rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]',
        className,
      )}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }: React.ComponentProps<'header'>) {
  return (
    <header
      data-slot="card-header"
      className={cn(
        'flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] px-6 py-5',
        className,
      )}
      {...props}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<'h2'>) {
  return (
    <h2
      data-slot="card-title"
      className={cn('m-0 text-base leading-normal font-[650]', className)}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <p
      data-slot="card-description"
      className={cn('mt-1 mb-0 text-sm leading-[1.7] text-[var(--muted)]', className)}
      {...props}
    />
  );
}

function CardAction({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-action"
      className={cn('flex flex-wrap items-center gap-2', className)}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="card-content" className={cn('min-w-0 p-6', className)} {...props} />;
}

function CardFooter({ className, ...props }: React.ComponentProps<'footer'>) {
  return (
    <footer
      data-slot="card-footer"
      className={cn('flex items-center border-t border-[var(--border)] px-6 py-4', className)}
      {...props}
    />
  );
}

export { Card, CardHeader, CardFooter, CardTitle, CardAction, CardDescription, CardContent };
