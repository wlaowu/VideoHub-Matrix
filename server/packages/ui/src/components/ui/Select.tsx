import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { IconSelect, type IconSelectOption } from './IconSelect';
import { useFieldError } from './Form';

function labelText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? labelText(child.props.children)
        : String(child),
    )
    .join('');
}

function choices(
  children: ReactNode,
  icon: ReactNode,
  inheritedDisabled = false,
): IconSelectOption<string>[] {
  return Children.toArray(children).flatMap((child) => {
    if (
      !isValidElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>(child)
    )
      return [];
    if (child.type === Fragment || child.type === 'optgroup')
      return choices(
        child.props.children,
        icon,
        inheritedDisabled || Boolean(child.props.disabled),
      );
    if (child.type !== 'option') return [];
    return [
      {
        value: String(child.props.value ?? labelText(child.props.children)),
        label: labelText(child.props.children),
        disabled: inheritedDisabled || child.props.disabled,
        icon,
      },
    ];
  });
}

export function Select({
  label,
  hint,
  icon,
  children,
  layout,
  onValueChange,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  hint?: string;
  icon?: ReactNode;
  layout?: 'stacked' | 'inline' | 'hidden';
  onValueChange?: (value: string) => void;
}) {
  const generated = useId(),
    id = props.id ?? generated;
  const proxy = useRef<HTMLInputElement>(null);
  const options = choices(children, icon);
  const initialDefault = String(
    props.defaultValue ?? options.find((option) => !option.disabled)?.value ?? '',
  );
  const [uncontrolled, setUncontrolled] = useState(initialDefault);
  const value = String(props.value ?? uncontrolled);
  const error = useFieldError(id);

  useEffect(() => {
    const form = proxy.current?.form;
    if (!form || props.value !== undefined) return;
    const reset = () => queueMicrotask(() => setUncontrolled(initialDefault));
    form.addEventListener('reset', reset);
    return () => form.removeEventListener('reset', reset);
  }, [props.value, initialDefault]);

  return (
    <IconSelect
      id={id}
      label={label}
      hint={hint}
      layout={layout}
      error={error}
      ariaLabel={props['aria-label']}
      value={value}
      disabled={props.disabled}
      options={options}
      onChange={(next) => {
        if (props.value === undefined) setUncontrolled(next);
        onValueChange?.(next);
        if (props.onChange) {
          const synthetic = {
            target: { value: next, name: props.name ?? label },
            currentTarget: { value: next, name: props.name ?? label },
          } as unknown as ChangeEvent<HTMLSelectElement>;
          props.onChange(synthetic);
        }
        if (proxy.current) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
            proxy.current,
            next,
          );
          proxy.current.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }}
      formControl={
        <input
          ref={proxy}
          id={`${id}-form-control`}
          name={props.name ?? label}
          autoComplete="off"
          tabIndex={-1}
          aria-hidden="true"
          className="ui-visually-hidden"
          required={props.required}
          disabled={props.disabled}
          data-validation-id={id}
          data-validation-focus={id}
          data-validation-label={label}
          value={value}
          onChange={() => {}}
        />
      }
    />
  );
}
