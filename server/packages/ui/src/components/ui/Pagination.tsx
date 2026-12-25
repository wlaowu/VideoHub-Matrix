import { PaginationFrame, PaginationPage } from './PaginationFrame';

export function Pagination({
  page,
  pageSize,
  total,
  disabled = false,
  label,
  unit = '项',
  totalLabel = '共',
  onChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  disabled?: boolean;
  label: string;
  unit?: string;
  totalLabel?: string;
  onChange: (page: number) => void;
}) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  const pages =
    last <= 7
      ? Array.from({ length: last }, (_, index) => index + 1)
      : [...new Set([1, page - 1, page, page + 1, last])]
          .filter((value) => value >= 1 && value <= last)
          .sort((a, b) => a - b);
  return (
    <PaginationFrame
      label={label}
      pageSize={pageSize}
      unit={unit}
      previousDisabled={disabled || page <= 1}
      nextDisabled={disabled || page >= last}
      onPrevious={() => onChange(page - 1)}
      onNext={() => onChange(page + 1)}
      summary={
        <>
          {total
            ? `第 ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} ${unit}`
            : '暂无记录'}
          {' · '}
          {totalLabel} {total} {unit}
        </>
      }
    >
      {pages.map((value, index) => (
        <span className="ui-pagination-page" key={value}>
          {index > 0 && value - pages[index - 1] > 1 && (
            <span className="ui-pagination-gap" aria-hidden="true">
              …
            </span>
          )}
          <PaginationPage
            label={label}
            page={value}
            current={value === page}
            disabled={disabled}
            onClick={() => {
              if (value !== page) onChange(value);
            }}
          />
        </span>
      ))}
    </PaginationFrame>
  );
}
