import { useEffect, useRef, useState } from 'react';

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
};
type Job = {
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
  settings?: { autoCollect: boolean };
  message?: string;
};
export type Source = 'SEARCH' | 'HOT' | 'SIMILAR';
type Command =
  | { action: 'claim'; body: { uid: string } }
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
  if (data.station === undefined && !data.stations && !data.creators && !data.settings) {
    if (station !== 'WS-01') throw Error();
    return;
  }
  const selected = data.stations?.find((item) => item.name === station);
  if (
    data.station !== station ||
    typeof selected?.disabled !== 'boolean' ||
    typeof selected.offline !== 'boolean' ||
    (data.settings !== undefined && typeof data.settings.autoCollect !== 'boolean') ||
    (data.creators !== undefined &&
      (!Array.isArray(data.creators) ||
        data.creators.some(
          (c) =>
            !validUid(c.uid) ||
            (c.owner !== null && !stations.some((s) => s.value === c.owner)) ||
            (c.assignmentId !== null && typeof c.assignmentId !== 'string') ||
            !Array.isArray(c.sources) ||
            !c.sources.every((source) => typeof source === 'string'),
        )))
  )
    throw Error();
}

export function useStation() {
  const [station, setStation] = useState<Station>('WS-01');
  const [state, setState] = useState<Snapshot>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const target = useRef(station);

  function select(next: Station) {
    if (writing.current || next === target.current) return;
    target.current = next;
    controller.current?.abort();
    setState(undefined);
    setError('');
    setMessage('');
    setStale(false);
    setStation(next);
  }

  async function refresh(action = 'state', body?: Command['body']) {
    const post = action !== 'state';
    if (writing.current || station !== target.current || (post && (!state || stale))) return;
    if (post) {
      writing.current = true;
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
        setState(value);
        setStale(false);
        if (post && typeof value.message === 'string') setMessage(value.message);
      }
    } catch {
      if (!current.signal.aborted) {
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
    void refresh();
    const timer = setInterval(() => {
      if (!controller.current) void refresh();
    }, 900);
    return () => {
      clearInterval(timer);
      controller.current?.abort();
    };
  }, [station]);
  const selected = state?.stations?.find((item) => item.name === station);
  const disabled = selected?.disabled === true;
  const online =
    !!state &&
    !stale &&
    !disabled &&
    !state.offline &&
    !selected?.offline &&
    Date.now() - state.beat < 4000;
  const locked = !state || stale || busy || disabled || state.active;
  const blocked =
    locked || !online || !!state?.holds.length || !!state?.jobs.some((j) => !j.done && !j.reported);
  function send(command: Command) {
    if (locked || !online) return;
    if (command.action === 'collectCreator') {
      const { uid, assignmentId } = command.body;
      if (
        blocked ||
        !assignmentId ||
        !state?.creators?.some(
          (c) => c.uid === uid && c.owner === station && c.assignmentId === assignmentId,
        )
      )
        return;
    }
    if (command.action === 'search' && blocked) return;
    void refresh(command.action, command.body);
  }
  return {
    state,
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
