import type { ReactNode, Ref } from 'react';
import '../../styles/page-header.css';

export function PageHeader({
  title,
  description,
  actions,
  headingRef,
  className = '',
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  className?: string;
}) {
  return (
    <header className={`ui-page-header ${className}`}>
      <div className="ui-page-header-copy">
        <h1 ref={headingRef} tabIndex={-1}>
          {title}
        </h1>
        <p>{description}</p>
      </div>
      {actions && <div className="ui-page-header-actions">{actions}</div>}
    </header>
  );
}
