'use client';

import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@gitroom/frontend/components/matrix/ui';

export default function Error({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="vh-error-route" role="alert" aria-labelledby="matrix-route-error-title">
      <AlertTriangle size={28} aria-hidden="true" />
      <h1 id="matrix-route-error-title">页面暂时无法打开</h1>
      <p>请重新加载页面。如果刚提交过操作，请先核对结果，避免重复提交。</p>
      <div className="vh-row">
        <Button onClick={reset}>
          <RefreshCw size={15} aria-hidden="true" />
          重新加载
        </Button>
        <a className="matrix-state-link" href="/launches">
          返回发布日历
        </a>
      </div>
    </main>
  );
}
