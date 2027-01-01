import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deviceRequest,
  profileRequest,
  type SaveProfile,
  type DeviceView,
  type DeviceAction,
} from '../api/device';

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

function explainProfile(error: unknown) {
  switch (error) {
    case 'nameTaken':
      return '名称已存在，请换一个别名。';
    case 'revisionConflict':
      return '别名已被修改，请核对当前名称后再保存。';
    case 'invalidName':
      return '请输入 1–80 个字符，不能全为空白或包含控制符、换行符。';
    case 'stale':
      return '工作站状态已更新，请核对后再操作。';
    case 'rateLimited':
      return '请求过于频繁，稍后将自动核对工作站资料。';
    case 'unsupported':
      return '服务端暂不支持修改工作站别名。';
    case 'busy':
      return '当前操作正在处理，请稍后再试。';
    default:
      return '提交结果未确认，请先核对当前工作站资料。';
  }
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
      epoch.current++;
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
  // Exclude older polls. A failed write must not unmount the editor, discard
  // its draft, or be replayed after a concurrent administrator update.
  const profile: SaveProfile = async (command) => {
    if (!snapshot || writing.current) return explainProfile('busy');
    const ticket = ++epoch.current;
    writing.current = true;
    setBusy(true);
    try {
      const current = await profileRequest(snapshot, command);
      if (ticket !== epoch.current) return explainProfile('stale');
      setSnapshot(current);
      return undefined;
    } catch (error) {
      try {
        const current = await deviceRequest('snapshot');
        if (ticket === epoch.current) setSnapshot(current);
      } catch {
        // The regular poll will retry the read, never the write.
        return explainProfile('unconfirmed');
      }
      return explainProfile(error);
    } finally {
      if (ticket === epoch.current) {
        writing.current = false;
        setBusy(false);
      }
    }
  };
  return {
    profile,
    snapshot,
    busy,
    failed,
    send,
    staleLogout: !!snapshot && rejectedStamp === snapshot.stamp,
  };
}
