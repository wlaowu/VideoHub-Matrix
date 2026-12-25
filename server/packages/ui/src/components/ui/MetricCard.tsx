import type { ReactNode } from 'react';
import { Button as ShadcnButton } from '../../console/primitives/button';
import '../../styles/metrics.css';

export function MetricCard({
  label,
  icon,
  value,
  hint,
  tone = 'neutral',
  trend,
  action,
  onClick,
  href,
  appearance = 'card',
  density = 'default',
  className = '',
}: {
  label: string;
  icon?: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'neutral' | 'accent' | 'warning';
  trend?: ReactNode;
  action?: ReactNode;
  onClick?: () => void;
  href?: string;
  appearance?: 'card' | 'inline' | 'plain';
  density?: 'default' | 'compact';
  /** Business layout only; default component appearance is retained. */
  className?: string;
}) {
  const appearanceClass =
    (appearance === 'inline'
      ? ' ui-metric-inline'
      : appearance === 'plain'
        ? ' ui-metric-plain'
        : '') +
    (density === 'compact' ? ' ui-metric-compact' : '') +
    (className ? ' ' + className : '');
  const labelContent = (
    <>
      {icon && (
        <span className="ui-metric-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      {label}
    </>
  );
  const interactive = (
    <>
      <span className="ui-metric-label">{labelContent}</span>
      <span className="ui-metric-value">{value}</span>
      {hint && <span className="ui-metric-hint">{hint}</span>}
    </>
  );
  if (href)
    return (
      <a
        href={href}
        className={`ui-metric-card ui-metric-interactive ui-metric-${tone}${appearanceClass}`}
      >
        {interactive}
      </a>
    );
  if (onClick)
    return (
      <ShadcnButton
        type="button"
        variant="ghost"
        className={`ui-metric-card ui-metric-interactive ui-metric-${tone}${appearanceClass}`}
        onClick={onClick}
      >
        {interactive}
      </ShadcnButton>
    );
  return (
    <div className={`ui-metric-card ui-metric-${tone}${appearanceClass}`}>
      <dt>{labelContent}</dt>
      <dd>
        <span className="ui-metric-value">{value}</span>
        {(hint || trend || action) && (
          <div className="ui-metric-footer">
            {hint && <p>{hint}</p>}
            {trend}
            {action}
          </div>
        )}
      </dd>
    </div>
  );
}
