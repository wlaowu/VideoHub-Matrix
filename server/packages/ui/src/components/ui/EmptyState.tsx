import type { ReactNode } from 'react';
import { Spinner } from './Spinner';
import '../../styles/empty-state.css';

/** Quiet guidance for missing content; the caller owns recovery actions and business state. */
export function EmptyState({
  icon,
  title,
  description,
  actions,
  layout = 'centered',
  pending = false,
  className = '',
}: {
  icon: ReactNode;
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  layout?: 'centered' | 'inline';
  pending?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`ui-empty-state ui-empty-${layout} ${className}`}
      role={pending ? 'status' : undefined}
      aria-busy={pending || undefined}
    >
      <span className="ui-empty-symbol" aria-hidden="true">
        {pending ? <Spinner size={22} /> : icon}
      </span>
      <div className="ui-empty-copy">
        <h3>{title}</h3>
        <p>{description}</p>
        {actions && <div className="ui-empty-actions">{actions}</div>}
      </div>
    </div>
  );
}
