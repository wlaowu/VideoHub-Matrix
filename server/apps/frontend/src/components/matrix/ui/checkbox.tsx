'use client';

import { type ComponentPropsWithRef } from 'react';
import clsx from 'clsx';
import { useFormContext } from 'react-hook-form';
import { bindField } from './fields';
import './forms.css';

type CheckboxProps = Omit<ComponentPropsWithRef<'input'>, 'type'> & {
  label?: string;
  disableForm?: boolean;
  variant?: 'default' | 'hollow';
};

export function Checkbox({ label, disableForm, className, variant, ...props }: CheckboxProps) {
  const form = useFormContext();
  const registration = !disableForm && form && props.name ? form.register(props.name) : undefined;
  return (
    <label
      htmlFor={props.id}
      className={clsx('matrix-checkbox', variant === 'hollow' && 'is-hollow', className)}
    >
      <input type="checkbox" {...props} {...bindField(props, registration)} />
      <span aria-hidden="true" className="matrix-checkbox-mark">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
          <path
            d="M3 8.5 6.5 12 13 4.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {label && <span>{label}</span>}
    </label>
  );
}
