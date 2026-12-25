import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { Button as ShadcnButton } from './primitives/button';

/** Optional reference only. Errors, prices and action consequences stay outside. */
export function HelpDisclosure({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="console-help">
      <summary>
        <Info size={15} aria-hidden="true" />
        <span>{title}</span>
        <ChevronDown size={15} className="console-disclosure-chevron" aria-hidden="true" />
      </summary>
      <div className="console-help-body">{children}</div>
    </details>
  );
}

export function InfoList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="console-info-list">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

export function KeyFacts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="console-key-facts">
      {items.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Shorten identifiers in lists; full values remain selectable without leaving the row. */
export function RecordId({ value, label = '记录编号' }: { value?: string | null; label?: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  if (!value) return <span className="console-record-id">—</span>;
  if (value.length <= 24) return <span className="console-record-id">{value}</span>;
  const preview = `${value.slice(0, 8)}…${value.slice(-6)}`;
  return (
    <span className="console-record-id">
      <ShadcnButton
        type="button"
        variant="ghost"
        size="xs"
        className="console-id-toggle"
        aria-label={`${label} ${preview}`}
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded((current) => !current)}
      >
        {preview}
        <ChevronDown size={12} aria-hidden="true" />
      </ShadcnButton>
      <code id={id} hidden={!expanded} className="console-id-full">
        {value}
      </code>
    </span>
  );
}
