import { Copy, Minus, Moon, Square, Sun, X } from 'lucide-react';
import type { WindowOperation } from '../api/desktop';
import { nativeAvailable } from '../api/settings';
import { Tooltip } from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';
import { BrandLockup } from './BrandLockup';

export function WindowTitleBar({
  workspace,
  compactAuth = false,
  maximized,
  perform,
  themeDisabled,
  toggleTheme,
  close,
}: {
  workspace: boolean;
  compactAuth?: boolean;
  maximized: boolean;
  perform: (operation: WindowOperation) => Promise<void>;
  themeDisabled: boolean;
  toggleTheme: () => void;
  close: () => void;
}) {
  const iconSize = compactAuth ? 13 : workspace ? 13 : 16;
  const isActionTarget = (target: EventTarget | null) =>
    target instanceof Element && Boolean(target.closest('.window-actions, button, a, input'));
  const onDragMouseDown = (event: React.MouseEvent) => {
    if (isActionTarget(event.target)) return;
    if (event.button === 0 && event.detail === 1 && nativeAvailable) void perform('drag');
  };
  const onDragDoubleClick = (event: React.MouseEvent) => {
    if (isActionTarget(event.target)) return;
    if (nativeAvailable && !compactAuth) void perform('toggleMaximize');
  };
  return (
    <header
      className={`window-titlebar${compactAuth ? ' is-compact-auth' : ''}`}
      data-tauri-drag-region
      onMouseDown={onDragMouseDown}
      onDoubleClick={onDragDoubleClick}
    >
      {workspace && (
        <div className="window-studio-title" aria-hidden="true" data-tauri-drag-region>
          <span className="window-studio-edition">CREATOR STUDIO</span>
          <span className="window-studio-ver">v0.1.26</span>
        </div>
      )}
      <div className="window-drag-region" data-tauri-drag-region>
        {!workspace && !compactAuth && <BrandLockup />}
      </div>
      <div className="window-actions">
        {compactAuth && <span id="login-version-slot" />}
        <Tooltip content="切换主题">
          <PrimitiveButton
            className="theme-toggle"
            aria-label="切换浅色或深色主题"
            disabled={themeDisabled}
            onClick={toggleTheme}
          >
            <Sun
              className="theme-sun"
              size={compactAuth ? 13 : workspace ? 13 : 17}
              aria-hidden="true"
            />
            <Moon
              className="theme-moon"
              size={compactAuth ? 13 : workspace ? 13 : 17}
              aria-hidden="true"
            />
          </PrimitiveButton>
        </Tooltip>
        <PrimitiveButton
          aria-label="最小化窗口"
          disabled={!nativeAvailable}
          onClick={() => void perform('minimize')}
        >
          <Minus size={iconSize} aria-hidden="true" />
        </PrimitiveButton>
        {!compactAuth && (
          <PrimitiveButton
            aria-label={maximized ? '还原窗口' : '最大化窗口'}
            disabled={!nativeAvailable}
            onClick={() => void perform('toggleMaximize')}
          >
            {maximized ? (
              <Copy size={workspace ? 11 : 14} aria-hidden="true" />
            ) : (
              <Square size={workspace ? 11 : 14} aria-hidden="true" />
            )}
          </PrimitiveButton>
        )}
        <PrimitiveButton
          className="window-close"
          aria-label="关闭窗口"
          disabled={!nativeAvailable}
          onClick={close}
        >
          <X size={compactAuth ? 14 : workspace ? 14 : 18} aria-hidden="true" />
        </PrimitiveButton>
      </div>
    </header>
  );
}
