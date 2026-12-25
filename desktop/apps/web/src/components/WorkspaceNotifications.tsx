import { useEffect, useId, useRef, useState } from 'react';
import { Bell, CheckCheck, CheckCircle2, AlertCircle, X } from 'lucide-react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import {
  useWorkspaceNotifications,
  type NotificationTarget,
} from '../hooks/useWorkspaceNotifications';
import { Button as PrimitiveButton } from './ui/primitives/button';

export function WorkspaceNotifications({
  snapshot,
  readError,
  busy,
  navigate,
}: {
  snapshot: PublisherSnapshot | null;
  readError: string;
  busy: boolean;
  navigate: (target: NotificationTarget) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { messages, unread, markRead } = useWorkspaceNotifications(snapshot, readError);
  useEffect(() => {
    if (!open) return;
    const pointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', pointer);
    document.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('pointerdown', pointer);
      document.removeEventListener('keydown', keyboard);
    };
  }, [open]);
  return (
    <div
      className="workspace-notifications"
      ref={root}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
      <PrimitiveButton
        variant="ghost"
        size="none"
        className="notification-trigger"
        ref={trigger}
        title="消息提醒"
        aria-label={unread ? `消息提醒，${unread} 条未读` : '消息提醒'}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={17} strokeWidth={1.85} aria-hidden="true" />
        {unread > 0 && (
          <span className="notification-count" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </PrimitiveButton>
      <span className="sr-only" role="status" aria-atomic="true">
        {unread ? `有 ${unread} 条未读消息` : '没有未读消息'}
      </span>
      {open && (
        <section id={panelId} className="notification-panel" aria-label="消息提醒">
          <header className="notification-header">
            <h2>消息提醒{unread > 0 && <span>{unread} 条未读</span>}</h2>
            <PrimitiveButton
              className="notification-read"
              disabled={!unread}
              onClick={() => markRead()}
            >
              <CheckCheck size={15} aria-hidden="true" />
              全部已读
            </PrimitiveButton>
            <PrimitiveButton
              className="notification-close"
              aria-label="关闭消息提醒"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X size={16} aria-hidden="true" />
            </PrimitiveButton>
          </header>
          {messages.length === 0 ? (
            <div className="notification-empty">
              <Bell size={27} aria-hidden="true" />
              <strong>暂无消息</strong>
              <p>任务完成、处理失败和授权异常会显示在这里。</p>
            </div>
          ) : (
            <ul className="notification-list">
              {messages.map((message) => (
                <li
                  key={message.id}
                  className={`notification-item is-${message.tone}${message.read ? '' : ' is-unread'}`}
                >
                  <span className="notification-icon" aria-hidden="true">
                    {message.tone === 'success' ? (
                      <CheckCircle2 size={18} aria-hidden="true" />
                    ) : (
                      <AlertCircle size={18} aria-hidden="true" />
                    )}
                  </span>
                  <div className="notification-copy">
                    <strong>{message.title}</strong>
                    <p>{message.detail}</p>
                    {message.target && (
                      <PrimitiveButton
                        disabled={
                          busy || (!snapshot?.workspace_ready && message.target.page !== 'account')
                        }
                        onClick={() => {
                          markRead(message.id);
                          setOpen(false);
                          trigger.current?.focus({ preventScroll: true });
                          if (message.target) navigate(message.target);
                        }}
                      >
                        {message.target.jobId ? '查看任务' : '前往处理'}
                      </PrimitiveButton>
                    )}
                  </div>
                  {!message.read && <span className="notification-unread" aria-label="未读" />}
                </li>
              ))}
            </ul>
          )}
          <footer>保留本次打开期间的近期结果，异常恢复后自动移除。</footer>
        </section>
      )}
    </div>
  );
}
