export const destinations = {
  '/overview': '运营总览',
  '/workstations': '工作站管理',
  '/creators': '博主归属',
  '/collection': '采集原单',
  '/launches': '发布日历',
  '/members': '成员与频道管理',
  '/events': '事件记录',
} as const;
export type Destination = keyof typeof destinations;

export const sections = [
  { name: '矩阵管理', routes: ['/workstations', '/creators', '/collection'] },
  { name: '运营管理', routes: ['/launches', '/members'] },
  { name: '系统管理', routes: ['/events'] },
] as const;
