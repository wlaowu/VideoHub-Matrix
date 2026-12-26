import type { ReactNode } from 'react';
import { controlFocus } from './focus';
import styles from './table.module.css';

type TableProps = {
  label: string;
  minWidth?: number;
  children: ReactNode;
};

/** The caller supplies native column groups, headers and rows. Only this region scrolls. */
export function Table({ label, minWidth, children }: TableProps) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={`${styles.region} ${controlFocus}`}
    >
      <table aria-label={label} className={styles.table} style={{ minWidth }}>
        {children}
      </table>
    </div>
  );
}
