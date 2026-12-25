import { useId, type ReactNode } from 'react';
import {
  Select as ShadcnSelect,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../console/primitives/select';
import { Field } from './controls';

export interface IconSelectOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
}

const EMPTY_OPTION_VALUE = '__vb_empty_select_value__';
const toRadixValue = (value: string) => (value === '' ? EMPTY_OPTION_VALUE : value);
const fromRadixValue = (value: string) => (value === EMPTY_OPTION_VALUE ? '' : value);

export function IconSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  hint,
  error,
  layout,
  id: suppliedId,
  ariaLabel,
  formControl,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<IconSelectOption<T>>;
  onChange: (value: T) => void;
  disabled?: boolean;
  hint?: string;
  error?: string;
  layout?: 'stacked' | 'inline' | 'hidden';
  id?: string;
  ariaLabel?: string;
  formControl?: ReactNode;
}) {
  const generatedId = useId();
  const id = suppliedId ?? generatedId;
  const selected = options.find((option) => option.value === value);
  const hasEnabled = options.some((option) => !option.disabled);

  return (
    <Field label={label} hint={hint} error={error} id={id} layout={layout}>
      {formControl}
      <ShadcnSelect
        value={selected ? toRadixValue(value) : undefined}
        disabled={disabled || !hasEnabled}
        onValueChange={(next) => {
          const resolved = fromRadixValue(next) as T;
          if (resolved !== value) onChange(resolved);
        }}
      >
        <SelectTrigger
          id={id}
          className="ui-icon-select"
          aria-label={ariaLabel ?? label}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={hint || error ? `${id}-hint` : undefined}
        >
          {selected?.icon && (
            <span className="ui-select-icon" aria-hidden="true">
              {selected.icon}
            </span>
          )}
          <span className="ui-select-value">
            <SelectValue placeholder="请选择">{selected?.label ?? '请选择'}</SelectValue>
          </span>
        </SelectTrigger>
        <SelectContent className="ui-select-menu">
          {options.map((option) => (
            <SelectItem
              key={toRadixValue(option.value)}
              value={toRadixValue(option.value)}
              disabled={option.disabled}
              className="ui-select-option"
            >
              <span className="inline-flex items-center gap-2">
                {option.icon && (
                  <span className="ui-select-icon" aria-hidden="true">
                    {option.icon}
                  </span>
                )}
                <span className="ui-select-value">{option.label}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </ShadcnSelect>
    </Field>
  );
}
