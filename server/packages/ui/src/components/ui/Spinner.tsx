import type { CSSProperties } from 'react';
import '../../styles/loading.css';

/** Decorative motion; its owner supplies the accessible operation label and busy state. */
export function Spinner({ size = 20, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      className={`ui-spinner ${className}`}
      style={{ '--spinner-size': `${size}px` } as CSSProperties}
      aria-hidden="true"
    />
  );
}
