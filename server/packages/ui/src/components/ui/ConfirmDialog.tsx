import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Modal } from '../ui';
import { Button } from './controls';

type ConfirmOptions = {
  title?: string;
  description?: string;
  cancelLabel?: string;
  confirmLabel?: string | false;
};
type Confirm = (message: string, options?: ConfirmOptions) => Promise<boolean>;
const Confirmation = createContext<Confirm>(() => Promise.resolve(false));
export const useConfirm = () => useContext(Confirmation);
export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<{ message: string; options: ConfirmOptions } | null>(null);
  const pending = useRef<((result: boolean) => void) | null>(null);
  function finish(result: boolean) {
    const resolve = pending.current;
    pending.current = null;
    setRequest(null);
    resolve?.(result);
  }
  useEffect(
    () => () => {
      pending.current?.(false);
      pending.current = null;
    },
    [],
  );
  const confirm: Confirm = (text, options = {}) => {
    if (pending.current) return Promise.resolve(false);
    return new Promise((resolve) => {
      pending.current = resolve;
      setRequest({ message: text, options });
    });
  };
  return (
    <Confirmation.Provider value={confirm}>
      {children}
      {request !== null && (
        <Modal
          title={request.options.title ?? '请确认操作'}
          description={request.options.description ?? '请核对以下说明后继续。'}
          icon={<ShieldAlert size={20} />}
          initialFocus="[data-confirm-cancel]"
          onClose={() => finish(false)}
        >
          <div className="modal-body">
            <p className="ui-confirm-message">{request.message}</p>
          </div>
          <div className="modal-footer">
            <Button data-confirm-cancel onClick={() => finish(false)}>
              {request.options.cancelLabel ?? '取消'}
            </Button>
            {request.options.confirmLabel !== false && (
              <Button variant="primary" onClick={() => finish(true)}>
                {request.options.confirmLabel ?? '确认继续'}
              </Button>
            )}
          </div>
        </Modal>
      )}
    </Confirmation.Provider>
  );
}
