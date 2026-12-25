import { useLayoutEffect, useRef } from 'react';
import { confirmAdminLeave, registerAdminDraft } from './admin-navigation';

/** Only edit state and a display label leave the editor; never field values or credentials. */
export function useAdminDraft(dirty: boolean, label: string, pending = false) {
  const id = useRef(Symbol(label)).current;
  useLayoutEffect(
    () => registerAdminDraft(id, { dirty, pending, label }),
    [id, dirty, pending, label],
  );
  return () => confirmAdminLeave(id);
}
