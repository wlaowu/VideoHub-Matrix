import * as React from 'react';
import { cn } from './utils';

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'w-full min-w-0 min-h-[var(--control-height,40px)] rounded-[var(--radius-control)] border border-[var(--control-border)] bg-[var(--surface)] px-3 py-2 text-sm leading-[1.45] text-[var(--text)] transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-[var(--muted)] placeholder:opacity-90 hover:enabled:border-[var(--muted)] focus-visible:border-[var(--accent)] focus-visible:shadow-[var(--focus-ring)] disabled:bg-[var(--subtle)] disabled:text-[var(--muted)] aria-[invalid=true]:border-[var(--error)]',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
