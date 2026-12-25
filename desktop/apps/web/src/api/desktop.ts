import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export type WindowMode = 'auth' | 'auth-expanded' | 'workspace';
export type WindowOperation = 'minimize' | 'toggleMaximize' | 'drag' | 'close';
export const desktopWindow = {
  setMode: (mode: WindowMode) => invoke<void>('set_window_mode', { mode }),
  minimize: () => getCurrentWindow().minimize(),
  toggleMaximize: () => getCurrentWindow().toggleMaximize(),
  isMaximized: () => getCurrentWindow().isMaximized(),
  drag: () => getCurrentWindow().startDragging(),
  close: () => getCurrentWindow().close(),
  onResize: (callback: () => void) => getCurrentWindow().onResized(callback),
};
