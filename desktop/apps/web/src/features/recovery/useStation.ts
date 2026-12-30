import { useEffect, useRef, useState } from 'react';
import {
  catalogAction,
  matchesPreview,
  previewStatus,
  validCatalog,
  validPreview,
  type Catalog,
  type Preview,
} from './catalog';

export const stations = [
  { value: 'WS-01', label: 'WS-01' },
  { value: 'WS-02', label: 'WS-02' },
] as const;
export type Station = (typeof stations)[number]['value'];
export type Creator = {
  uid: string;
  owner: Station | null;
  assignmentId: string | null;
  sources: string[];
  lastSeen: number;
  completed: number;
  catalog?: Catalog;
};
const endpoints = {
  'mock.discovery.page': '发现',
  'mock.creator.profile': '主页预览',
  'mock.catalog.page': '作品目录',
  'mock.creator.page': '指定 UID 采集',
};
type Endpoint = keyof typeof endpoints;
export function holdLabel(scope: string) {
  if (scope === 'account') return '账号暂停新增请求';
  return Object.hasOwn(endpoints, scope)
    ? '仅暂停' + endpoints[scope as Endpoint] + '接口'
    : '接口暂停新增请求';
}

type Job = {
  endpoint?: Endpoint;
  settled?: boolean;
  id: string;
  done: number;
  fault: string | null;
  reported: number | null;
  sent: number | null;
  station?: Station;
  uid?: string | null;
  cursor?: string | null;
};
type Snapshot = {
  lab: string;
  offline: boolean;
  beat: number;
  active: boolean;
  packets: number;
  holds: { reason: string; scope: string; until: string | null }[];
  events: { at: number; label: string }[];
  jobs: Job[];
  station?: Station;
  stations?: {
    name: Station;
    disabled: boolean;
    offline: boolean;
    beat: number;
    creators: number;
  }[];
  creators?: Creator[];
  preview?: Preview | null;
  settings?: { autoCollect: boolean };
  message?: string;
};
export type Source = 'SEARCH' | 'HOT' | 'SIMILAR';
type Command =
  | { action: 'previewCreator'; body: { secUserId: string } }
  | { action: 'claim'; body: { uid: string }; preview?: Preview }
  | { action: 'collectCreator'; body: { uid: string; assignmentId: string } }
  | { action: 'search'; body: { query: string; source: Source } }
  | { action: 'settings'; body: { autoCollect: boolean } };

function validUid(value: unknown) {
  return typeof value === 'string' && /^\d+$/.test(value);
}

function checkSnapshot(data: Snapshot, station: Station) {
  if (
    data?.lab !== 'matrix-recovery-v1' ||
    !Array.isArray(data.jobs) ||
    data.jobs.some(
      (job) =>
        (job.station !== undefined && job.station !== station) ||
        (job.endpoint !== undefined &&
          (typeof job.endpoint !== 'string' || !Object.hasOwn(endpoints, job.endpoint))) ||
        (job.uid != null && !validUid(job.uid)) ||
        (job.cursor != null && typeof job.cursor !== 'string'),
    ) ||
    !Array.isArray(data.holds) ||
    !Array.isArray(data.events) ||
    typeof data.offline !== 'boolean' ||
    typeof data.active !== 'boolean' ||
    !Number.isFinite(data.beat)
  )
    throw Error();
  // An old service can only serve the default station. Never relabel it as WS-02.
  if (
    data.station === undefined &&
    !data.stations &&
    !data.creators &&
    !data.settings &&
    data.preview === undefined
  ) {
    if (station !== 'WS-01') throw Error();
    return;
  }
  const selected = data.stations?.find((item) => item.name === station);
  if (
    data.station !== station ||
    (data.preview != null && !validPreview(data.preview)) ||
    typeof selected?.disabled !== 'boolean' ||
    typeof selected.offline !== 'boolean' ||
    (data.settings !== undefined && typeof data.settings.autoCollect !== 'boolean') ||
    (data.creators !== undefined &&
      (!Array.isArray(data.creators) ||
        new Set(data.creators.map((c) => c.uid)).size !== data.creators.length ||
        data.creators.some(
          (c) =>
            !validUid(c.uid) ||
            (c.catalog !== undefined && !validCatalog(c.catalog)) ||
            (c.owner !== null && !stations.some((s) => s.value === c.owner)) ||
            (c.assignmentId !== null && typeof c.assignmentId !== 'string') ||
            !Array.isArray(c.sources) ||
            !c.sources.every((source) => typeof source === 'string'),
        )))
  )
    throw Error();
}

function heartbeat(state: Snapshot, station: Station) {
  const selected = state.stations?.find((item) => item.name === station);
  return (
    !selected?.disabled && !state.offline && !selected?.offline && Date.now() - state.beat < 4000
  );
}

type Gate = { state?: Snapshot; online: boolean; locked: boolean };

// The proxy knows the frozen query for jobs without a UID. A missing UID
// cannot establish that two different links or searches are the same task.
export function requestBlocked({ state, online, locked }: Gate, endpoint: Endpoint, uid?: string) {
  if (!state || !online || locked) return true;
  if (
    state.holds?.some(
      (hold) =>
        hold.scope === 'account' ||
        hold.scope === endpoint ||
        !Object.hasOwn(endpoints, hold.scope),
    )
  )
    return true;
  return (
    !!uid &&
    state.jobs.some(
      (job) => job.uid === uid && !job.done && (!job.reported || (!job.settled && !!job.fault)),
    )
  );
}

export function previewBlocked(gate: Gate, secUserId: string) {
  const uid = gate.state?.creators?.find((c) => c.catalog?.secUserId === secUserId)?.uid;
  return requestBlocked(gate, 'mock.creator.profile', uid);
}

export function creatorBlocked(gate: Gate, creator: Creator) {
  return requestBlocked(
    gate,
    creator.catalog ? 'mock.catalog.page' : 'mock.creator.page',
    creator.uid,
  );
}

export function useStation(embedded = false) {
  const [station, setStation] = useState<Station>('WS-01');
  const [state, setState] = useState<Snapshot>();
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const target = useRef(station);
  const mounted = useRef(false);

  function select(next: Station) {
    if (writing.current || next === target.current) return;
    target.current = next;
    controller.current?.abort();
    setState(undefined);
    setPreview(undefined);
    setError('');
    setMessage('');
    setStale(false);
    setStation(next);
  }

  async function refresh(action = 'state', body?: Command['body']) {
    const post = action !== 'state';
    if (
      !mounted.current ||
      writing.current ||
      station !== target.current ||
      (post && (!state || stale))
    )
      return;
    if (post) {
      writing.current = true;
      setPreview(undefined);
      setBusy(true);
      setError('');
      setMessage('');
    }
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    try {
      const suffix = station === 'WS-02' ? '?station=WS-02' : '';
      const response = await fetch('/__recovery/' + action + suffix, {
        signal: AbortSignal.any([current.signal, AbortSignal.timeout(post ? 30000 : 3500)]),
        method: post ? 'POST' : 'GET',
        headers: { 'x-matrix-lab': '1', ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
        cache: 'no-store',
      });
      if (!response.ok) throw Error();
      const value: Snapshot = await response.json();
      checkSnapshot(value, station);
      if (!current.signal.aborted) {
        // Polls can invalidate a preview, but can never create or restore one.
        setPreview((previous) => {
          if (!heartbeat(value, station) || !value.preview) return;
          if (
            action === 'previewCreator' &&
            body &&
            'secUserId' in body &&
            body.secUserId === value.preview.secUserId
          )
            return value.preview;
          if (!post && previous && matchesPreview(previous, value.preview)) return previous;
        });
        setState(value);
        setStale(false);
        if (post && typeof value.message === 'string') setMessage(value.message);
      }
    } catch {
      if (!current.signal.aborted) {
        setPreview(undefined);
        setStale(true);
        if (post) setError('操作未确认，请查看最新原单记录后再操作。');
      }
    } finally {
      if (post) {
        writing.current = false;
        setBusy(false);
      }
      if (controller.current === current) controller.current = null;
    }
  }
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = setInterval(() => {
      if (!controller.current) void refresh();
    }, 900);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      controller.current?.abort();
    };
  }, [station]);
  const selected = state?.stations?.find((item) => item.name === station);
  const disabled = selected?.disabled === true;
  const online = !!state && !stale && heartbeat(state, station);
  const locked = !state || stale || busy || disabled || state.active;
  const gate = { state, online, locked };
  const blocked = requestBlocked(gate, 'mock.discovery.page');
  function send(command: Command) {
    if (locked || !state || !heartbeat(state, station)) return;
    if (command.action === 'claim') {
      const uid = command.body.uid;
      if (
        state.creators?.some((c) => c.uid === uid && c.catalog?.blocked) ||
        (state.preview?.uid === uid && state.preview.blocked)
      )
        return;
      if (
        command.preview &&
        (preview !== command.preview ||
          preview.uid !== uid ||
          !matchesPreview(preview, state.preview) ||
          previewStatus(preview, state.creators ?? [], station) !== 'available')
      )
        return;
    }
    if (command.action === 'collectCreator') {
      const { uid, assignmentId } = command.body;
      if (
        !assignmentId?.trim() ||
        !state?.creators?.some(
          (c) =>
            c.uid === uid &&
            c.owner === station &&
            c.assignmentId === assignmentId &&
            !creatorBlocked(gate, c) &&
            (!c.catalog || !!catalogAction(c.catalog)),
        )
      )
        return;
    }
    if (command.action === 'search' && blocked) return;
    if (command.action === 'previewCreator' && previewBlocked(gate, command.body.secUserId)) return;
    void refresh(command.action, command.body);
  }
  return {
    state,
    embedded,
    preview,
    station,
    select,
    disabled,
    online,
    locked,
    blocked,
    error,
    message,
    stale,
    busy,
    send,
    run: (action: string) => () => void refresh(action),
  };
}

export type Workspace = ReturnType<typeof useStation>;
