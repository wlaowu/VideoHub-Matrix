import { lazy, useSyncExternalStore } from 'react';
import {
  CircleAlert,
  ClipboardList,
  Compass,
  FolderKanban,
  History,
  LayoutDashboard,
  Monitor,
  Settings,
  SlidersHorizontal,
  Users,
  UserRound,
  UsersRound,
} from 'lucide-react';

// A packaged build may inherit NODE_ENV=development. Its routes, labels
// and lazy imports must all exclude the development-only rehearsal.
declare const __WORKSTATION_DEV_SERVER__: boolean;
export const rehearsal =
  typeof __WORKSTATION_DEV_SERVER__ !== 'undefined' &&
  __WORKSTATION_DEV_SERVER__ &&
  import.meta.env.DEV &&
  import.meta.env.VITE_MATRIX_COLLECTION_PREVIEW === '1'
    ? {
        page: lazy(() => import('../recovery/Recovery')),
        mine: '演练博主',
        enter: '进入发现演练',
        description: '通过关键词搜索或导入主页，试用博主发现流程。',
        note: '演练数据不会改变本机的真实归属',
      }
    : null;

export const home = { id: 'home', title: '总工作台', icon: LayoutDashboard } as const;
export const groups = [
  {
    id: 'people',
    title: '博主管理',
    icon: UsersRound,
    pages: [
      { id: 'discover', title: '发现博主', icon: Compass },
      { id: 'mine', title: '我的博主', icon: UserRound },
      { id: 'creators', title: '全部博主', icon: Users },
    ],
  },
  {
    id: 'collection',
    title: '采集中心',
    icon: FolderKanban,
    pages: [
      { id: 'tasks', title: '采集任务', icon: ClipboardList },
      { id: 'issues', title: '异常任务', icon: CircleAlert },
      { id: 'history', title: '采集记录', icon: History },
    ],
  },
  {
    id: 'settings',
    title: '系统设置',
    icon: Settings,
    pages: [
      { id: 'info', title: '工作站信息', icon: Monitor },
      { id: 'settings', title: '采集设置', icon: SlidersHorizontal },
    ],
  },
] as const;
export type Group = (typeof groups)[number]['id'];
export type Destination = typeof home | (typeof groups)[number]['pages'][number];
export type PageId = Destination['id'] | 'practice-mine';
export function href(id: PageId) {
  return id === 'home' ? '#station' : '#station/' + id;
}

export function stationPage(hash: string): PageId {
  if (rehearsal && hash === href('practice-mine')) return 'practice-mine';
  for (const group of groups)
    for (const page of group.pages) if (hash === href(page.id)) return page.id;
  return 'home';
}

function subscribe(notify: () => void) {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
}

export function usePage() {
  return useSyncExternalStore(
    subscribe,
    () => stationPage(window.location.hash),
    (): PageId => 'home',
  );
}
