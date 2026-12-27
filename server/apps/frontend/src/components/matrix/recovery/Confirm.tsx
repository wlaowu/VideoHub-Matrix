import { useRef, useState } from 'react';
import { Button } from '@gitroom/frontend/components/matrix/ui';
import styles from './recovery.module.css';

type Props = {
  label: string;
  context?: string;
  detail: string;
  disabled: boolean;
  confirm: () => void;
  secondary?: boolean;
};
export function Confirm({ label, context, detail, disabled, confirm, secondary }: Props) {
  const [pending, setPending] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  function cancel() {
    setPending(false);
    root.current?.querySelector('button')?.focus();
  }
  return (
    <div
      ref={root}
      onKeyDown={(e) => {
        if (pending && e.key === 'Escape') cancel();
      }}
    >
      <Button
        aria-label={context ? label + ' · ' + context : undefined}
        secondary={secondary}
        disabled={disabled}
        aria-expanded={pending}
        onClick={() => setPending(!pending)}
      >
        {label}
      </Button>
      {pending && (
        <div role="group" aria-label={'确认' + label} className={styles.confirmation}>
          <p role="alert">{detail}</p>
          <div className={styles.filters}>
            <Button secondary onClick={cancel}>
              取消
            </Button>
            <Button
              aria-label={context ? '确认' + label + ' · ' + context : undefined}
              disabled={disabled}
              onClick={() => {
                setPending(false);
                confirm();
              }}
            >
              确认{label}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
