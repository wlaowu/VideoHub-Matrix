import { useState } from 'react';
import type { ResourceReader } from '../api/resource-library';
import { useResourceQuery } from '../hooks/useResourceLibrary';
import { Button, StatusLabel } from './ui';
import { resourceCount } from './ResourcePresentation';

const metrics = [
  ['today', '今日新增'],
  ['week', '近 7 天新增'],
  ['total', '当前可用视频'],
  ['liveAction', '真人短剧'],
  ['animation', '漫剧 / 动画'],
  ['aiAnimation', 'AI漫剧'],
] as const;

export function ResourceSummary({
  reader,
  supported,
  active,
  revision,
  denied,
}: {
  reader: ResourceReader;
  supported: boolean;
  active: boolean;
  revision: number;
  denied: (message: string) => void;
}) {
  const [retry, setRetry] = useState(0);
  const result = useResourceQuery(
    reader,
    supported ? { kind: 'summary' } : null,
    revision + retry,
    denied,
    { active },
  );
  const summary = result.data?.kind === 'summary' ? result.data.data : null;
  const reading = result.busy && (active || !result.expired);
  if (!supported) return null;
  return (
    <section className="resource-summary" aria-label="资源概览">
      {reading && (
        <span className="resource-summary-status" role="status">
          <StatusLabel pending>{summary ? '更新中' : '正在读取统计…'}</StatusLabel>
        </span>
      )}
      <dl className="resource-summary-metrics" aria-busy={reading}>
        {metrics.map(([key, label]) => (
          <div
            key={key}
            className={key === 'today' || key === 'week' ? 'resource-summary-new' : ''}
          >
            <dt>{label}</dt>
            <dd aria-label={!summary && reading ? '正在读取' : undefined} translate="no">
              {summary ? (
                resourceCount(summary.counts[key])
              ) : reading ? (
                <span className="resource-summary-skeleton" aria-hidden="true" />
              ) : (
                <span aria-label="暂未读取">—</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {result.error ? (
        <p className="resource-summary-footnote" role="alert">
          {result.error.message}
          {summary ? ' 当前显示上次统计结果。' : ''}
          <Button
            variant="ghost"
            disabled={result.busy}
            onClick={() => setRetry((value) => value + 1)}
          >
            重试统计
          </Button>
        </p>
      ) : summary && summary.counts.unknownListing !== '0' ? (
        <p className="resource-summary-footnote">
          {resourceCount(summary.counts.unknownListing)} 项上架时间未记录，未计入新增。
        </p>
      ) : null}
    </section>
  );
}
