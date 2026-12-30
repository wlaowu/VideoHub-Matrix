import { useCallback, useEffect, useRef, useState } from 'react';
import { deviceRequest, type DeviceView, type DeviceAction } from '../api/device';

export async function submitDeviceAction(action: DeviceAction, stamp?: string) {
  let staleLogout = false;
  try {
    await deviceRequest(action, stamp);
  } catch (error) {
    // A stale control was refused. Read the latest state without replaying
    // the action. Only a rejected logout needs a new confirmation.
    if (error !== 'stale') throw error;
    staleLogout = action === 'logout';
  }
  const current = await deviceRequest('snapshot');
  return { current, rejectedStamp: staleLogout ? current.stamp : undefined };
}

export function useDevice() {
  const [snapshot, setSnapshot] = useState<DeviceView>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rejectedStamp, setRejectedStamp] = useState<string>();
  const writing = useRef(false);
  const epoch = useRef(0);

  useEffect(() => {
    let timer: number;
    let stopped = false;
    async function read() {
      const attempt = epoch.current;
      try {
        if (!writing.current) {
          const view = await deviceRequest('snapshot');
          if (!stopped && epoch.current === attempt) {
            setSnapshot(view);
            setFailed(false);
          }
        }
      } catch {
        if (!stopped && epoch.current === attempt) {
          setFailed(true);
          setSnapshot(undefined);
        }
      } finally {
        if (!stopped) timer = window.setTimeout(read, 1500);
      }
    }
    void read();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);

  const send = useCallback(
    async (action: DeviceAction) => {
      if (writing.current || (!snapshot && action !== 'retry')) return;
      writing.current = true;
      epoch.current++;
      setBusy(true);
      try {
        const { current, rejectedStamp } = await submitDeviceAction(action, snapshot?.stamp);
        setSnapshot(current);
        setRejectedStamp(rejectedStamp);
        setFailed(false);
      } catch {
        setSnapshot(undefined);
        setFailed(true);
      } finally {
        writing.current = false;
        setBusy(false);
      }
    },
    [snapshot],
  );
  return {
    snapshot,
    busy,
    failed,
    send,
    staleLogout: !!snapshot && rejectedStamp === snapshot.stamp,
  };
}
