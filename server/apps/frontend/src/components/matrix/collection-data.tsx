export const sourceNames: Record<string, string> = {
  SEARCH: '关键词',
  IMPORT: '指定导入',
  HOT: '热榜',
  SIMILAR: '相似推荐',
};
export const endpoints: Record<string, string> = {
  'mock.creator.profile': '身份查询',
  'mock.creator.resolve': '候选解析',
  'mock.discovery.page': '发现博主',
  'mock.catalog.page': '作品目录',
  'mock.creator.page': '博主作品',
};
export const states = { PENDING: '处理中', FAILED: '失败', CONFIRMED: '已确认', REVIEW: '待核实' };
export const warnings = {
  NORMAL: '余额正常',
  EMPTY: '余额耗尽',
  LOW: '余额偏低',
  CRITICAL: '余额严重不足',
  UNKNOWN: '余额未知',
};
export const providers = { mock: '模拟数据源', tikhub: 'TikHub', disabled: '数据源未启用' };
export const causes: Record<string, string> = {
  NOT_SENT: '未发许可已失效',
  '401': '凭据不可用',
  '402': '余额不足',
  '403': '访问权限受限',
  '404': '未找到结果',
  '429': '请求过于频繁',
  '500': '服务异常',
  DISCONNECTED: '连接中断',
  READ_TIMEOUT: '等待回执超时',
  INVALID_PAGE: '页面数据不完整',
  CATALOG_FORMAT: '多个博主目录格式异常，已暂停该接口',
  ALL_IDENTITIES_INVALID: '本页全部作品身份异常，请核对接口格式',
  UNEXPECTED_RESPONSE: '响应异常',
  IDENTITY_CONFLICT: '身份冲突',
  CATALOG_NO_PROGRESS: '目录未推进',
};
export type Work = {
  workId: string;
  title: string | null;
  topics?: string[];
  suggestWords?: string[];
  pinned?: boolean | null;
  workType?: string;
  mixName?: string;
  homePosition?: number;
  mixPosition?: number;
  episode: number | null;
  publishedAt: string | null;
  durationMs: number | null;
  mixId: string | null;
};
export type Creator = {
  control?: {
    revision: number;
    reason: string | null;
    blocked: boolean;
    screening: string;
    firstSource: string | null;
    firstStationId: string | null;
    firstDisplayNameSnapshot?: string | null;
    completion: string | null;
    hasGap: boolean;
    issues: number;
    lastCheckedAt: number | null;
  };
  workstationId: string | null;
  uid: string;
  owner: string | null;
  ownerMachineName?: string | null;
  sources: string[];
  lastSeen: number;
  completed: number;
  catalog?: {
    displayName: string;
    secUserId: string;
    blocked: boolean;
    screening: 'PENDING' | 'PASSED';
    status: 'UNREAD' | 'INCOMPLETE' | 'COMPLETE';
    pages: number;
    items: Work[];
    total?: number;
  };
};
export type Job = {
  id: string;
  endpoint: string;
  station: string | null;
  uid: string | null;
  orderId: string;
  executionId: string;
  createdAt: number;
  state: keyof typeof states;
  sent: boolean;
  fault: string | null;
  estimatedUsdMicros: string | null;
  actualUsdMicros: string | null;
};
export type Account = {
  paused: boolean;
  balanceUsdMicros: string | null;
  warning: keyof typeof warnings;
  checkedAt: number | null;
  lastSuccess: number | null;
  accountRate: number;
  endpointRate: number;
};
export type HistoryJob = Job & {
  orderWorkstationId?: string | null;
  orderDisplayNameSnapshot?: string | null;
  requestDisplayNameSnapshot?: string | null;
  workstationId: string;
  cursor: string | null;
  receiptId: string | null;
  receivedAt: number | null;
  progress: 'READY' | 'SENT' | 'PAGE' | 'EVIDENCE' | 'SUPERSEDED' | 'UNKNOWN';
};
export type Counts = Record<
  'total' | 'pending' | 'confirmed' | 'review' | 'failed' | 'fault',
  number
>;
export type StationStats = Counts & { workstationId: string; name: string };
export type HistoryEvent = {
  id: string;
  kind: 'ORDER' | 'PAGE' | 'EVIDENCE' | 'TIMEOUT';
  at: number;
  stationId: string;
  station: string | null;
  requestId: string;
  orderId: string;
  executionId: string;
  uid: string | null;
  fault: string | null;
};
export type History = {
  version: 1;
  page: number;
  pageSize: number;
  total: number;
  items: HistoryJob[];
  counts: Counts;
  stations: StationStats[];
  events: HistoryEvent[];
};
export type Settings = {
  revision: string;
  accountRate: number;
  endpointRate: number;
  paused: boolean;
  shared: boolean;
};
export type Snapshot = {
  settings: Settings | null;
  version: 1;
  configuration: 'UNCONFIGURED' | 'MISMATCH' | 'READY' | 'DISABLED';
  provider: keyof typeof providers;
  account: Account | null;
  policyVersion?: string;
  batchId?: string;
  keyVersion?: string;
  creators: Creator[];
  jobs: Job[];
  alerts: { scope: string; reason: string; until: string | null }[];
  truncated: boolean;
  stats: {
    dispatched: number;
    estimatedUsdMicros: string | null;
    actualUsdMicros: string | null;
  } | null;
};
export const collectionPath = '/matrix/collection';
export type Read = (url: string, init: RequestInit) => Promise<Response>;
export const date = (value: number | string | null) =>
  value === null ? '暂无记录' : new Date(value).toLocaleString('zh-CN', { hour12: false });
export function money(raw: string | null) {
  if (raw == null || !/^\d+$/.test(raw)) return '—';
  const units = raw.padStart(7, '0');
  const fraction = units.slice(-6).replace(/0+$/, '');
  return '$' + units.slice(0, -6) + (fraction ? '.' + fraction : '');
}

export type View = 'orders' | 'usage' | 'issues' | 'settings';

export const refreshOptions = {
  revalidateOnMount: true,
  refreshInterval: 30000,
  refreshWhenHidden: false,
  shouldRetryOnError: false,
};

export async function loadSnapshot(read: Read): Promise<Snapshot> {
  const response = await read(collectionPath, { method: 'GET', cache: 'no-store' });
  if (!response.ok) throw Error('不可读取采集状态');
  const snapshot = await response.json();
  if (
    snapshot?.version !== 1 ||
    !Array.isArray(snapshot?.alerts) ||
    !Object.prototype.hasOwnProperty.call(providers, snapshot.provider)
  )
    throw Error('采集状态不可用');
  return snapshot;
}
