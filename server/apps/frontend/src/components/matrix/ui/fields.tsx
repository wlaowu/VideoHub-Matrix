'use client';

import {
  cloneElement,
  useEffect,
  useId,
  useState,
  type ComponentProps,
  type ReactNode,
  type ReactElement,
  type Ref,
  type ChangeEventHandler,
  type FocusEventHandler,
} from 'react';
import clsx from 'clsx';
import { Eye, EyeOff } from 'lucide-react';
import { get, useFormContext, type UseFormRegisterReturn } from 'react-hook-form';
import { Input as PostizInput } from '@gitroom/react/form/input';
import { Select as PostizSelect } from '@gitroom/react/form/select';
import { TranslatedLabel } from '@gitroom/react/translation/translated-label';
import { controlFocus } from './focus';
import { Button } from './button';
import './forms.css';
import './select.css';

type InputProps = ComponentProps<typeof PostizInput>;
type SelectProps = ComponentProps<typeof PostizSelect>;
type TextareaProps = ComponentProps<'textarea'> &
  Pick<
    InputProps,
    'disableForm' | 'name' | 'label' | 'translationKey' | 'translationParams' | 'error'
  >;

// A caller may spread register(name), pass only a name, or supply a separate
// DOM ref. A spread registration already owns its ref and event handlers.
export function bindField<T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
  props: { ref?: Ref<T>; onChange?: ChangeEventHandler<T>; onBlur?: FocusEventHandler<T> },
  registration?: UseFormRegisterReturn,
) {
  if (!registration) return {};
  const { ref, onBlur, onChange } = props;
  const isRegistered = onChange === registration.onChange;
  const attach = (node: T | null) => {
    registration.ref(node);
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  };
  return {
    ...registration,
    ref: ref && isRegistered ? ref : ref ? attach : registration.ref,
    onBlur: onBlur ?? registration.onBlur,
    onChange: onChange ?? registration.onChange,
  };
}

// Postiz renders sibling divs for labels and errors. Keep its form registration
// and controls, but associate a single translated native label and error here.
function useField(props: InputProps | SelectProps | TextareaProps, hideError = false) {
  const generatedId = useId();
  const id = props.id || generatedId;
  const form = useFormContext();
  const error =
    props.error || (!props.disableForm && get(form?.formState.errors, props.name)?.message);
  const errorId = `${id}-error`;
  const describedBy = [props['aria-describedby'], error && errorId].filter(Boolean).join(' ');

  const attributes = {
    id,
    'aria-label': props['aria-label']?.trim() || undefined,
    'aria-invalid': error ? true : props['aria-invalid'],
    'aria-describedby': describedBy || undefined,
  };

  function wrap(control: ReactNode) {
    return (
      <div className="matrix-field-group flex min-w-0 flex-col gap-[6px]">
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
        {((!props.disableForm && !hideError) || error) && (
          <div
            id={errorId}
            aria-live="polite"
            className={hideError ? 'sr-only' : 'matrix-field-error'}
          >
            {error || <>&nbsp;</>}
          </div>
        )}
      </div>
    );
  }

  return { attributes, wrap, form: props.disableForm ? undefined : form };
}

export function Input({ className, revealLabel, ...props }: InputProps & { revealLabel?: string }) {
  const { attributes, wrap, form } = useField(props, props.removeError);
  const field = (
    <PostizInput
      autoComplete={props.type === 'search' ? 'off' : undefined}
      spellCheck={props.type === 'search' || props.type === 'email' ? false : undefined}
      {...props}
      {...attributes}
      {...bindField(props, form?.register(props.name))}
      label=""
      translationKey=""
      disableForm
      removeError
      className={clsx(
        // Postiz applies className to the wrapper around the input and icon.
        'matrix-field',
        'min-w-0 max-w-full !border-newTextColor/60 [&_input]:min-w-0 [&_input]:w-full [&_input]:placeholder:!text-newTextColor/70',
        'focus-within:!outline focus-within:!outline-2 focus-within:!outline-offset-[-3px] focus-within:!outline-current',
        className,
      )}
    />
  );
  return wrap(
    props.type === 'password' && revealLabel ? (
      <PasswordControl label={revealLabel} field={field} disabled={props.disabled} />
    ) : (
      field
    ),
  );
}

function PasswordControl({
  label,
  field,
  disabled,
}: {
  label: string;
  field: ReactElement<InputProps>;
  disabled?: boolean;
}) {
  const [shown, show] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const mask = () => show(false);
    window.addEventListener('blur', mask);
    return () => window.removeEventListener('blur', mask);
  }, [shown]);
  return (
    <div
      className="matrix-password"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) show(false);
      }}
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' ||
          (event.key === 'Enter' && event.target instanceof HTMLInputElement)
        )
          show(false);
      }}
    >
      {cloneElement(field, {
        type: shown && !disabled ? 'text' : 'password',
        spellCheck: false,
        autoCapitalize: 'none',
        autoCorrect: 'off',
      })}
      <Button
        variant="icon"
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-controls={field.props.id}
        aria-pressed={shown && !disabled}
        onClick={() => show(!shown)}
      >
        {shown ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
      </Button>
    </div>
  );
}

export function Select({ className, ...props }: SelectProps) {
  const { attributes, wrap, form } = useField(props, props.hideErrors);
  return wrap(
    <PostizSelect
      {...props}
      {...attributes}
      {...bindField(props, form?.register(props.name, props.extraForm))}
      label=""
      translationKey=""
      disableForm
      hideErrors
      className={clsx(
        controlFocus,
        'matrix-field',
        !props.multiple && !(props.size && props.size > 1) && 'matrix-select',
        'w-full min-w-0 max-w-full truncate !border-newTextColor/60',
        className,
      )}
    />,
  );
}

// The upstream textarea has no hideErrors switch. Render its native control
// in the same field frame so there is only one label and one live error.
export function Textarea(props: TextareaProps) {
  const { attributes, wrap, form } = useField(props);
  const { className, disableForm, error, label, translationKey, translationParams, ...native } =
    props;
  return wrap(
    <textarea
      {...native}
      {...bindField(props, form?.register(props.name))}
      {...attributes}
      className={clsx('matrix-textarea', className)}
    />,
  );
}
