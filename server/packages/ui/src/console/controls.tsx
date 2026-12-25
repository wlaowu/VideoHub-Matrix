import {
  cloneElement,
  isValidElement,
  useId,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
  type HTMLAttributes,
} from 'react';
import { Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { Spinner } from '../components/ui/Spinner';
import { Slottable } from '@radix-ui/react-slot';
import { Field } from '@videobuddy/platform-ui';
import { Button as ShadcnButton } from './primitives/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from './primitives/input-group';
import { cn } from './utils';
import { useFieldError } from '../components/ui/Form';
import { CalendarInput, isCalendarInputType } from '../components/ui/CalendarInput';
import '../styles/console-controls.css';
import { Tooltip } from '../components/ui/Tooltip';

// Preserve the management pages' API while adopting the same shadcn primitives everywhere.
export function Button({
  variant = 'secondary',
  size = 'default',
  busy = false,
  disabled,
  children,
  className,
  asChild = false,
  onClickCapture,
  onAuxClickCapture,
  onKeyDownCapture,
  tabIndex,
  title,
  ...props
}: Omit<ComponentProps<typeof ShadcnButton>, 'variant' | 'size'> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'default' | 'sm' | 'large' | 'icon' | 'none';
  busy?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  const blocked = Boolean(disabled || busy);
  const childTitle =
    asChild && isValidElement<HTMLAttributes<HTMLElement>>(children)
      ? children.props.title
      : undefined;
  const tooltipTitle = title ?? childTitle;
  const normalized =
    childTitle && isValidElement<HTMLAttributes<HTMLElement>>(children)
      ? cloneElement(children, { title: undefined })
      : children;
  // Radix Slot lets the child's props win and invokes its handler first. Normalize the
  // disabled child before composition, so it cannot override the activation boundary.
  const content =
    asChild && blocked && isValidElement<HTMLAttributes<HTMLElement>>(normalized)
      ? cloneElement(normalized, {
          tabIndex: -1,
          'aria-disabled': true,
          'aria-busy': busy || undefined,
          onClickCapture: undefined,
          onAuxClickCapture: undefined,
          onKeyDownCapture: undefined,
        })
      : normalized;
  const control = (
    <ShadcnButton
      type={asChild ? undefined : 'button'}
      {...props}
      asChild={asChild}
      variant={
        { primary: 'default', secondary: 'outline', ghost: 'ghost', danger: 'outline' }[variant] as
          'default' | 'outline' | 'ghost'
      }
      size={
        size === 'large' ? 'lg' : size === 'sm' ? 'sm' : size === 'icon' ? 'icon-sm' : 'default'
      }
      className={cn(
        'ui-button rounded-[8px]',
        size === 'none'
          ? 'h-auto min-h-0 p-0'
          : size === 'icon'
            ? 'ui-button-icon size-[32px] min-h-[32px] rounded-[7.5px]'
            : size === 'sm'
              ? 'h-[28px] min-h-[28px] rounded-[6.5px] px-2.5 text-[12px]'
              : 'h-[34px] min-h-[34px] px-3.25 text-[12.5px]',
        `ui-button-${variant}`,
        size === 'large' && 'ui-button-large h-[42px] min-h-[42px] px-4.5 text-[13.5px]',
        blocked && 'aria-disabled:pointer-events-none aria-disabled:opacity-50',
        variant === 'danger' &&
          'border-destructive/35 bg-destructive/6 text-destructive hover:border-destructive/60 hover:bg-destructive/12 hover:text-destructive',
        className,
      )}
      disabled={asChild ? undefined : blocked}
      aria-disabled={blocked || props['aria-disabled']}
      aria-busy={busy || undefined}
      tabIndex={asChild && blocked ? -1 : tabIndex}
      onClickCapture={(event) => {
        if (blocked) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onClickCapture?.(event);
      }}
      onAuxClickCapture={(event) => {
        if (blocked) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onAuxClickCapture?.(event);
      }}
      onKeyDownCapture={(event) => {
        if (blocked && ['Enter', ' '].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onKeyDownCapture?.(event);
      }}
    >
      {busy && <Spinner size={16} />}
      <Slottable>{content}</Slottable>
    </ShadcnButton>
  );
  return tooltipTitle ? <Tooltip content={tooltipTitle}>{control}</Tooltip> : control;
}

export function TextField({
  label,
  hint,
  error,
  layout,
  width,
  unit,
  icon,
  endAction,
  controlSize = 'default',
  className,
  ...props
}: ComponentProps<'input'> & {
  label: string;
  hint?: string;
  error?: string;
  layout?: 'stacked' | 'inline' | 'hidden';
  width?: 'full' | 'short' | 'medium';
  unit?: string;
  icon?: ReactNode;
  endAction?: ReactNode;
  controlSize?: 'default' | 'large';
}) {
  const generated = useId(),
    id = props.id ?? generated;
  const validationError = useFieldError(id, error);
  return (
    <Field label={label} hint={hint} error={error} id={id} layout={layout} width={width}>
      <div className="console-field-row">
        {isCalendarInputType(props.type) ? (
          <CalendarInput
            {...props}
            name={props.name ?? label}
            autoComplete={props.autoComplete ?? 'off'}
            type={props.type}
            label={label}
            id={id}
            className={cn(controlSize === 'large' && 'min-h-12', className)}
            aria-invalid={Boolean(validationError) || props['aria-invalid']}
            aria-describedby={hint || validationError ? `${id}-hint` : props['aria-describedby']}
          />
        ) : (
          <InputGroup
            className={cn(
              'console-input-group rounded-[8px]',
              controlSize === 'large' ? 'h-[40px]' : 'h-[34px]',
            )}
            data-disabled={props.disabled || undefined}
          >
            <InputGroupInput
              {...props}
              name={props.name ?? label}
              autoComplete={props.autoComplete ?? (props.type === 'email' ? 'email' : 'off')}
              spellCheck={
                props.spellCheck ??
                (['email', 'url', 'password'].includes(props.type ?? '') ? false : undefined)
              }
              id={id}
              className={cn('ui-input h-full', className)}
              aria-invalid={Boolean(validationError) || props['aria-invalid']}
              aria-describedby={hint || validationError ? `${id}-hint` : props['aria-describedby']}
            />
            {icon && <InputGroupAddon aria-hidden="true">{icon}</InputGroupAddon>}
            {endAction && <InputGroupAddon align="inline-end">{endAction}</InputGroupAddon>}
          </InputGroup>
        )}
        {unit && <span className="ui-field-unit">{unit}</span>}
      </div>
    </Field>
  );
}

export function PasswordField({
  label,
  ...props
}: Omit<ComponentProps<typeof TextField>, 'type' | 'icon' | 'endAction'>) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <TextField
      {...props}
      label={label}
      type={visible ? 'text' : 'password'}
      icon={<LockKeyhole aria-hidden="true" />}
      endAction={
        <Button
          size="icon"
          variant="ghost"
          className="ui-password-visibility"
          disabled={props.disabled}
          aria-label={`${visible ? '隐藏' : '显示'}${label}`}
          aria-pressed={visible}
          onClick={() => setVisible((value) => !value)}
        >
          <Icon aria-hidden="true" />
        </Button>
      }
    />
  );
}
