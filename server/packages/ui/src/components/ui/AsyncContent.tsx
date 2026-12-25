import type { ReactNode } from 'react';
import { Button } from '../../console/controls';
import { Notice } from './controls';
import { LoadingState } from './LoadingState';

/** Read-only query feedback; callers retain ownership of data scope, empty states and drafts. */
export function AsyncContent({
  loading,
  error = '',
  hasData,
  onRetry,
  children,
  label = '加载中…',
  layout = 'flow',
}: {
  loading: boolean;
  error?: string;
  hasData: boolean;
  onRetry?: () => void;
  children?: ReactNode;
  label?: string;
  layout?: 'flow' | 'stack';
}) {
  return (
    <div className="ui-async-content" aria-busy={loading}>
      {hasData && loading && (
        <div className="ui-query-status-slot">
          <LoadingState layout="inline" label="刷新中…" announce={false} />
        </div>
      )}
      {error && (
        <Notice tone="error">
          {hasData ? `刷新失败，当前保留上次成功内容。${error}` : error}
          {onRetry && (
            <Button onClick={onRetry} busy={loading}>
              重试
            </Button>
          )}
        </Notice>
      )}
      {!hasData && loading ? (
        <LoadingState label={label} />
      ) : !hasData && error ? null : layout === 'stack' ? (
        <div className="ui-async-stack">{children}</div>
      ) : (
        children
      )}
    </div>
  );
}
