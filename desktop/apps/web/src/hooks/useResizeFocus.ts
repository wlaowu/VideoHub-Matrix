import { useEffect } from 'react';

// Responsive wrapping can move the active form below a smaller viewport.
// Keep its last focused control visible, including a save button disabled after success.
export function useResizeFocus() {
  useEffect(() => {
    let anchor: HTMLElement | null = null;
    let frame = 0;
    const focus = (event: FocusEvent) => {
      anchor =
        event.target instanceof HTMLElement && event.target.closest('main') ? event.target : null;
    };
    const clear = () => {
      anchor = null;
    };
    const resize = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (anchor?.isConnected) anchor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    };
    document.addEventListener('focusin', focus);
    document.addEventListener('wheel', clear, { passive: true });
    document.addEventListener('touchmove', clear, { passive: true });
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('focusin', focus);
      document.removeEventListener('wheel', clear);
      document.removeEventListener('touchmove', clear);
      window.removeEventListener('resize', resize);
      window.cancelAnimationFrame(frame);
    };
  }, []);
}
