import type { ReactNode } from 'react';
import { EllipsisVertical } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../console/primitives/dropdown-menu';
import { cn } from '../../console/utils';
import { Button } from './controls';
import '../../styles/action-menu.css';

interface Action {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  busy?: boolean;
}

export function ActionMenu({
  label,
  actions,
  triggerContent,
  header,
  className = '',
  triggerClassName = '',
  triggerSize,
  menuClassName = '',
  disabled = false,
}: {
  label: string;
  actions: Action[];
  triggerContent?: ReactNode;
  header?: ReactNode;
  className?: string;
  triggerClassName?: string;
  triggerSize?: 'default' | 'sm' | 'large' | 'icon' | 'none';
  menuClassName?: string;
  disabled?: boolean;
}) {
  return (
    <div className={cn('inline-flex', className)}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size={triggerSize}
            disabled={disabled}
            aria-label={label}
            className={cn(
              triggerSize !== 'none' && 'ui-action-menu-trigger',
              !triggerContent && 'ui-action-menu-icon-trigger',
              triggerClassName,
            )}
          >
            {triggerContent ?? <EllipsisVertical size={17} aria-hidden="true" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className={cn('ui-action-menu', menuClassName)}>
          {header}
          {actions.map((action) => (
            <DropdownMenuItem
              key={action.label}
              variant={action.danger ? 'destructive' : 'default'}
              disabled={action.disabled || action.busy}
              className={cn(action.danger && 'ui-action-danger')}
              onSelect={() => {
                if (!action.disabled && !action.busy) action.onSelect();
              }}
            >
              {action.icon}
              <span>{action.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
