import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  collectionRequest,
  deferredMatches,
  endpoints,
  type CollectionCommand,
  type CollectionView,
  type Creator,
  type Endpoint,
} from '../../api/collection';
import type { DeviceView } from '../../api/device';
import { catalogAction } from './catalog';

type Gate = {
  state?: CollectionView;
  station: string;
  online: boolean;
  locked: boolean;
  assignments: DeviceView['assignments'];
  holds: string[];
};
export function owns(gate: Gate, creator: Creator) {
  return (
    creator.workstationId === gate.station &&
    !!creator.assignmentId &&
    gate.assignments.some(
      (a) => a.creatorUid === creator.uid && a.assignmentId === creator.assignmentId,
    )
  );
}
export function requestBlocked(g: Gate, endpoint: Endpoint, uid?: string) {
  if (!g.state || !g.online || g.locked || g.state.provider === 'disabled') return true;
  if (g.holds.some((s) => s === 'account' || s === endpoint || !Object.hasOwn(endpoints, s)))
    return true;
  return !!uid && g.state.jobs.some((j) => j.uid === uid && j.state !== 'CONFIRMED');
}
export function creatorBlocked(g: Gate, c: Creator) {
  if (!owns(g, c) || (c.catalog && (!catalogAction(c.catalog) || !c.nextPosition))) return true;
  const endpoint = c.catalog ? 'mock.catalog.page' : 'mock.creator.page';
  const tracking = g.state?.local?.tracking.find(
    (t) => t.assignmentId === c.assignmentId && t.uid === c.uid,
  );
  if (tracking?.mode === 'PAUSED') return true;
  if (!c.deferredRequestId)
    return (
      requestBlocked(g, endpoint) ||
      !!g.state?.jobs.some(
        (j) =>
          j.uid === c.uid &&
          j.state !== 'CONFIRMED' &&
          !(
            j.endpoint === 'mock.catalog.page' &&
            j.state === 'REVIEW' &&
            j.fault === null &&
            tracking?.gaps.includes(j.id)
          ),
      )
    );
  return (
    !g.state ||
    requestBlocked(g, endpoint) ||
    !g.state.creators.some(
      (row) =>
        row.uid === c.uid &&
        row.assignmentId === c.assignmentId &&
        row.deferredRequestId === c.deferredRequestId,
    ) ||
    !deferredMatches(c, g.state.jobs)
  );
}
export function canSend(g: Gate, cmd: CollectionCommand) {
  const state = g.state;
  if (!g.online || g.locked || !state || state.workstationId !== g.station) return false;
  if (cmd.action === 'settings') return true;
  if (state.provider === 'disabled') return false;
  if (cmd.action === 'plan') return !cmd.plan.enabled || state.provider === 'mock';
  if (cmd.action === 'keywordPage')
    return !/^(HOT|SIMILAR):/i.test(cmd.query) && !requestBlocked(g, 'mock.discovery.page');
  if (cmd.action === 'search')
    return !/^(HOT|SIMILAR):/i.test(cmd.query) && !requestBlocked(g, 'mock.discovery.page');
  if (cmd.action === 'previewCreator')
    return !requestBlocked(
      g,
      'mock.creator.profile',
      state.creators.find((c) => c.catalog?.secUserId === cmd.secUserId)?.uid,
    );
  const c = state.creators.find((c) => c.uid === cmd.uid);
  if (cmd.action === 'claim') {
    if (
      c?.workstationId ||
      c?.catalog?.blocked ||
      g.assignments.some((a) => a.creatorUid === cmd.uid)
    )
      return false;
    if (
      state.settings.autoCollect &&
      requestBlocked(g, c?.catalog ? 'mock.catalog.page' : 'mock.creator.page', cmd.uid)
    )
      return false;
    return true;
  }
  if (
    cmd.action === 'track' &&
    (cmd.mode === 'AUTO' || cmd.mode === 'CATALOG') &&
    state.provider !== 'mock'
  )
    return false;
  if (cmd.action === 'history' || cmd.action === 'track')
    return !!c && cmd.assignmentId === c.assignmentId && owns(g, c);
  return !!c && cmd.assignmentId === c.assignmentId && !creatorBlocked(g, c);
}

export function explain(error: unknown) {
  switch (error) {
    case 'stale':
      return '工作站状态已更新。请刷新后核对本次结果。';
    case 'busy':
      return '采集后台正在处理请求，请稍后刷新。';
    case 'denied':
      return '当前工作站没有操作权限，请同步分配后核对。';
    case 'disabled':
      return '采集数据源未启用，请联系管理员。';
    case 'invalid':
      return '无法核实返回的数据，请刷新并核对原任务。';
    case 'paused':
      return '采集账号已暂停，请在限制解除后刷新并重试原任务。';
    case 'rate_limited':
      return '采集请求已限流，请稍后刷新并重试原任务。';
    default:
      return '采集服务暂不可用，请刷新后核对结果。';
  }
}
function describe(cmd: CollectionCommand, state: CollectionView) {
  switch (cmd.action) {
    case 'claim': {
      const row = state.creators.find((c) => c.uid === cmd.uid);
      if (row?.workstationId && row.workstationId !== state.workstationId)
        return '已由其他工作站负责，不会重复添加。';
      if (row?.assignmentId) return '已确认本机归属，请在“我的博主”查看同步结果。';
      return '尚未核实归属，请刷新后查看。';
    }
    case 'settings':
      return state.settings.autoCollect === cmd.autoCollect
        ? '采集设置已更新。'
        : '设置未确认，请刷新核对。';
    case 'collectCreator':
      return '请在作品目录和采集记录中核对进度。';
    case 'track':
      return '已保存本机跟踪方式。';
    case 'plan':
      return '已保存本机发现计划。';
    case 'history':
      return '';
    case 'keywordPage':
    case 'search':
      return '请在最近发现和采集记录中核对结果。';
    case 'previewCreator':
      return '';
  }
}

type Result = {
  stamp: string;
  state?: CollectionView;
  notice?: string;
  page?: string;
  error?: string;
};
export type Workspace = ReturnType<typeof useStation>;

// Collection data is valid only while the authority which requested it is current.
// A single stale read may be replaced by a new snapshot. Writes are never replayed.
export function useStation(v: DeviceView, busy: boolean, sync: () => void, page: string) {
  const [result, setResult] = useState<Result>();
  const [pending, setPending] = useState(false);
  const active = useRef('');
  const request = useRef(0);
  const running = useRef(false);
  const online = v.phase === 'CONNECTED' && v.canLogout && !v.policyUnavailable;
  const stamp = online ? v.stamp : '';
  const current = result?.stamp === stamp && online ? result : undefined;
  const gate: Gate = {
    state: current?.state,
    online,
    station: v.workstationId ?? '',
    locked: !online || busy || pending || !current?.state,
    assignments: v.assignments,
    holds: v.holds,
  };

  useLayoutEffect(() => {
    active.current = stamp;
    return () => {
      active.current = '';
      request.current++;
      running.current = false;
    };
  }, [stamp]);

  async function requestOnce(command: CollectionCommand | { action: 'snapshot' }) {
    if (!stamp || stamp !== active.current || running.current) return;
    if (command.action !== 'snapshot' && !canSend(gate, command)) return;
    const ticket = ++request.current;
    const valid = () => ticket === request.current && stamp === active.current;
    running.current = true;
    setPending(true);
    try {
      const state = await collectionRequest(v, command);
      if (!valid()) return;
      setResult({
        stamp,
        state,
        page,
        notice: command.action === 'snapshot' ? '' : describe(command, state),
      });
      if (command.action === 'claim') sync();
    } catch (error) {
      if (valid()) setResult({ stamp, error: explain(error) });
    } finally {
      if (valid()) {
        running.current = false;
        setPending(false);
      }
    }
  }
  useEffect(() => {
    let cancelled = false;
    if (!stamp) {
      setResult(undefined);
      setPending(false);
    } else
      queueMicrotask(() => {
        if (!cancelled) void requestOnce({ action: 'snapshot' });
      });
    return () => {
      cancelled = true;
    };
  }, [stamp]);
  return {
    ...gate,
    busy: busy || pending,
    notice: current?.page === page ? current.notice : undefined,
    error: current?.error,
    refresh: () => void requestOnce({ action: 'snapshot' }),
    send: (command: CollectionCommand) => void requestOnce(command),
  };
}
