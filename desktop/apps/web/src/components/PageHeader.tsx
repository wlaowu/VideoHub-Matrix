import type { ReactNode, Ref } from 'react';

export function PageHeader({
  title,
  headingLabel,
  description,
  actions,
  label,
  headingRef,
  compact = false,
  variant = 'page',
}: {
  title: string;
  headingLabel?: string;
  description: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  label?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  compact?: boolean;
  variant?: 'page' | 'toolbar';
}) {
  return (
    <header
      className={`page-header${compact ? ' is-compact' : ''}${variant === 'toolbar' ? ' is-toolbar' : ''}`}
      aria-label={label}
    >
      <div className="page-header-copy">
        <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined} aria-label={headingLabel}>
          {title}
        </h1>
        {variant !== 'toolbar' && description && <p className="secondary">{description}</p>}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </header>
  );
}
