import { Segmented } from '@videobuddy/platform-ui';
import { ResourceTheater } from './resource-library-api';
import { navigateAdmin, getAdminLocation, subscribeAdminLocation } from './admin-navigation';
import { useEffect, useSyncExternalStore } from 'react';
import { AdminResourceLibrary, resourceTitles, type ResourceSection } from './AdminResourceLibrary';
import { resourceQueryCache } from './resource-query-cache';
import { sectionKey } from './useWorkspaceSection';

const preservedTabKeys = new Set(
  ['资源库榜单类型', '资源库频道视图', '资源库视频视图', '资源库任务来源', '资源库设置工作区'].map(
    sectionKey,
  ),
);

function isResourceSection(value: string | undefined): value is ResourceSection {
  return value !== undefined && Object.hasOwn(resourceTitles, value);
}

export default function HotVideos({ requested }: { requested?: string }) {
  useEffect(() => {
    return () => {
      resourceQueryCache.clear();
    };
  }, []);
  const section: ResourceSection = isResourceSection(requested) ? requested : 'rankings';
  const href = useSyncExternalStore(subscribeAdminLocation, getAdminLocation);
  const currentUrl = new URL(href, location.origin);
  const theater = currentUrl.searchParams.get('theater') === 'en' ? 'en' : 'zh';
  return (
    <ResourceTheater.Provider value={theater}>
      <AdminResourceLibrary
        key={theater}
        section={section}
        identityScope={'youtube-access-admin:' + theater}
        theaterControl={
          <Segmented
            label="资源库剧场"
            className="resource-theater-switch"
            value={theater}
            options={[
              { value: 'zh', label: '中文剧场' },
              { value: 'en', label: '英文剧场' },
            ]}
            onChange={(value) => {
              if (value !== theater) {
                const nextParams = new URLSearchParams();
                nextParams.set('theater', value);
                for (const [key, param] of currentUrl.searchParams) {
                  if (preservedTabKeys.has(key)) nextParams.set(key, param);
                }
                void navigateAdmin(location.pathname + '?' + nextParams.toString());
              }
            }}
          />
        }
      />
    </ResourceTheater.Provider>
  );
}
