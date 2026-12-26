import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { Button, IconButton } from './Button';

/** The caller owns page state, filtering and data requests. */
export function Pagination({
  label,
  page,
  pageSize,
  total,
  itemCount,
  itemOffset,
  hasNextPage = false,
  disabled = false,
  onChange,
}: {
  label: string;
  page: number;
  pageSize: number;
  total?: number;
  itemCount?: number;
  itemOffset?: number;
  hasNextPage?: boolean;
  disabled?: boolean;
  onChange: (page: number) => void;
}) {
  const trigger = useRef<HTMLButtonElement | null>(null);
  const currentButton = useRef<HTMLButtonElement | null>(null);
  function navigate(button: HTMLButtonElement, target: number) {
    trigger.current = button.ownerDocument.activeElement === button ? button : null;
    onChange(target);
  }
  useLayoutEffect(() => {
    const button = trigger.current;
    if (!button || disabled) return;
    trigger.current = null;
    // Native buttons lose focus when disabled at a boundary. Leave other controls alone.
    const { activeElement, body } = button.ownerDocument;
    if (activeElement !== button && activeElement !== body) return;
    if (button.disabled || !button.isConnected)
      currentButton.current?.focus({ preventScroll: true });
    else if (activeElement === body) button.focus({ preventScroll: true });
  }, [page, disabled, hasNextPage, total]);
  if (
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    (total !== undefined && (!Number.isSafeInteger(total) || total < 0))
  )
    throw new RangeError('Pagination requires a positive page size and a nonnegative total');
  if (!Number.isSafeInteger(page) || page < 1)
    throw new RangeError('Pagination requires a positive page number');
  if (
    itemCount !== undefined &&
    (!Number.isSafeInteger(itemCount) || itemCount < 0 || itemCount > pageSize)
  )
    throw new RangeError('Pagination requires a valid rendered item count');
  if (total === undefined && itemCount === undefined)
    throw new RangeError('Cursor pagination requires the rendered item count');
  if (itemOffset !== undefined && (!Number.isSafeInteger(itemOffset) || itemOffset < 0))
    throw new RangeError('Pagination requires a nonnegative item offset');
  const last = total === undefined ? page : Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, last);
  const pages =
    total === 0
      ? []
      : total === undefined
        ? [current]
        : last <= 7
          ? Array.from({ length: last }, (_, index) => index + 1)
          : [...new Set([1, current - 1, current, current + 1, last])]
              .filter((value) => value >= 1 && value <= last)
              .sort((a, b) => a - b);
  const firstItem = (itemOffset ?? (current - 1) * pageSize) + 1;
  return (
    <nav className="ui-pagination" aria-label={`${label}分页`}>
      <span className="ui-pagination-summary">
        {total === undefined
          ? itemCount === 0
            ? '暂无记录'
            : `第 ${firstItem}–${firstItem + (itemCount ?? 0) - 1} 项`
          : total === 0
            ? '暂无记录'
            : itemCount !== undefined
              ? `本页显示 ${itemCount} 项，共 ${total} 项`
              : `第 ${(current - 1) * pageSize + 1}–${Math.min(current * pageSize, total)} 项，共 ${total} 项`}
      </span>
      <div className="form-actions">
        <IconButton
          label={`上一页${label}`}
          disabled={disabled || current === 1 || total === 0}
          onClick={(event) => navigate(event.currentTarget, current - 1)}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </IconButton>
        {pages.map((value, index) => (
          <span className="ui-pagination-page" key={value}>
            {index > 0 && value - pages[index - 1] > 1 && <span aria-hidden="true">…</span>}
            <Button
              ref={value === current ? currentButton : undefined}
              variant={value === current ? 'primary' : 'ghost'}
              aria-label={`第 ${value} 页${label}`}
              aria-current={value === current ? 'page' : undefined}
              disabled={disabled || total === 0}
              onClick={(event) => {
                if (value !== current) navigate(event.currentTarget, value);
              }}
            >
              {value}
            </Button>
          </span>
        ))}
        <IconButton
          label={`下一页${label}`}
          disabled={
            disabled || (total === undefined ? !hasNextPage : current === last) || total === 0
          }
          onClick={(event) => navigate(event.currentTarget, current + 1)}
        >
          <ChevronRight size={16} aria-hidden="true" />
        </IconButton>
      </div>
    </nav>
  );
}
