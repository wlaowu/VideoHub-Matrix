import { useId, type ReactNode } from 'react';
import '../../styles/form-layout.css';

/** Shared explanatory label column plus related controls. */
export function FormSection({
  title,
  description,
  children,
  layout = 'columns',
  density = 'default',
}: {
  title: string;
  description?: string;
  children: ReactNode;
  layout?: 'columns' | 'stacked';
  density?: 'default' | 'compact';
}) {
  const id = useId();
  return (
    <section
      className={`ui-form-section ${layout === 'stacked' ? 'ui-form-section-stacked' : ''} ${density === 'compact' ? 'ui-form-section-compact' : ''}`}
      aria-labelledby={id}
    >
      <header>
        <h3 id={id}>{title}</h3>
        {description && <p>{description}</p>}
      </header>
      <div>{children}</div>
    </section>
  );
}
