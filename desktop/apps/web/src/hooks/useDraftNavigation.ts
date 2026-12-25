import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

type Draft = { save: () => Promise<boolean>; discard: () => void };
type Navigation = {
  register: (owner: symbol, draft: Draft | null) => void;
  request: (action: () => void) => void;
};
export const DraftNavigationContext = createContext<Navigation | null>(null);

export function useDraftRegistration(
  dirty: boolean,
  save: Draft['save'],
  discard: Draft['discard'],
) {
  const context = useContext(DraftNavigationContext);
  const owner = useRef(Symbol('draft'));
  const latest = useRef({ save, discard });
  latest.current = { save, discard };
  useEffect(() => {
    context?.register(
      owner.current,
      dirty
        ? {
            save: () => latest.current.save(),
            discard: () => latest.current.discard(),
          }
        : null,
    );
    return () => context?.register(owner.current, null);
  }, [context, dirty]);
}

export function useDraftNavigation() {
  const current = useRef<{ owner: symbol; draft: Draft } | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const generation = useRef(0);
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const register = useCallback((owner: symbol, draft: Draft | null) => {
    if (draft) current.current = { owner, draft };
    else if (current.current?.owner === owner) current.current = null;
    setDirty(current.current !== null);
  }, []);
  const request = useCallback((action: () => void) => {
    if (!current.current) {
      action();
      return;
    }
    pending.current = action;
    setFailed(false);
    setOpen(true);
  }, []);
  const [value] = useState(() => ({ register, request }));
  const reset = useCallback(() => {
    generation.current++;
    pending.current = null;
    current.current = null;
    setOpen(false);
    setDirty(false);
    setSaving(false);
  }, []);
  const complete = () => {
    const action = pending.current;
    reset();
    action?.();
  };
  const saveAndContinue = async () => {
    const owner = current.current;
    const request = generation.current;
    if (!owner) {
      complete();
      return;
    }
    setSaving(true);
    try {
      const ok = await owner.draft.save();
      if (request !== generation.current) return;
      setSaving(false);
      if (ok && pending.current) complete();
      else setFailed(true);
    } catch {
      if (request === generation.current) {
        setSaving(false);
        setFailed(true);
      }
    }
  };
  return {
    dirty,
    request,
    reset,
    navigation: value,
    open,
    saving,
    failed,
    saveAndContinue,
    cancel: () => {
      pending.current = null;
      setOpen(false);
    },
    discardAndContinue: () => {
      current.current?.draft.discard();
      complete();
    },
  };
}

export function useDraftRequest() {
  return useContext(DraftNavigationContext)?.request ?? ((action: () => void) => action());
}
