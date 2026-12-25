import { useRef, useId, type ReactNode, type ComponentProps } from 'react';
import { X } from 'lucide-react';
import { Button } from './ui/controls';
import { Card as ShadcnCard } from '../console/primitives/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../console/primitives/dialog';
import { Switch } from '../console/primitives/switch';
import { cn } from '../console/utils';
import '../styles/cards.css';
import { Tooltip } from './ui/Tooltip';
export { Tooltip, TooltipProvider } from './ui/Tooltip';
export { ActionMenu } from './ui/ActionMenu';
export { RankBadge } from './ui/RankBadge';
export { StatusLabel } from './ui/StatusLabel';
export { EmptyState } from './ui/EmptyState';
export { PageHeader } from './ui/PageHeader';
export { Pagination } from './ui/Pagination';
export { IconSelect } from './ui/IconSelect';
export { PasswordField } from './ui/PasswordField';
export {
  Button,
  Field,
  TextField,
  PathInput,
  TextArea,
  Select,
  Notice,
  Segmented,
  SettingRow,
  SettingsSection,
} from './ui/controls';

export function Anchor(props: ComponentProps<'a'>) {
  return <a {...props} />;
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  className = '',
  flush = false,
  titleAs = 'h2',
  density = 'default',
  selected = false,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
  titleAs?: 'h1' | 'h2' | 'h3';
  density?: 'default' | 'compact';
  selected?: boolean;
}) {
  const Heading = titleAs;
  return (
    <ShadcnCard
      data-selected={selected || undefined}
      className={cn(
        'card block',
        flush && 'ui-card-flush',
        density === 'compact' && 'ui-card-compact',
        className,
      )}
    >
      {(title || subtitle || actions) && (
        <div className="card-heading">
          <div>
            {title &&
              (typeof title === 'string' ? (
                <Tooltip content={title} overflowOnly>
                  <Heading>{title}</Heading>
                </Tooltip>
              ) : (
                <Heading>{title}</Heading>
              ))}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="card-heading-actions">{actions}</div>}
        </div>
      )}
      {children}
    </ShadcnCard>
  );
}

export function Toggle({
  label,
  hint,
  value,
  onChange,
  disabled,
  ariaLabel = label,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const id = useId();
  return (
    <div className={cn('toggle-row', disabled && 'muted')}>
      <label htmlFor={id} className="flex-1 cursor-pointer">
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </label>
      <Switch
        id={id}
        aria-label={ariaLabel}
        checked={value}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}

export function Modal({
  title,
  children,
  onClose,
  wide = false,
  closeDisabled = false,
  className = '',
  description,
  icon,
  initialFocus,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  closeDisabled?: boolean;
  className?: string;
  description?: string;
  icon?: ReactNode;
  initialFocus?: string;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<Element | null>(
    typeof document !== 'undefined' ? document.activeElement : null,
  );

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !closeDisabled) onClose();
      }}
    >
      <DialogContent
        ref={contentRef}
        aria-busy={closeDisabled || undefined}
        className={cn(
          'modal p-0 gap-0',
          wide && 'wide w-[620px] max-w-[min(620px,calc(100vw-32px))]',
          className,
        )}
        onOpenAutoFocus={(event) => {
          if (!initialFocus) return;
          const target = contentRef.current?.querySelector<HTMLElement>(initialFocus);
          if (target) {
            event.preventDefault();
            target.focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={(event) => {
          const previous = previousFocusRef.current;
          if (previous instanceof HTMLElement && previous.isConnected) {
            event.preventDefault();
            previous.focus({ preventScroll: true });
          }
        }}
        onEscapeKeyDown={(event) => {
          if (closeDisabled) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (closeDisabled) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (closeDisabled) event.preventDefault();
        }}
      >
        <div className="modal-title">
          <div className="modal-heading">
            {icon && (
              <span className="modal-heading-icon" aria-hidden="true">
                {icon}
              </span>
            )}
            <div>
              <DialogTitle>{title}</DialogTitle>
              {description ? (
                <DialogDescription>{description}</DialogDescription>
              ) : (
                <DialogDescription className="sr-only">{title}</DialogDescription>
              )}
            </div>
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="modal-close"
            disabled={closeDisabled}
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}
