import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { MoreHorizontal, Pencil, UserMinus } from 'lucide-react';
import { Button as PrimitiveButton } from './ui/primitives/button';

export type GoogleAccountAction = 'rename' | 'remove';
const actions = [
  { id: 'rename', label: '修改账号备注', icon: Pencil },
  { id: 'remove', label: '移除绑定并换绑', icon: UserMinus },
] satisfies { id: GoogleAccountAction; label: string; icon: typeof Pencil }[];

export function GoogleAccountActions({
  label,
  locked,
  onAction,
}: {
  label: string;
  locked: boolean;
  onAction: (action: GoogleAccountAction, trigger: HTMLButtonElement | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open || !root.current || !menu.current) return;
    setAbove(
      root.current.getBoundingClientRect().bottom + menu.current.offsetHeight + 8 >
        innerHeight - 12,
    );
  }, [open]);
  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  useEffect(() => {
    if (locked) setOpen(false);
  }, [locked]);
  return (
    <div
      ref={root}
      className="google-account-actions"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <PrimitiveButton
        ref={trigger}
        variant="ghost"
        size="none"
        aria-label={`管理账号：${label}`}
        title="管理账号"
        aria-expanded={open}
        aria-controls={id}
        disabled={locked}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal size={18} aria-hidden="true" />
      </PrimitiveButton>
      {open && (
        <div
          ref={menu}
          id={id}
          className={`google-account-menu${above ? ' opens-up' : ''}`}
          role="group"
          aria-label="账号管理操作"
        >
          {actions.map(({ id: action, label: title, icon: Icon }, index) => (
            <PrimitiveButton
              key={action}
              ref={index === 0 ? first : undefined}
              variant="ghost"
              size="none"
              className={action === 'rename' ? undefined : 'account-danger-action'}
              disabled={locked}
              onClick={() => {
                setOpen(false);
                // The confirmation dialog restores focus to this persistent trigger.
                trigger.current?.focus();
                onAction(action, trigger.current);
              }}
            >
              <Icon size={16} aria-hidden="true" />
              {title}
            </PrimitiveButton>
          ))}
        </div>
      )}
    </div>
  );
}
