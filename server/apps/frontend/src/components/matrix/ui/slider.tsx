'use client';

import './forms.css';

type SliderProps = {
  value: 'on' | 'off';
  fill?: boolean;
  label?: string;
  disabled?: boolean;
  onChange: (value: 'on' | 'off') => void;
};

export function Slider({ value, onChange, fill = false, label, disabled }: SliderProps) {
  const change = () => onChange(value === 'on' ? 'off' : 'on');

  return (
    <button
      type="button"
      role="switch"
      aria-checked={value === 'on'}
      aria-label={label}
      disabled={disabled}
      data-state={value}
      data-fill={fill ? 'true' : 'false'}
      className="matrix-switch"
      onClick={change}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (!event.repeat && !disabled) change();
        }
      }}
    >
      <span className="matrix-switch__track" aria-hidden="true">
        <span className="matrix-switch__thumb" />
      </span>
    </button>
  );
}
