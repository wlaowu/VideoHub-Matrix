import { createContext, useContext, useId, useRef, useState, type ComponentProps } from 'react';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const Validation = createContext<Record<string, string>>({});
export function useFieldError(id: string, error?: string) {
  const errors = useContext(Validation);
  return error || errors[id];
}

function isControl(value: EventTarget | Element | null): value is Control {
  return (
    value instanceof HTMLInputElement ||
    value instanceof HTMLSelectElement ||
    value instanceof HTMLTextAreaElement
  );
}

function validationMessage(control: Control) {
  if (!control.willValidate) return '';
  const validity = control.validity;
  const label =
    control.labels?.[0]?.textContent?.trim() ||
    control.dataset.validationLabel?.trim() ||
    control.getAttribute('aria-label')?.trim() ||
    '此项';
  if (validity.badInput)
    return control instanceof HTMLInputElement && control.type === 'number'
      ? '请输入有效的数字。'
      : '请输入完整、有效的日期或时间。';
  if (validity.valueMissing) {
    if (control instanceof HTMLSelectElement) return '请选择一项。';
    if (control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type))
      return '请完成此项选择。';
    return `请填写${label}。`;
  }
  if (validity.typeMismatch)
    return control instanceof HTMLInputElement && control.type === 'email'
      ? '请输入有效的邮箱地址，例如 name@example.com。'
      : '请输入有效的网址，例如 https://example.com。';
  if (validity.patternMismatch)
    return control.dataset.validationMessage || '请按要求填写正确的格式。';
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
    if (validity.tooShort) return `至少需要 ${control.minLength} 个字符。`;
    if (validity.tooLong) return `最多填写 ${control.maxLength} 个字符。`;
  }
  if (control instanceof HTMLInputElement) {
    if (validity.rangeUnderflow) return `不能小于 ${control.min}。`;
    if (validity.rangeOverflow) return `不能大于 ${control.max}。`;
    if (validity.stepMismatch) return `请按 ${control.step || '1'} 的间隔填写。`;
  }
  if (validity.customError) return control.validationMessage;
  return validity.valid ? '' : '请检查此项内容。';
}

/** Keeps HTML constraints while presenting every validation error in the product UI. */
export function Form({
  children,
  onSubmit,
  onInputCapture,
  onChangeCapture,
  onInvalidCapture,
  onReset,
  ...props
}: Omit<ComponentProps<'form'>, 'noValidate'>) {
  const id = useId();
  const attempted = useRef(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [fallback, setFallback] = useState<string[]>([]);
  const errorCount = Object.keys(errors).length;
  function update(control: EventTarget | null) {
    if (!attempted.current || !isControl(control)) return;
    const key = control.dataset.validationId || control.id;
    if (!key) return;
    setErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      const message = validationMessage(control);
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });
  }
  return (
    <Validation.Provider value={errors}>
      <form
        {...props}
        noValidate
        onInvalidCapture={(event) => {
          event.preventDefault();
          onInvalidCapture?.(event);
        }}
        onInputCapture={onInputCapture}
        onChangeCapture={(event) => {
          const control = event.target;
          // Let the field's controlled value update before changing validation state.
          queueMicrotask(() => update(control));
          onChangeCapture?.(event);
        }}
        onReset={(event) => {
          attempted.current = false;
          setErrors({});
          setFallback([]);
          onReset?.(event);
        }}
        onSubmit={(event) => {
          const submitter = (event.nativeEvent as SubmitEvent).submitter;
          if (
            !(submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) ||
            !submitter.formNoValidate
          ) {
            attempted.current = true;
            const next: Record<string, string> = {};
            const unbound: string[] = [];
            let first: HTMLElement | null = null;
            Array.from(event.currentTarget.elements).forEach((element, index) => {
              if (!isControl(element)) return;
              const message = validationMessage(element);
              if (!message) return;
              const key = element.dataset.validationId || element.id || `${id}-${index}`;
              next[key] = message;
              first ??=
                (element.dataset.validationFocus
                  ? document.getElementById(element.dataset.validationFocus)
                  : element) || element;
              if (!element.closest('.ui-field')) unbound.push(message);
            });
            setErrors(next);
            setFallback(unbound);
            const count = Object.keys(next).length;
            if (count) {
              event.preventDefault();
              requestAnimationFrame(() => (first as HTMLElement | null)?.focus());
              return;
            }
          }
          onSubmit?.(event);
        }}
      >
        <span className="ui-form-announcement" role="status" aria-live="polite">
          {errorCount ? `请检查表单中的 ${errorCount} 项内容。` : ''}
        </span>
        {fallback.length > 0 && (
          <div className="ui-notice ui-notice-error" role="alert">
            {fallback.join(' ')}
          </div>
        )}
        {children}
      </form>
    </Validation.Provider>
  );
}
