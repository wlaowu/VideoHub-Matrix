import type {
  CatalogVideo,
  DiscoveryBoard,
  ResourceResult,
} from '../../../../contracts/resource-library';
import { LoadingState, Pagination, RankBadge } from './ui';
import { ResourceVideoCard } from './ResourceVideoCard';
import { resourceCount, resourceDate } from './ResourcePresentation';

type DiscoveryPage = Extract<ResourceResult, { kind: 'discovery' }>['data'];
export type DiscoveryMetric = NonNullable<DiscoveryPage['discovery']>['metrics'][number];

export const resourceViews = [
  { id: 'all', label: '全部片源' },
  { id: 'latest', label: '最新上架' },
  { id: 'views', label: '总播放榜' },
  { id: 'growth7d', label: '近 7 天飙升' },
] as const;

export const boardDescriptions = {
  latest: '按平台上架时间排序',
  views: '按累计播放量排名',
  growth7d: '按近 7 天实际观察增长排名',
};

export function observedDuration(metric: DiscoveryMetric) {
  if (!metric.observedFrom || !metric.observedTo) return '数据积累中';
  const hours = (Date.parse(metric.observedTo) - Date.parse(metric.observedFrom)) / 3600000;
  if (hours <= 0) return '数据积累中';
  if (hours < 1 / 60) return '已观察不足 1 分钟';
  if (hours < 1) return `已观察 ${Math.max(1, Math.floor(hours * 60))} 分钟`;
  return hours < 24 ? `已观察 ${Math.floor(hours)} 小时` : `已观察 ${Math.floor(hours / 24)} 天`;
}

export function ResourceDiscovery({
  board,
  page,
  title,
  rows,
  busy,
  revision,
  unavailableIds,
  changePage,
  view,
}: {
  board: DiscoveryBoard;
  page: number;
  title: string;
  rows: DiscoveryPage | null;
  busy: boolean;
  revision: number;
  unavailableIds: ReadonlySet<string>;
  changePage: (page: number) => void;
  view: (item: CatalogVideo, metric?: DiscoveryMetric) => void;
}) {
  if (!rows) return busy ? <LoadingState label={`正在读取${title}…`} /> : null;
  const items = rows.items.filter((item) => !unavailableIds.has(item.id));
  return (
    <>
      {items.length ? (
        <div className="resource-grid" role="list" aria-label={`${title}资源`}>
          {items.map((item) => {
            const metric = rows.discovery?.metrics.find((value) => value.id === item.id);
            return (
              <div key={item.id} role="listitem">
                <ResourceVideoCard
                  item={item}
                  imageRevision={revision}
                  view={() => view(item, board === 'growth7d' ? metric : undefined)}
                  coverBadge={metric && board !== 'latest' && <RankBadge rank={metric.rank} />}
                  metric={
                    board === 'growth7d' && metric ? (
                      <p className="resource-discovery-metric">
                        <strong translate="no">
                          {metric.growth === null
                            ? '数据积累中'
                            : `${metric.growth.startsWith('-') ? '净减少 ' : '净增长 '}${resourceCount(metric.growth.replace('-', ''))}`}
                        </strong>
                        {' · '}
                        {observedDuration(metric)}
                      </p>
                    ) : board === 'views' && metric ? (
                      <p className="resource-discovery-metric">
                        {metric.checkedAt
                          ? `统计核对 ${resourceDate(metric.checkedAt)}`
                          : '统计核对时间未知'}
                      </p>
                    ) : undefined
                  }
                />
              </div>
            );
          })}
        </div>
      ) : !busy ? (
        <p className="resource-empty" role="status">
          {board === 'growth7d'
            ? '增长数据积累中，取得两次有效统计后将显示排名。'
            : '暂无可展示资源。'}
        </p>
      ) : null}
      <Pagination
        label={title}
        page={page}
        pageSize={20}
        itemCount={items.length}
        total={rows.total}
        disabled={busy}
        onChange={changePage}
      />
    </>
  );
}
