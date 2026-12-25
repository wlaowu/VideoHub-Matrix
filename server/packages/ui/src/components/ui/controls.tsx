import { Button, TextField } from '../../console/controls';
export { Button, TextField };
export { Select } from './Select';
import {
  useId,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, FolderOpen, Info } from 'lucide-react';
import { useFieldError } from './Form';
import { Alert, AlertDescription, AlertTitle } from '../../console/primitives/alert';
import { Textarea } from '../../console/primitives/textarea';
import { cn } from '../../console/utils';

export function Field({
  label,
  hint,
  error,
  children,
  id,
  layout = 'stacked',
  width = 'full',
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  id: string;
  layout?: 'stacked' | 'inline' | 'hidden';
  width?: 'full' | 'short' | 'medium';
}) {
  const validationError = useFieldError(id, error);
  return (
    <div className={`ui-field ui-field-${layout} ui-field-width-${width}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {(validationError || hint) && (
        <small id={`${id}-hint`} className={validationError ? 'ui-field-error' : ''}>
          {validationError || hint}
        </small>
      )}
    </div>
  );
}
export function PathInput({
  label,
  browseLabel,
  onBrowse,
  browseDisabled,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'width'> & {
  label: string;
  browseLabel: string;
  browseDisabled?: boolean;
  onBrowse: () => void;
}) {
  return (
    <div className="ui-path-input">
      <TextField {...props} label={label} layout="hidden" />
      <Button
        variant="ghost"
        className="ui-path-browse"
        aria-label={browseLabel}
        title={browseLabel}
        disabled={props.disabled || browseDisabled}
        onClick={onBrowse}
      >
        <FolderOpen size={16} aria-hidden="true" />
      </Button>
    </div>
  );
}

export function TextArea({
  label,
  hint,
  error,
  layout,
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  hint?: string;
  error?: string;
  layout?: 'stacked' | 'inline' | 'hidden';
}) {
  const generatedId = useId(),
    id = props.id ?? generatedId;
  const validationError = useFieldError(id, error);
  return (
    <Field label={label} hint={hint} error={error} id={id} layout={layout}>
      <Textarea
        {...props}
        id={id}
        name={props.name ?? label}
        autoComplete={props.autoComplete ?? 'off'}
        className={cn('ui-input ui-textarea', className)}
        aria-invalid={Boolean(validationError) || props['aria-invalid']}
        aria-describedby={
          [props['aria-describedby'], hint || validationError ? `${id}-hint` : undefined]
            .filter(Boolean)
            .join(' ') || undefined
        }
      />
    </Field>
  );
}
export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'error' | 'warning' | 'success';
  title?: string;
  children: ReactNode;
}) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'info' ? Info : AlertCircle;
  const variant =
    tone === 'error'
      ? 'destructive'
      : tone === 'warning'
        ? 'warning'
        : tone === 'success'
          ? 'success'
          : 'default';
  return (
    <Alert variant={variant}>
      <Icon size={17} aria-hidden="true" />
      <div>
        {title && <AlertTitle>{title}</AlertTitle>}
        <AlertDescription>{children}</AlertDescription>
      </div>
    </Alert>
  );
}
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  variant = 'pill',
  className,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{
    value: T;
    label: string;
    disabled?: boolean;
    count?: number;
    tone?: 'default' | 'attention';
  }>;
  onChange: (value: T) => void;
  disabled?: boolean;
  variant?: 'pill' | 'line';
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-variant={variant}
      className={cn('ui-segmented', variant === 'line' && 'ui-segmented-line', className)}
    >
      {options.map((option) => (
        <Button
          key={option.value}
          variant="ghost"
          size="none"
          disabled={disabled || option.disabled}
          aria-pressed={value === option.value}
          data-nonzero={option.count !== undefined && option.count > 0 ? 'true' : undefined}
          data-tone={option.tone}
          onKeyDown={(event) => {
            if (
              !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(
                event.key,
              )
            )
              return;
            event.preventDefault();
            const enabled = options.filter((item) => !item.disabled);
            if (!enabled.length) return;
            const current = enabled.findIndex((item) => item.value === option.value);
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? enabled.length - 1
                  : (current +
                      (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) +
                      enabled.length) %
                    enabled.length;
            onChange(enabled[next].value);
            const buttons = event.currentTarget.parentElement?.querySelectorAll('button');
            buttons?.[options.findIndex((item) => item.value === enabled[next].value)]?.focus();
          }}
          onClick={() => onChange(option.value)}
        >
          <span>{option.label}</span>
          {option.count !== undefined && (
            <span className="ui-segmented-count" aria-hidden="true" translate="no">
              {option.count}
            </span>
          )}
        </Button>
      ))}
    </div>
  );
}
export function SettingRow({
  label,
  hint,
  children,
  below,
}: {
  label: string;
  hint?: string;
  children?: ReactNode;
  below?: ReactNode;
}) {
  return (
    <div className="ui-setting-row">
      <div>
        <strong>{label}</strong>
        {hint && <p>{hint}</p>}
      </div>
      <div className="ui-setting-control">{children}</div>
      {below && <div className="ui-setting-below">{below}</div>}
    </div>
  );
}

export function SettingsSection({
  id,
  title,
  description,
  aside,
  icon,
  children,
  className = '',
  density = 'default',
}: {
  title: string;
  description?: string;
  id?: string;
  aside?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
  density?: 'default' | 'compact';
}) {
  const titleId = useId();
  return (
    <section
      id={id}
      className={`ui-settings-section ${density === 'compact' ? 'ui-settings-section-compact' : ''} ${className}`}
      aria-labelledby={titleId}
    >
      <header className="ui-settings-section-heading">
        <div className="ui-settings-section-title">
          {icon && (
            <span className="ui-settings-section-icon" aria-hidden="true">
              {icon}
            </span>
          )}
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && <p>{description}</p>}
          </div>
        </div>
        {aside}
      </header>
      <div className="ui-settings-section-body">{children}</div>
    </section>
  );
}
