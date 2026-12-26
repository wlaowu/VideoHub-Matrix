'use client';

import { useLayoutEffect, useRef } from 'react';
import clsx from 'clsx';
import type { TFunction } from 'i18next';
import { ChevronLeftIcon, ChevronRightIcon } from '@gitroom/frontend/components/ui/icons';
import { controlFocus } from './focus';

const defaultLabels = {
  pagination: 'Pagination',
  previous: 'Previous',
  next: 'Next',
  page: 'Page',
  of: 'of',
};

export function paginationLabels(t: TFunction) {
  // Postiz's Chinese "next" is a wizard step, and it has no page-count keys.
  if (t('previous', { returnDetails: true }).usedLng === 'zh') {
    return {
      pagination: t('pagination', '分页'),
      previous: t('previous_page', '上一页'),
      next: t('next_page', '下一页'),
      page: t('page_number', '页码'),
      of: '/',
    };
  }
  return {
    pagination: t('pagination', defaultLabels.pagination),
    previous: t('previous', defaultLabels.previous),
    next: t('next', defaultLabels.next),
    page: t('page', defaultLabels.page),
    of: t('of', defaultLabels.of),
  };
}

/** Display pages are one-based. The caller owns fetching, filtering and API offsets. */
export type PaginationProps = {
  page: number;
  totalPages?: number;
  hasNextPage?: boolean;
  disabled?: boolean;
  variant?: 'standard' | 'compact';
  labels?: Partial<typeof defaultLabels>;
  onChange: (page: number) => void;
};

// Bound the work to the visible window, even for a large library.
function pageNumbers(current: number, last: number) {
  if (last <= 10) return Array.from({ length: last }, (_, i) => i + 1);
  const start = Math.max(2, current - 2);
  const end = Math.min(last - 1, current + 2);
  const items: (number | '…')[] = [1];
  if (start > 2) items.push(start === 3 ? 2 : '…');
  for (let page = start; page <= end; page++) items.push(page);
  if (end < last - 1) items.push(end === last - 2 ? last - 1 : '…');
  items.push(last);
  return items;
}

const buttonClass = clsx(
  controlFocus,
  'inline-flex items-center justify-center gap-1 h-10 min-w-[36px] rounded-md text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed',
);

export function Pagination({
  page,
  totalPages,
  hasNextPage,
  disabled = false,
  variant = 'standard',
  labels,
  onChange,
}: PaginationProps) {
  if (!Number.isSafeInteger(page) || page < 1) throw new RangeError('Invalid page number');
  if (totalPages !== undefined && (!Number.isSafeInteger(totalPages) || totalPages < 0))
    throw new RangeError('Invalid page count');

  const text = { ...defaultLabels, ...labels };
  const current = Math.min(page, totalPages ?? page);
  const compact = variant === 'compact' || !totalPages;
  const canAdvance =
    totalPages === undefined ? hasNextPage : current < totalPages && hasNextPage !== false;
  const nav = useRef<HTMLElement>(null);
  const focused = useRef<HTMLButtonElement | null>(null);

  // Disabling a focused native button drops focus to the document in Chromium.
  // Park it on this navigation landmark only while the user stays in it.
  useLayoutEffect(() => {
    const root = nav.current;
    const button = focused.current;
    if (!root || !button) return;
    const active = root.ownerDocument.activeElement;
    if (active !== button && active !== root && active !== root.ownerDocument.body) {
      focused.current = null;
      return;
    }
    if (disabled) {
      root.focus({ preventScroll: true });
    } else if (root.contains(button) && !button.disabled) {
      button.focus({ preventScroll: true });
    } else {
      focused.current = null;
      const fallback =
        root.querySelector<HTMLButtonElement>('button[aria-current="page"]:enabled') ??
        root.querySelector<HTMLButtonElement>('button:enabled') ??
        root;
      fallback.focus({ preventScroll: true });
    }
  }, [disabled, current, totalPages, canAdvance, compact]);

  const arrowClass = clsx(
    buttonClass,
    compact
      ? 'bg-newBgColorInner enabled:hover:bg-boxFocused enabled:hover:text-textItemFocused'
      : 'px-3 mobile:px-2 enabled:hover:bg-forth enabled:hover:text-white',
  );

  return (
    <nav
      ref={nav}
      tabIndex={-1}
      onFocus={(event) => {
        if (event.target.tagName === 'BUTTON') focused.current = event.target as HTMLButtonElement;
      }}
      onBlur={(event) => {
        if (
          !event.currentTarget.contains(event.relatedTarget) &&
          !event.target.matches(':disabled')
        ) {
          focused.current = null;
        }
      }}
      aria-busy={disabled}
      aria-label={text.pagination}
      data-variant={compact ? 'compact' : 'standard'}
      className={clsx(
        'matrix-pagination',
        controlFocus,
        'flex min-w-0 max-w-full items-center justify-center text-textColor text-sm',
        compact
          ? 'border border-newTableBorder rounded-[8px] bg-newTableBorder gap-px'
          : 'flex-wrap gap-1',
      )}
    >
      <button
        type="button"
        className={arrowClass}
        aria-label={text.previous}
        disabled={disabled || current <= 1}
        onClick={() => onChange(current - 1)}
      >
        <ChevronLeftIcon size={16} className="rtl:rotate-180" aria-hidden="true" />
        {!compact && <span className="mobile:hidden">{text.previous}</span>}
      </button>
      {compact ? (
        <span
          className="flex-auto w-[160px] min-w-0 break-words bg-newBgColorInner px-2 leading-10 text-center"
          aria-current={current ? 'page' : undefined}
          aria-live="polite"
        >
          {totalPages === 0 ? (
            '0 / 0'
          ) : (
            <>
              {text.page} {current}
              {totalPages !== undefined && ` ${text.of} ${totalPages}`}
            </>
          )}
        </span>
      ) : (
        pageNumbers(current, totalPages).map((value, index) =>
          value === '…' ? (
            <span key={`gap-${index}`} className="px-2 mobile:hidden" aria-hidden="true">
              …
            </span>
          ) : (
            <button
              key={value}
              type="button"
              aria-current={value === current ? 'page' : undefined}
              aria-label={`${text.page} ${value}`}
              className={clsx(
                buttonClass,
                'px-2 border border-newBorder enabled:hover:bg-forth enabled:hover:text-white',
                value === current
                  ? 'bg-forth text-white font-bold underline decoration-2 underline-offset-4 forced-colors:!underline'
                  : 'mobile:hidden',
              )}
              disabled={disabled || (value > current && !canAdvance)}
              onClick={() => {
                if (value !== current) onChange(value);
              }}
            >
              {value}
              {value === current && <span className="hidden mobile:inline"> / {totalPages}</span>}
            </button>
          ),
        )
      )}
      <button
        type="button"
        className={arrowClass}
        aria-label={text.next}
        disabled={disabled || !canAdvance}
        onClick={() => onChange(current + 1)}
      >
        {!compact && <span className="mobile:hidden">{text.next}</span>}
        <ChevronRightIcon size={16} className="rtl:rotate-180" aria-hidden="true" />
      </button>
    </nav>
  );
}
