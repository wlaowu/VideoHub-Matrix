import { useEffect, useRef, useState } from 'react';
import { desktopWindow, type WindowMode, type WindowOperation } from '../api/desktop';
import { nativeAvailable } from '../api/settings';

const operationLabels: Record<WindowOperation, string> = {
  minimize: '最小化窗口',
  toggleMaximize: '最大化或还原窗口',
  drag: '拖动窗口',
  close: '关闭窗口',
};

export function useDesktopWindow(mode: WindowMode) {
  const [maximized, setMaximized] = useState(false);
  const [settledMode, setSettledMode] = useState<WindowMode | null>(null);
  const [error, setError] = useState('');
  const transitions = useRef(Promise.resolve());
  const operationVersion = useRef(0);
  const stateVersion = useRef(0);
  const refresh = async () => {
    const reading = ++stateVersion.current;
    const operation = operationVersion.current;
    try {
      const value = await desktopWindow.isMaximized();
      if (reading === stateVersion.current) setMaximized(value);
    } catch (cause) {
      console.error('Window state read failed', cause);
      if (reading === stateVersion.current && operation === operationVersion.current)
        setError('窗口状态暂时无法读取。');
    }
  };
  useEffect(() => {
    if (!nativeAvailable) return;
    let disposed = false;
    setSettledMode(null);
    // Serialize transitions so a late login resize cannot override logout.
    transitions.current = transitions.current.then(async () => {
      if (disposed) return;
      const operation = operationVersion.current;
      try {
        await desktopWindow.setMode(mode);
        if (!disposed && operation === operationVersion.current) setError('');
      } catch (cause) {
        console.error('Window mode update failed', cause);
        if (!disposed && operation === operationVersion.current)
          setError('窗口尺寸未能调整，可以继续使用或重新打开应用。');
      } finally {
        // A rejected resize must still reveal the requested view and its recovery notice.
        if (!disposed) setSettledMode(mode);
      }
    });
    return () => {
      disposed = true;
    };
  }, [mode]);
  useEffect(() => {
    if (!nativeAvailable) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void refresh();
    void desktopWindow
      .onResize(() => void refresh())
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((cause: unknown) => {
        console.error('Window resize listener failed', cause);
        if (!disposed) setError('窗口状态监听未能启动。');
      });
    return () => {
      disposed = true;
      operationVersion.current += 1;
      stateVersion.current += 1;
      unlisten?.();
    };
  }, []);
  const perform = async (operation: WindowOperation) => {
    const version = ++operationVersion.current;
    stateVersion.current += 1;
    try {
      await desktopWindow[operation]();
    } catch (cause) {
      console.error('Window operation failed', operation, cause);
      if (version !== operationVersion.current) return;
      const detail =
        typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : '';
      setError(
        detail.includes('failed to send message to the webview')
          ? `${operationLabels[operation]}未完成，窗口连接已中断。请保存内容并暂停任务后重新打开应用。`
          : `${operationLabels[operation]}未完成，请重试。`,
      );
      return;
    }
    if (version !== operationVersion.current) return;
    setError('');
    if (operation === 'toggleMaximize') await refresh();
  };
  return { maximized, error, perform, resizing: nativeAvailable && settledMode !== mode };
}
