import { useState, type ReactNode } from 'react';
import { Pagination, StatusBadge } from '@gitroom/frontend/components/matrix/ui';
export const labels = {
  approve: '批准',
  rename: '重命名',
  profile: '工作站自助改名',
  creatorBLOCK: '屏蔽博主',
  creatorPASS: '通过博主审核',
  creatorREVIEW: '复核博主',
  creatorRESTORE: '恢复博主',
  discoverySettings: '调整发现设置',
  reject: '拒绝',
  disable: '禁用',
  enable: '解禁',
  unbind: '解绑',
  transfer: '转派',
  release: '退回分配',
  login: '登记',
  recover: '恢复会话',
  logout: '退出',
  collectionSettings: '调整采集设置',
  collectionPause: '暂停新采集',
  collectionResume: '恢复新采集',
};
export const states = {
  APPROVED: '待原机登记',
  BOUND: '已绑定',
  DISABLED: '已禁用',
  UNBOUND: '已解绑',
  EXPIRED: '批准已过期',
  LEGACY: '历史设备',
};
export type Command = Extract<
  keyof typeof labels,
  'approve' | 'reject' | 'enable' | 'disable' | 'unbind' | 'transfer' | 'rename'
>;
export type Change = { action: Command; data: Record<string, string>; summary: string };
export type Job = {
  assignmentId: string;
  creatorUid: string;
  platform: string;
  releasedAt: string | null;
};
type Diagnostics = {
  displayName: string | null;
  displayNameSource: 'AUTO' | 'ADMIN' | 'USER';
  machineName: string | null;
  platform: string | null;
  architecture: string | null;
  clientVersion: string | null;
  environment: string | null;
};
export function diagnostics(s: Diagnostics) {
  const env: Record<string, string> = {
    development: '开发',
    staging: '预发布',
    production: '正式',
  };
  return [
    s.machineName || '机器名未知',
    s.platform,
    s.architecture,
    s.clientVersion,
    s.environment ? env[s.environment] : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
export type Station = Diagnostics & {
  profileRevision: string;
  appliedAt: string | null;
  approvedAt: string | null;
  boundAt: string | null;
  firstBoundAt: string | null;
  firstBoundAtUnknown: boolean;
  lastBoundAt: string | null;
  displayNameUpdatedAt: string | null;

  workstationId: string;
  deviceName: string;
  revision: string;
  state: keyof typeof states;
  lastSeenAt: string | null;
  online: boolean;
  assignments: Job[];
};
export type Application = Diagnostics & {
  createdAt: string;
  state: 'PENDING' | 'DISABLED';
  requestId: string;
  deviceName: string;
  expiresAt: string;
  previousWorkstationId: string | null;
  lastDisabledAt: string | null;
};
export type Log = {
  displayNameSnapshot?: string | null;
  targetDisplayNameSnapshot?: string | null;
  previousDisplayName?: string | null;
  id: string;
  action: keyof typeof labels;
  createdAt: string;
  actorId: string;
  workstationId?: string;
  requestId?: string;
  assignmentId?: string;
  targetId?: string;
  replacementId?: string;
};
export type Snapshot = {
  applications: Application[];
  stations: Station[];
  history: Log[];
  serverTime: string;
  offlineAfterSeconds: number;
};
export const time = (value: string | null) =>
  value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '尚未登记';

export type DeskView = 'workstations' | 'overview' | 'creators' | 'events';
export type Actions = { disabled: boolean; confirm: (change: Change) => void };
export function active(s: Station) {
  return s.assignments.filter((a) => !a.releasedAt).length;
}
export function elapsed(iso: string | null, serverTime: string) {
  if (!iso) return '暂无心跳';
  const seconds = Math.max(0, Math.floor((Date.parse(serverTime) - Date.parse(iso)) / 1000));
  if (seconds < 10) return '刚刚';
  if (seconds < 60) return seconds + ' 秒前';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' 分钟前';
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' 小时前';
  return Math.floor(seconds / 86400) + ' 天前';
}
export const shortId = (id: string) => (id.length > 15 ? id.slice(0, 6) + '…' + id.slice(-5) : id);
export function currentState(s: Station) {
  return s.state === 'BOUND' ? (s.online ? '在线' : '离线') : states[s.state];
}
export function statusKey(s: Station) {
  return s.state === 'BOUND' ? (s.online ? 'online' : 'offline') : s.state;
}
export function Status({ station }: { station: Station }) {
  return <StatusBadge state={statusKey(station)}>{currentState(station)}</StatusBadge>;
}
export function Paged<T>({
  items,
  label,
  disabled,
  children,
}: {
  items: T[];
  label: string;
  disabled: boolean;
  children: (item: T) => ReactNode;
}) {
  const [page, setPage] = useState(1);
  const pages = Math.ceil(items.length / 8);
  const current = Math.max(1, Math.min(page, pages));
  return (
    <>
      {items.slice((current - 1) * 8, current * 8).map(children)}
      {pages > 1 && (
        <Pagination
          variant="compact"
          page={current}
          totalPages={pages}
          onChange={setPage}
          disabled={disabled}
          labels={{ pagination: label, previous: '上一页', next: '下一页', page: '页码', of: '/' }}
        />
      )}
    </>
  );
}
