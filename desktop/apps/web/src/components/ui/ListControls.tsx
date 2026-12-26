import type { ComponentProps } from 'react';
import { Search } from 'lucide-react';
import { Button } from './primitives/button';
import { Input } from './primitives/input';
import { cn } from './primitives/utils';

export function SearchInput({
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'type'> & { 'aria-label': string }) {
  return (
    <div className={cn('ui-search', className)}>
      <Search size={15} aria-hidden="true" />
      <Input autoComplete="off" spellCheck={false} {...props} type="search" />
    </div>
  );
}

export function FilterButton({
  count,
  children,
  ...props
}: Omit<ComponentProps<'button'>, 'type' | 'className'> & {
  count: number;
  'aria-pressed': boolean;
}) {
  return (
    <Button {...props} variant="ghost" size="none" className="ui-filter-button">
      {children}
      <span>{count}</span>
    </Button>
  );
}

export function TableRowButton({
  identifier,
  children,
  ...props
}: Omit<ComponentProps<'button'>, 'type' | 'className'> & { identifier: string }) {
  return (
    <Button {...props} variant="ghost" size="none" className="ui-row-button">
      <span>{children}</span>
      <span className="ui-row-id" translate="no">
        {identifier}
      </span>
    </Button>
  );
}
