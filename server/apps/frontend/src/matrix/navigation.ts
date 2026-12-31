export const destinations = {
  '/overview': '运营总览',
  '/workstations': '工作站管理',
  '/creators': '博主归属',
  '/resources': '作品资源库',
  '/collection': '采集原单',
  '/collection/issues': '异常原单',
  '/collection/usage': '消费统计',
  '/collection/settings': '采集设置',
  '/launches': '发布日历',
  '/members': '成员与频道管理',
  '/events': '事件记录',
} as const;
export type Destination = keyof typeof destinations;

export const sections = [
  { name: '矩阵管理', routes: ['/workstations'] },
  { name: '片源管理', routes: ['/creators', '/resources'] },
  {
    name: '采集管理',
    routes: ['/collection', '/collection/issues', '/collection/usage', '/collection/settings'],
  },
  { name: '运营管理', routes: ['/launches', '/members'] },
  { name: '系统管理', routes: ['/events'] },
] as const;
