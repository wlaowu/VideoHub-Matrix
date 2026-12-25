import type { ReactNode } from 'react';
import '../../styles/table-drawer.css';
export function TableFrame({
  label,
  busy = false,
  children,
}: {
  label: string;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="ui-table-scroll" tabIndex={0} role="region" aria-label={label} aria-busy={busy}>
      {children}
    </div>
  );
}
