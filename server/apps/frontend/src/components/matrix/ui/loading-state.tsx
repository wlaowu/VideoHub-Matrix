'use client';

import { LoaderCircle } from 'lucide-react';

export function MatrixLoadingState({
  label = '正在加载…',
  heading,
}: {
  label?: string;
  heading?: string;
}) {
  return (
    <>
      {heading && (
        <div className="vh-heading">
          <h1>{heading}</h1>
        </div>
      )}
      <div
        className="vh-box matrix-loading-state"
        role="status"
        aria-live="polite"
        aria-busy="true"
      >
        <LoaderCircle size={22} aria-hidden="true" />
        <span>{label}</span>
        {heading && (
          <div className="matrix-loading-lines" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        )}
      </div>
    </>
  );
}
