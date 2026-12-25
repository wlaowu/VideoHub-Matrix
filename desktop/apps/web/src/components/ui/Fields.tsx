import { useState, type ComponentProps, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Field, useFieldIds, type FieldInfo } from './Field';
import { NumberInput } from './NumberInput';
import { IconButton } from './Button';
import { Input } from './primitives/input';
import { Textarea } from './primitives/textarea';
import { cn } from './primitives/utils';

export type TextFieldProps = ComponentProps<'input'> &
  FieldInfo & { icon?: ReactNode; endAction?: ReactNode };

export function TextField({
  label,
  hint,
  error,
  icon,
  endAction,
  className = '',
  ...props
}: TextFieldProps) {
  const { id, describedBy } = useFieldIds({ label, hint, error, ...props });
  return (
    <Field id={id} label={label} hint={hint} error={error} required={props.required}>
      <div className={cn('ui-input-wrap', icon && 'has-icon', endAction && 'has-action')}>
        {icon && (
          <span className="ui-input-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        <Input
          {...props}
          id={id}
          className={cn('ui-input', className)}
          aria-invalid={error ? true : props['aria-invalid']}
          aria-describedby={describedBy}
          name={props.name ?? id}
          autoComplete={props.autoComplete ?? 'off'}
        />
        {endAction && <span className="ui-input-action">{endAction}</span>}
      </div>
    </Field>
  );
}

export function PasswordField({ label, ...props }: Omit<TextFieldProps, 'type' | 'endAction'>) {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      label={label}
      type={visible ? 'text' : 'password'}
      endAction={
        <IconButton
          label={`${visible ? '隐藏' : '显示'}${label}`}
          variant="ghost"
          aria-pressed={visible}
          disabled={props.disabled}
          onClick={() => setVisible((value) => !value)}
        >
          {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        </IconButton>
      }
    />
  );
}

export function TextArea({
  label,
  hint,
  error,
  className = '',
  ...props
}: ComponentProps<'textarea'> & FieldInfo) {
  const { id, describedBy } = useFieldIds({ label, hint, error, ...props });
  return (
    <Field id={id} label={label} hint={hint} error={error} required={props.required}>
      <Textarea
        {...props}
        id={id}
        className={cn('ui-input', className)}
        aria-invalid={error ? true : props['aria-invalid']}
        aria-describedby={describedBy}
        name={props.name ?? id}
        autoComplete={props.autoComplete ?? 'off'}
      />
    </Field>
  );
}

export function NumberField({
  label,
  hint,
  error,
  ...props
}: Omit<TextFieldProps, 'type' | 'onChange' | 'ref' | 'icon' | 'endAction'> & {
  onValueChange: (value: string) => void;
}) {
  const { id, describedBy } = useFieldIds({ label, hint, error, ...props });
  return (
    <Field id={id} label={label} hint={hint} error={error} required={props.required}>
      <NumberInput
        {...props}
        id={id}
        name={props.name ?? id}
        aria-label={props['aria-label'] ?? label}
        aria-describedby={describedBy}
        aria-invalid={error ? true : props['aria-invalid']}
      />
    </Field>
  );
}
