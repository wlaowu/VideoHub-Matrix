import { useId, type ReactNode } from 'react';

export type FieldInfo = {
  label: string;
  hint?: string;
  error?: string;
};

export function useFieldIds({
  id,
  hint,
  error,
  'aria-describedby': describedBy,
}: FieldInfo & { id?: string; 'aria-describedby'?: string }) {
  const generated = useId();
  const controlId = id ?? generated;
  return {
    id: controlId,
    describedBy:
      [describedBy, hint ? `${controlId}-hint` : '', error ? `${controlId}-error` : '']
        .filter(Boolean)
        .join(' ') || undefined,
  };
}

export function Field({
  id,
  label,
  hint,
  error,
  required,
  children,
}: FieldInfo & { id: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="field ui-field">
      <label htmlFor={id}>
        {label}
        {required && <span aria-hidden="true">*</span>}
      </label>
      {children}
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="ui-field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
