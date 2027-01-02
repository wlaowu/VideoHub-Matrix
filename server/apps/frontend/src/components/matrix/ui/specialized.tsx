'use client';

import { lazy, Suspense, useId, type ComponentProps } from 'react';
import { get, useFormContext } from 'react-hook-form';
import clsx from 'clsx';
import { TranslatedLabel } from '@gitroom/react/translation/translated-label';
import type { MultiSelect as PostizMultiSelect } from '@gitroom/react/form/multi.select';
import { Checkbox } from './checkbox';
import './forms.css';

export type { MultiSelectOption } from '@gitroom/react/form/multi.select';

// The canonical picker imports the post selector, which itself uses UI controls.
// Do not evaluate the selector or color editor when importing a login field.
const PostizCanonical = /* @__PURE__ */ lazy(async () => ({
  default: (await import('@gitroom/react/form/canonical')).Canonical,
}));
const PostizColorPicker = /* @__PURE__ */ lazy(async () => ({
  default: (await import('@gitroom/react/form/color.picker')).ColorPicker,
}));

export function Canonical(props: ComponentProps<typeof PostizCanonical>) {
  const id = useId();
  const inputId = props.id || id;
  return (
    <Suspense fallback={<div className="matrix-field-pending" aria-busy="true" />}>
      <div className="matrix-canonical">
        <label className="sr-only" htmlFor={inputId}>
          <TranslatedLabel
            label={props.label}
            translationKey={props.translationKey}
            translationParams={props.translationParams}
          />
        </label>
        <PostizCanonical {...props} id={inputId} />
      </div>
    </Suspense>
  );
}

export function ColorPicker(props: ComponentProps<typeof PostizColorPicker>) {
  return (
    <Suspense fallback={<div className="matrix-field-pending" aria-busy="true" />}>
      <div className="matrix-color-picker">
        <PostizColorPicker {...props} />
      </div>
    </Suspense>
  );
}

// Keep the upstream string/number matching and return the caller's exact values.
export function MultiSelect({
  label,
  name,
  options,
  value,
  onChange,
  className,
  error,
  hideErrors,
  translationKey,
  translationParams,
}: ComponentProps<typeof PostizMultiSelect>) {
  const form = useFormContext();
  const message = error || (name && get(form?.formState.errors, name)?.message);
  const errorId = useId();
  return (
    <fieldset
      className="matrix-options"
      aria-invalid={message ? true : undefined}
      aria-describedby={message ? errorId : undefined}
    >
      <legend>
        <TranslatedLabel
          label={label}
          translationKey={translationKey}
          translationParams={translationParams}
        />
      </legend>
      <div className={clsx('matrix-options-list', className)}>
        {options.map((option) => {
          const matches = (current: string | number) => String(current) === String(option.value);
          const checked = value.some(matches);
          return (
            <Checkbox
              key={option.value}
              disableForm
              checked={checked}
              label={option.label}
              onChange={() =>
                onChange(
                  checked ? value.filter((item) => !matches(item)) : [...value, option.value],
                )
              }
            />
          );
        })}
      </div>
      {(!hideErrors || message) && (
        <div
          id={errorId}
          className={hideErrors ? 'sr-only' : 'matrix-field-error'}
          aria-live="polite"
        >
          {message || <>&nbsp;</>}
        </div>
      )}
    </fieldset>
  );
}
