import { useContext, type ReactNode } from 'react';
import { CatalogProbeBadge } from './CatalogProbeStatus';
import { ResourceUsageBadge, ResourceUsageContext } from './ResourceUsage';
import { Eye } from 'lucide-react';
import type { CatalogVideo } from '../../../../contracts/resource-library';
import { Button } from './ui';
import {
  ResourceThumbnail,
  ResourceTimestamp,
  resourceCount,
  resourceDuration,
  resourceGenres,
  resourceTitle,
} from './ResourcePresentation';

export function ResourceVideoCard({
  item,
  view,
  coverBadge,
  metric,
  imageRevision = 0,
}: {
  item: CatalogVideo;
  view: () => void;
  coverBadge?: ReactNode;
  metric?: ReactNode;
  imageRevision?: number;
}) {
  const title = resourceTitle(item);
  const { direct, snapshot, state, usage, openJob, openChannels } =
    useContext(ResourceUsageContext);
  const youtube = snapshot?.account.workspace_provider === 'youtube';
  const existing = usage.find((value) => value.resource_id === item.id);
  const attempt = direct?.attempts[item.id];
  const starting = direct?.startingId === item.id;
  const associatedId = direct?.activeJobId(existing?.job_id) || attempt?.jobId;
  const reserved = existing && !existing.job_id;
  return (
    <article className="resource-card">
      <div className="resource-cover">
        <ResourceThumbnail url={item.thumbnail} title={title} retryVersion={imageRevision} />
        <div className="resource-cover-badge">
          {coverBadge}
          <ResourceUsageBadge id={item.id} />
        </div>
        <CatalogProbeBadge id={item.id} />
        <span className="resource-duration" translate="no">
          {resourceDuration(item.durationSeconds)}
        </span>
      </div>
      <div className="resource-card-content">
        <h3>{title}</h3>
        <div className="resource-playback-row">
          <span className="resource-genre">{resourceGenres[item.genre]}</span>
          <span aria-hidden="true">·</span>
          <span className="resource-views" translate="no">
            <Eye size={13} aria-hidden="true" />
            <span>{resourceCount(item.viewCount)} 次播放</span>
          </span>
        </div>
        {metric}
        <dl className="resource-card-dates">
          <div>
            <dt aria-label="平台上架时间">上架</dt>
            <dd>
              <ResourceTimestamp value={item.catalogPublishedAt} compact />
            </dd>
          </div>
          <div>
            <dt aria-label="原始发布时间">原发</dt>
            <dd>
              <ResourceTimestamp value={item.publishedAt} compact />
            </dd>
          </div>
        </dl>
      </div>
      <div className="resource-card-footer">
        {youtube &&
          (existing?.state === 'deleted' ? (
            <span className="hint">已删除防重</span>
          ) : associatedId && !starting ? (
            <Button
              className="resource-card-primary"
              aria-label={`查看任务：${title}`}
              disabled={!openJob || state?.busy}
              onClick={() => openJob?.(associatedId)}
            >
              查看任务
            </Button>
          ) : reserved && !starting ? (
            <span className="hint">已分配</span>
          ) : (
            <Button
              className="resource-card-primary"
              aria-label={`一键发布：${title}`}
              busy={starting}
              busyLabel="正在入队…"
              disabled={state?.busy}
              onClick={() => void direct?.start(item.id)}
            >
              一键发布
            </Button>
          ))}
        <Button
          className="resource-card-detail"
          variant="ghost"
          onClick={view}
          aria-label={`查看详情：${title}`}
        >
          详情
        </Button>
      </div>
      {youtube && attempt?.error && existing?.state !== 'deleted' && (
        <div className="resource-card-feedback error" role="alert">
          <span>{attempt.error}</span>
          {direct?.setup && openChannels && (
            <Button variant="ghost" onClick={openChannels}>
              {direct.setup === 'binding' ? '去绑定' : '去设置'}
            </Button>
          )}
        </div>
      )}
    </article>
  );
}
