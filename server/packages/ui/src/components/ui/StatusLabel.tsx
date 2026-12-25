import { CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { Spinner } from './Spinner';
import type { ReactNode } from 'react';
import '../../styles/status.css';
import { Tooltip } from './Tooltip';

export function StatusStack({ children }: { children: ReactNode }) {
  return <span className="ui-status-stack">{children}</span>;
}

export function StatusLabel({
  children,
  tone = 'neutral',
  pending = false,
  size = 'default',
  title,
  appearance = 'badge',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'error';
  pending?: boolean;
  size?: 'default' | 'compact';
  title?: string;
  appearance?: 'badge' | 'inline';
}) {
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning' || tone === 'error'
        ? TriangleAlert
        : Info;
  const iconSize = size === 'compact' ? 13 : 15;
  return (
    <Tooltip content={title}>
      <span
        data-slot="badge"
        className={`ui-status-label is-${pending ? 'pending' : tone} ${size === 'compact' ? 'ui-status-compact' : ''} ${appearance === 'inline' ? 'ui-status-inline' : ''}`}
        aria-busy={pending || undefined}
      >
        {pending ? <Spinner size={iconSize} /> : <Icon size={iconSize} aria-hidden="true" />}
        <span>{children}</span>
      </span>
    </Tooltip>
  );
}
