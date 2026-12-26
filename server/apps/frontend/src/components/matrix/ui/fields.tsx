'use client';

import { useId, type ComponentProps, type ReactNode } from 'react';
import clsx from 'clsx';
import { get, useFormContext } from 'react-hook-form';
import { Input as PostizInput } from '@gitroom/react/form/input';
import { Select as PostizSelect } from '@gitroom/react/form/select';
import { TranslatedLabel } from '@gitroom/react/translation/translated-label';
import { controlFocus } from './focus';

type InputProps = ComponentProps<typeof PostizInput>;
type SelectProps = ComponentProps<typeof PostizSelect>;

// Postiz renders sibling divs for labels and errors. Keep its form registration
// and controls, but associate a single translated native label and error here.
function useField(props: InputProps | SelectProps, hideError = false) {
  const generatedId = useId();
  const id = props.id || generatedId;
  const form = useFormContext();
  const error = props.error || get(form?.formState.errors, props.name)?.message;
  const errorId = `${id}-error`;
  const describedBy = [props['aria-describedby'], error && errorId].filter(Boolean).join(' ');

  const attributes = {
    id,
    label: '',
    translationKey: '',
    'aria-label': props['aria-label']?.trim() || undefined,
    'aria-invalid': error ? true : props['aria-invalid'],
    'aria-describedby': describedBy || undefined,
  };

  function wrap(control: ReactNode) {
    return (
      <div className="flex min-w-0 flex-col gap-[6px]">
        {props.label && (
          <label htmlFor={id} className="text-[14px]">
            <TranslatedLabel
              label={props.label}
              translationKey={props.translationKey}
              translationParams={props.translationParams}
            />
          </label>
        )}
        {control}
        {(!hideError || error) && (
          <div
            id={errorId}
            className={hideError ? 'sr-only' : 'text-xs text-red-700 dark:text-red-300'}
          >
            {error || <>&nbsp;</>}
          </div>
        )}
      </div>
    );
  }

  return { attributes, wrap };
}

export function Input({ className, ...props }: InputProps) {
  const { attributes, wrap } = useField(props, props.removeError);
  return wrap(
    <PostizInput
      {...props}
      {...attributes}
      removeError
      className={clsx(
        // Postiz applies className to the wrapper around the input and icon.
        'matrix-field',
        'min-w-0 max-w-full !border-newTextColor/60 [&_input]:min-w-0 [&_input]:w-full [&_input]:placeholder:!text-newTextColor/70',
        'focus-within:!outline focus-within:!outline-2 focus-within:!outline-offset-[-3px] focus-within:!outline-current',
        className,
      )}
    />,
  );
}

export function Select({ className, ...props }: SelectProps) {
  const { attributes, wrap } = useField(props, props.hideErrors);
  return wrap(
    <PostizSelect
      {...props}
      {...attributes}
      hideErrors
      className={clsx(
        controlFocus,
        'matrix-field',
        'w-full min-w-0 max-w-full truncate !border-newTextColor/60',
        className,
      )}
    />,
  );
}
