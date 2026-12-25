import * as React from 'react';
import { cn } from './utils';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'w-full min-w-0 rounded-[var(--radius-control)] border border-[var(--control-border)] bg-[var(--surface)] px-3 py-2 text-sm leading-[1.65] text-[var(--text)] resize-y transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-[var(--muted)] placeholder:opacity-90 hover:enabled:border-[var(--muted)] focus-visible:border-[var(--accent)] focus-visible:shadow-[var(--focus-ring)] disabled:bg-[var(--subtle)] disabled:text-[var(--muted)] aria-[invalid=true]:border-[var(--error)]',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
