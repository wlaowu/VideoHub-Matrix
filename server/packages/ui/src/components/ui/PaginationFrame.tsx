import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './controls';
import '../../styles/pagination.css';

/** One visual contract for numbered, cursor and already-loaded collections. */
export function PaginationFrame({
  label,
  summary,
  pageSize,
  unit = '项',
  children,
  previousLabel = '上一页',
  nextLabel = '下一页',
  previousDisabled,
  nextDisabled,
  onPrevious,
  onNext,
}: {
  label: string;
  summary: ReactNode;
  pageSize?: number;
  unit?: string;
  children: ReactNode;
  previousLabel?: string;
  nextLabel?: string;
  previousDisabled: boolean;
  nextDisabled: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  return (
    <nav className="ui-pagination" aria-label={`${label}分页`}>
      <span className="ui-pagination-summary muted" aria-live="polite" aria-atomic="true">
        {summary}
      </span>
      <div className="ui-pagination-controls">
        {pageSize !== undefined && (
          <span className="ui-pagination-size">
            每页 {pageSize} {unit}
          </span>
        )}
        <Button
          variant="ghost"
          className="ui-pagination-arrow"
          aria-label={`${previousLabel}${label}`}
          title={previousLabel}
          disabled={previousDisabled}
          onClick={onPrevious}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </Button>
        {children}
        <Button
          variant="ghost"
          className="ui-pagination-arrow"
          aria-label={`${nextLabel}${label}`}
          title={nextLabel}
          disabled={nextDisabled}
          onClick={onNext}
        >
          <ChevronRight size={16} aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}

export function PaginationPage({
  label,
  page,
  current,
  disabled,
  onClick,
}: {
  label: string;
  page?: number;
  current: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <Button
      variant={current ? 'primary' : 'ghost'}
      className="ui-pagination-number"
      aria-label={page !== undefined ? `第 ${page} 页${label}` : `当前批次${label}`}
      aria-current={current ? 'page' : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {page ?? '本页'}
    </Button>
  );
}
