import { useId, type ComponentProps } from 'react';
import { Button } from './Button';
import { SwitchInput } from './primitives/switch';
import { cn } from './primitives/utils';

export function Toggle({
  label,
  hint,
  id,
  className = '',
  ...props
}: Omit<ComponentProps<'input'>, 'type' | 'role' | 'children'> & {
  label: string;
  hint?: string;
}) {
  const generated = useId();
  const controlId = id ?? generated;
  const describedBy = [props['aria-describedby'], hint ? `${controlId}-hint` : '']
    .filter(Boolean)
    .join(' ');
  return (
    <label className={cn('ui-toggle', className)} htmlFor={controlId}>
      <SwitchInput
        {...props}
        id={controlId}
        aria-labelledby={props['aria-labelledby'] ?? `${controlId}-label`}
        aria-describedby={describedBy || undefined}
        name={props.name ?? controlId}
      />
      <span className="ui-toggle-track" aria-hidden="true" />
      <span className="ui-toggle-copy">
        <strong id={`${controlId}-label`}>{label}</strong>
        {hint && <small id={`${controlId}-hint`}>{hint}</small>}
      </span>
    </label>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="segmented-control ui-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <Button
          key={option.value}
          disabled={disabled || option.disabled}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => {
            const backwards = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
            const forwards = event.key === 'ArrowRight' || event.key === 'ArrowDown';
            if (!backwards && !forwards && event.key !== 'Home' && event.key !== 'End') return;
            event.preventDefault();
            const enabled = options.filter((item) => !item.disabled);
            if (!enabled.length) return;
            const current = enabled.findIndex((item) => item.value === option.value);
            const index =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? enabled.length - 1
                  : (current + (backwards ? -1 : 1) + enabled.length) % enabled.length;
            const next = enabled[index];
            onChange(next.value);
            const buttons = event.currentTarget.parentElement?.querySelectorAll('button');
            buttons?.[options.findIndex((item) => item.value === next.value)]?.focus();
          }}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );
}
