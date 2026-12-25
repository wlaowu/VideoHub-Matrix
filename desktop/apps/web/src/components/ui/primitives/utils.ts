import { createContext, useCallback, useContext, useLayoutEffect, type Ref } from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const PortalContainerContext = createContext<HTMLElement | null>(null);

export function usePortalContainer() {
  return useContext(PortalContainerContext);
}

export function mergeRefs<T>(...refs: Array<Ref<T> | undefined>) {
  return useCallback(
    (node: T | null) => {
      for (const ref of refs) {
        if (!ref) continue;
        if (typeof ref === 'function') ref(node);
        else ref.current = node;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    refs,
  );
}

export function usePopperZoomFix(ref: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = ref.current;
    const wrapper = node?.closest<HTMLElement>('[data-radix-popper-content-wrapper]');
    if (!node || !wrapper) return;
    const rootEl = node.ownerDocument.documentElement as HTMLElement & {
      currentCSSZoom?: number;
    };
    const rootZoom = rootEl.currentCSSZoom ?? (parseFloat(rootEl.style.zoom) || 1);
    if (rootZoom && rootZoom !== 1) {
      wrapper.style.zoom = String(1 / rootZoom);
      node.style.zoom = String(rootZoom);
    } else {
      wrapper.style.removeProperty('zoom');
      node.style.removeProperty('zoom');
    }
  });
}
