import { PaginationFrame, PaginationPage } from './PaginationFrame';

/** Cursor navigation intentionally makes no claim about an unknown total. */
export function CursorPagination({
  label,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  disabled = false,
  previousLabel = '上一页',
  nextLabel = '下一页',
  page,
  count,
  pageSize,
}: {
  label: string;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  disabled?: boolean;
  previousLabel?: string;
  nextLabel?: string;
  page?: number;
  count?: number;
  pageSize?: number;
}) {
  return (
    <PaginationFrame
      label={label}
      pageSize={pageSize}
      unit="条"
      previousLabel={previousLabel}
      nextLabel={nextLabel}
      previousDisabled={disabled || !hasPrevious}
      nextDisabled={disabled || !hasNext}
      onPrevious={onPrevious}
      onNext={onNext}
      summary={
        <>
          {count !== undefined ? `本页 ${count} 条` : '按批次翻页'}
          {page !== undefined && ` · 第 ${page} 页`}
        </>
      }
    >
      <PaginationPage label={label} page={page} current disabled={disabled} />
    </PaginationFrame>
  );
}
