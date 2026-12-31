'use client';

import { RefreshCw, TriangleAlert } from 'lucide-react';
import { Button } from './button';

// Only a read callback belongs here. Never retry a write from a status panel.
export function ReadFailure({
  heading,
  description,
  label = '重新加载',
  busy,
  onRetry,
}: {
  heading?: string;
  description: string;
  label?: string;
  busy: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="vh-box matrix-read-failure">
      {heading && <h1>{heading}</h1>}
      <p role="alert">
        <TriangleAlert aria-hidden size={20} />
        {description}
      </p>
      <Button secondary loading={busy} onClick={onRetry}>
        <RefreshCw size={15} aria-hidden />
        {label}
      </Button>
    </div>
  );
}
