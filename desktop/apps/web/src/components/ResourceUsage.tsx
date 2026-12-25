import { createContext, useContext, type ReactNode } from 'react';
import type { ResourceUsage } from '../../../../contracts/resource-automation';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import { useYoutubeDirectPublish } from '../hooks/useYoutubeDirectPublish';
import { StatusLabel } from './ui';

type UsageContext = {
  theater?: 'zh' | 'en';
  usage: ResourceUsage[];
  openChannels?: () => void;
  openJob?: (id: string) => void;
  snapshot?: PublisherSnapshot;
  state?: PublisherState;
};
export const ResourceUsageContext = createContext<
  UsageContext & { direct?: ReturnType<typeof useYoutubeDirectPublish> }
>({ usage: [] });

export function ResourceUsageProvider({
  value,
  children,
}: {
  value: UsageContext;
  children: ReactNode;
}) {
  const direct = useYoutubeDirectPublish(value.snapshot, value.state, value.theater ?? 'zh');
  return (
    <ResourceUsageContext.Provider value={{ ...value, direct }}>
      {children}
    </ResourceUsageContext.Provider>
  );
}
const labels = {
  assigned: '已分配',
  downloading: '下载中',
  downloaded: '已下载',
  uploading: '上传中',
  published: '已发布',
  attention: '待处理',
  deleted: '原任务已删除',
};
export function ResourceUsageBadge({ id }: { id: string }) {
  const { usage } = useContext(ResourceUsageContext);
  const value = usage.find((item) => item.resource_id === id);
  if (!value) return null;
  return (
    <span className="resource-usage-badge">
      <StatusLabel
        tone={
          value.state === 'published' || value.state === 'downloaded'
            ? 'success'
            : value.state === 'attention'
              ? 'warning'
              : 'neutral'
        }
      >
        {labels[value.state]}
      </StatusLabel>
    </span>
  );
}
