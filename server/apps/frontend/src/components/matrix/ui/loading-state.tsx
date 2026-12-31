'use client';

import { LoaderCircle } from 'lucide-react';

export function MatrixLoadingState({ label = '正在加载…' }: { label?: string }) {
  return (
    <div className="vh-box matrix-loading-state" role="status" aria-live="polite" aria-busy="true">
      <LoaderCircle size={22} aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
