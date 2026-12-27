import { useEffect, useRef, useState } from 'react';

export type Job = {
  settled?: boolean;
  id: string;
  done: number;
  reported: number;
  fault: string | null;
  sent: number;
  station?: string;
  uid?: string | null;
  cursor?: string | null;
};
export type Policy = {
  daily: string | null;
  monthly: string | null;
  paused: boolean;
  accountRate: number;
  endpointRate: number;
};
export type Catalog = {
  secUserId: string;
  displayName: string;
  blocked: boolean;
  screening: 'PENDING' | 'PASSED';
  status: 'UNREAD' | 'INCOMPLETE' | 'COMPLETE';
  pages: number;
  items: { workId: string }[];
};
export type Order = {
  endpoint?: string;
  station: string;
  requestId: string;
  orderId: string;
  executionId: string;
  state: string;
  createdAt: number;
  reserved: string;
  estimate: string | null;
  actual: string | null;
};
export type Snapshot = {
  beat: number;
  offline: boolean;
  active: boolean;
  packets: number;
  jobs: Job[];
  events: { at: number; label: string }[];
  holds: { scope: string; reason: string; until: string | null }[];
  station?: string;
  stations?: {
    name: string;
    beat: number;
    disabled: boolean;
    offline: boolean;
    creators: number;
  }[];
  creators?: {
    uid: string;
    owner: string | null;
    assignmentId: string | null;
    sources: string[];
    lastSeen: number;
    completed: number;
    catalog?: Catalog;
  }[];
  finance?: Policy & { keyVersion: string; balance: string | null; today: string; month: string };
  orders?: Order[];
  message?: string;
};
type Command =
  | { action: 'balance' | 'restore'; body?: never }
  | { action: 'disable' | 'enable'; body: { station: string } }
  | { action: 'transfer'; body: { station: string; uid: string; assignmentId: string } }
  | { action: 'policy'; body: Policy }
  | { action: 'charge'; body: { executionId: string; amount: string; evidence: string } };
export type Controls = { disabled: boolean; write: (command: Command) => void };
export type ViewProps = { data?: Snapshot; controls: Controls };
export const timestamp = (at: number) =>
  at ? new Date(at).toLocaleString('zh-CN', { hour12: false }) : '—';

export function useSnapshot() {
  const [data, setData] = useState<Snapshot>();
  const [stale, setStale] = useState(false);
  const [warning, setWarning] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const writing = useRef(false);
  async function refresh(command?: Command, manual = false) {
    if (writing.current || (command && (stale || warning || !data))) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (command) {
      writing.current = true;
      setBusy(true);
    }
    if (manual || command) setNotice('');
    try {
      const result = await fetch(
        '/api/workstation' + (command ? '?action=' + command.action : ''),
        {
          method: command ? 'POST' : 'GET',
          cache: 'no-store',
          headers: {
            'x-matrix-csrf': '1',
            ...(command?.body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: command?.body ? JSON.stringify(command.body) : undefined,
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        },
      );
      if (controller.signal.aborted) return;
      if (result.status === 401 || result.status === 403) setData(undefined);
      if (!result.ok) throw Error();
      const value: Snapshot = await result.json();
      if (
        !Array.isArray(value?.jobs) ||
        !Array.isArray(value.holds) ||
        !Array.isArray(value.events)
      )
        throw Error();
      if (!controller.signal.aborted) {
        setData(value);
        setStale(false);
        if (manual) setWarning('');
        if (command) setNotice(value.message || '已收到服务端确认，状态已更新。');
      }
    } catch {
      if (!controller.signal.aborted) {
        setStale(true);
        setNotice('');
        if (command) setWarning('操作未确认，请先刷新状态，核对原单、分配和最新限制。');
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (command) {
        writing.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!request.current) void refresh();
    }, 1500);
    return () => {
      clearInterval(timer);
      request.current?.abort();
    };
  }, []);
  return {
    data,
    stale,
    busy,
    warning,
    notice,
    refresh: () => refresh(undefined, true),
    controls: {
      disabled: busy || stale || !!warning || !data,
      write: (command: Command): void => {
        void refresh(command);
      },
    },
  };
}
