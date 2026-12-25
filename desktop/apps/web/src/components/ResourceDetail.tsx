import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Library } from 'lucide-react';
import { ResourceTaskActions } from './ResourceTaskActions';
import type { CatalogVideo } from '../../../../contracts/resource-library';
import type { ResourceReader } from '../api/resource-library';
import { useResourceQuery } from '../hooks/useResourceLibrary';
import { cleanResourceDescription } from '../domain/resource-description';
import { ConfirmationDialog } from './ConfirmationDialog';
import { Button } from './ui';
import { observedDuration, type DiscoveryMetric } from './ResourceDiscovery';
import {
  ResourceThumbnail,
  ResourceTimestamp,
  resourceTitle,
  resourceCount,
  resourceDuration,
  resourceGenres,
} from './ResourcePresentation';

export function ResourceDetail({
  item,
  reader,
  active,
  close,
  denied,
  unavailable,
  contentVersion,
  metric,
}: {
  item: CatalogVideo;
  reader: ResourceReader;
  active: boolean;
  close: () => void;
  denied: (message: string) => void;
  unavailable: (id: string) => void;
  contentVersion?: string;
  metric?: DiscoveryMetric;
}) {
  const [revision, setRevision] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);
  const previousContent = useRef(contentVersion);
  useEffect(() => {
    if (previousContent.current !== contentVersion) {
      previousContent.current = contentVersion;
      setRevision((value) => value + 1);
    }
  }, [contentVersion]);
  const video = useResourceQuery(reader, { kind: 'video', id: item.id }, revision, denied);
  const catalog = useResourceQuery(
    reader,
    { kind: 'videos', filters: { page: 1, q: '', sort: 'listed', videoId: item.id } },
    revision,
    denied,
    reader.direct ? { active } : undefined,
  );
  const fresh = video.data?.kind === 'video' ? video.data.data.items[0] : null;
  const description = cleanResourceDescription(fresh?.description ?? '');
  const catalogItem =
    catalog.data?.kind === 'videos' ? catalog.data.data.items.find((v) => v.id === item.id) : null;
  const missing = !!catalog.data && !catalogItem;
  const reported = useRef(false);
  useEffect(() => {
    if (
      !reported.current &&
      (missing ||
        video.error?.code === 'resource_not_found' ||
        catalog.error?.code === 'resource_not_found' ||
        catalog.expired)
    ) {
      reported.current = true;
      // Expiry removes the old view. A later authoritative read can show the item again.
      if (reader.direct && catalog.expired && !missing) close();
      else unavailable(item.id);
    }
  }, [
    missing,
    video.error?.code,
    catalog.error?.code,
    catalog.expired,
    item.id,
    reader.direct,
    close,
    unavailable,
  ]);
  const error =
    video.error?.message ||
    catalog.error?.message ||
    (missing ? '该资源当前不可见，请关闭详情并刷新列表。' : '');
  return (
    <ConfirmationDialog
      title="资源详情"
      className="resource-detail-drawer"
      icon={<Library size={20} aria-hidden="true" />}
      busy={actionBusy}
      cancelLabel="关闭"
      cancel={close}
    >
      {(video.busy || catalog.busy) && (!reader.direct || !fresh || !catalogItem) && (
        <p role="status" className="secondary">
          正在读取最新资料…
        </p>
      )}
      {error && (
        <div role="alert" className="error">
          <p>{error}</p>
          <Button onClick={() => setRevision((v) => v + 1)}>重试读取</Button>
        </div>
      )}
      {fresh && catalogItem && !error && (
        <>
          <section className="resource-detail-overview" aria-label="资源概况">
            <div className="resource-detail-hero">
              <div className="resource-detail-cover">
                <ResourceThumbnail url={fresh.thumbnail} title={resourceTitle(fresh)} />
                <span className="resource-detail-genre">{resourceGenres[fresh.genre]}</span>
              </div>
              <div className="resource-detail-heading">
                <h3>{resourceTitle(fresh)}</h3>
              </div>
            </div>
            {fresh.curatedTitle?.trim() && fresh.curatedTitle.trim() !== fresh.title.trim() && (
              <details className="resource-original-title">
                <summary>
                  原始标题 <ChevronDown size={14} aria-hidden="true" />
                </summary>
                <p>{fresh.title}</p>
              </details>
            )}
            <dl className="resource-detail-metrics">
              <div>
                <dt>视频时长</dt>
                <dd translate="no">{resourceDuration(fresh.durationSeconds)}</dd>
              </div>
              <div>
                <dt>播放量</dt>
                <dd translate="no">{resourceCount(fresh.viewCount)}</dd>
              </div>
              {metric && (
                <>
                  <div>
                    <dt>近 7 天增长</dt>
                    <dd translate="no">{resourceCount(metric.growth)}</dd>
                  </div>
                  <div>
                    <dt>观察时长</dt>
                    <dd>{observedDuration(metric)}</dd>
                  </div>
                </>
              )}
            </dl>
            <dl className="resource-detail-dates">
              <div>
                <dt>原始发布时间</dt>
                <dd>
                  <ResourceTimestamp value={fresh.publishedAt} />
                </dd>
              </div>
              <div>
                <dt>平台上架</dt>
                <dd>
                  <ResourceTimestamp value={catalogItem.catalogPublishedAt} />
                </dd>
              </div>
            </dl>
          </section>
          <ResourceTaskActions
            key={item.id}
            id={item.id}
            close={close}
            onBusyChange={setActionBusy}
          />
          <section className="resource-detail-description" aria-label="原视频简介">
            <div className="resource-detail-section-heading">
              <h4>原视频简介</h4>
              <span className="hint">来源原文</span>
            </div>
            <p className="resource-description-full">
              {description.trim() ? description : '暂无描述'}
            </p>
          </section>
        </>
      )}
    </ConfirmationDialog>
  );
}
