import { useEffect, useRef } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { nativeAvailable } from '../api/settings';

export function useCloseGuard(blocked: boolean, notify: () => void) {
  const current = useRef({ blocked, notify });
  current.current = { blocked, notify };
  useEffect(() => {
    if (!nativeAvailable) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested((event) => {
        if (current.current.blocked) {
          event.preventDefault();
          current.current.notify();
        }
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((error: unknown) => {
        console.error('Close listener registration failed', error);
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
