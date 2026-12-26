import {
  Children,
  isValidElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { Field, useFieldIds, type FieldInfo } from './Field';
import { OverlayVisibilityContext } from './OverlayVisibility';
import {
  Select as ShadcnSelect,
  SelectContent,
  SelectHiddenSelect,
  SelectItem,
  SelectTrigger,
} from './primitives/select';
import { cn } from './primitives/utils';

type Option = { value: string; label: string; disabled: boolean };

const EMPTY_OPTION_VALUE = '__vb_empty_select_value__';
const toRadixValue = (raw: string) => (raw === '' ? EMPTY_OPTION_VALUE : raw);
const fromRadixValue = (encoded: string) => (encoded === EMPTY_OPTION_VALUE ? '' : encoded);

function plainText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child);
      return isValidElement<{ children?: ReactNode }>(child) ? plainText(child.props.children) : '';
    })
    .join('');
}

// Existing option declarations remain data only; all visible interaction uses the listbox.
function readOptions(children: ReactNode): Option[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    if (child.type === 'option' && isValidElement<ComponentProps<'option'>>(child)) {
      const label = plainText(child.props.children).replace(/\s+/g, ' ').trim();
      return [
        { value: String(child.props.value ?? label), label, disabled: !!child.props.disabled },
      ];
    }
    return readOptions(child.props.children);
  });
}

export type SelectControlProps = Pick<
  ComponentProps<'select'>,
  | 'id'
  | 'name'
  | 'disabled'
  | 'required'
  | 'autoFocus'
  | 'className'
  | 'aria-label'
  | 'aria-labelledby'
  | 'aria-describedby'
  | 'aria-invalid'
  | 'children'
  | 'autoComplete'
  | 'translate'
> & {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  renderLabel?: (label: string) => ReactNode;
  density?: 'default' | 'compact';
  popupClassName?: string;
};

export function SelectControl({
  children,
  value,
  defaultValue,
  onValueChange,
  renderLabel,
  density,
  popupClassName,
  disabled,
  required,
  className = '',
  id,
  name,
  autoFocus,
  ...props
}: SelectControlProps) {
  const visible = useContext(OverlayVisibilityContext);
  const inactive = Boolean(disabled) || !visible;
  const parsed = readOptions(children);
  const optionsKey = JSON.stringify(parsed);
  // Background snapshots can recreate JSX without changing a single choice.
  const options = useMemo(() => parsed, [optionsKey]);
  const fallbackDefault =
    defaultValue ?? options.find((opt) => !opt.disabled)?.value ?? options[0]?.value ?? '';
  const [uncontrolled, setUncontrolled] = useState<string>(fallbackDefault);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const tabClosingRef = useRef(false);

  useEffect(() => {
    if (inactive) setOpen(false);
  }, [inactive]);

  const currentValue = value !== undefined ? value : uncontrolled;
  const selectedOption = options.find((option) => option.value === currentValue);
  const isInvalid = props['aria-invalid'] === true || props['aria-invalid'] === 'true';

  return (
    <div
      className="ui-select-control"
      data-density={density}
      data-open={(open && !inactive) || undefined}
      data-invalid={isInvalid || undefined}
    >
      {name && (
        <SelectHiddenSelect
          name={name}
          value={selectedOption ? currentValue : ''}
          disabled={disabled}
        />
      )}
      <ShadcnSelect
        open={open && !inactive}
        onOpenChange={(next) => {
          if (!inactive) setOpen(next);
          else setOpen(false);
        }}
        value={selectedOption ? toRadixValue(currentValue) : undefined}
        disabled={disabled}
        required={required}
        onValueChange={(encoded) => {
          const next = fromRadixValue(encoded);
          if (value === undefined) setUncontrolled(next);
          onValueChange?.(next);
        }}
      >
        <SelectTrigger
          ref={triggerRef}
          id={id}
          autoFocus={autoFocus}
          className={cn('ui-input ui-select-trigger', className)}
          aria-label={props['aria-label']}
          aria-labelledby={props['aria-labelledby']}
          aria-describedby={props['aria-describedby']}
          aria-invalid={props['aria-invalid']}
          translate={props.translate}
          data-ui-select
        >
          <span className="ui-select-value">
            <span data-selected-value={selectedOption ? currentValue : ''}>
              {selectedOption
                ? (renderLabel?.(selectedOption.label) ?? selectedOption.label)
                : '请选择'}
            </span>
          </span>
        </SelectTrigger>
        <SelectContent
          data-density={density}
          className={popupClassName}
          translate={props.translate}
          onCloseAutoFocus={(event) => {
            if (tabClosingRef.current) {
              tabClosingRef.current = false;
              event.preventDefault();
            }
          }}
          onKeyDownCapture={(event) => {
            if (event.key === 'Tab') {
              tabClosingRef.current = true;
              event.stopPropagation();
              flushSync(() => setOpen(false));
              triggerRef.current?.focus({ preventScroll: true });
            }
          }}
        >
          {options.map((option) => (
            <SelectItem
              key={toRadixValue(option.value)}
              value={toRadixValue(option.value)}
              disabled={option.disabled}
              data-value={option.value}
            >
              {renderLabel?.(option.label) ?? option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </ShadcnSelect>
    </div>
  );
}

export function Select({ label, hint, error, ...props }: SelectControlProps & FieldInfo) {
  const { id, describedBy } = useFieldIds({ label, hint, error, ...props });
  return (
    <Field id={id} label={label} hint={hint} error={error} required={props.required}>
      <SelectControl
        {...props}
        id={id}
        name={props.name ?? id}
        autoComplete={props.autoComplete ?? 'off'}
        aria-label={props['aria-label'] ?? label}
        aria-describedby={describedBy}
        aria-invalid={error ? true : props['aria-invalid']}
      />
    </Field>
  );
}
