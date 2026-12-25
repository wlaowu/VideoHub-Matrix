import type { ComponentProps, ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Button as ShadcnButton } from './primitives/button';
import { cn } from './primitives/utils';
import { Tooltip } from './Tooltip';

export type ButtonProps = ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  busy?: boolean;
  busyLabel?: string;
};

const variantMap = {
  primary: 'default',
  secondary: 'secondary',
  ghost: 'ghost',
  danger: 'destructive',
} as const;

export function Button({
  variant = 'secondary',
  busy = false,
  busyLabel = '正在处理…',
  disabled,
  type = 'button',
  className = '',
  children,
  title,
  ...props
}: ButtonProps) {
  return (
    <Tooltip content={title}>
      <ShadcnButton
        {...props}
        type={type}
        variant={variantMap[variant]}
        className={cn(
          'ui-button',
          `ui-button-${variant}`,
          variant === 'primary' && 'primary',
          className,
        )}
        disabled={disabled || busy}
        aria-busy={busy || props['aria-busy']}
      >
        {busy && <LoaderCircle size={16} className="ui-spin" aria-hidden="true" />}
        {busy ? busyLabel : children}
      </ShadcnButton>
    </Tooltip>
  );
}

export function IconButton({
  label,
  children,
  className = '',
  ...props
}: Omit<ButtonProps, 'aria-label' | 'children' | 'busyLabel'> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <Button
      {...props}
      aria-label={label}
      title={props.title ?? label}
      className={cn('ui-icon-button', className)}
      busyLabel=""
    >
      {children}
    </Button>
  );
}
