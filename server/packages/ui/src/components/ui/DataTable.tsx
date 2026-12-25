import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../console/primitives/table';
import { cn } from '../../console/utils';
import { Button } from './controls';
import { TableFrame } from './TableFrame';

export type TableColumn<T> = {
  key: string;
  title: string;
  render: (row: T) => ReactNode;
  /** Readable width in pixels. Columns share surplus space in this proportion. */
  width?: number;
  align?: 'left' | 'center' | 'right';
};
export function DataTable<T extends { id: string }>({
  label,
  rows,
  columns,
  onOpen,
  busy = false,
  rowKey,
  className = '',
  actions,
  actionWidth = 104,
  openLabel,
  density = 'default',
  stickyActions = false,
}: {
  label: string;
  rows: T[];
  columns: TableColumn<T>[];
  onOpen?: (row: T) => void;
  busy?: boolean;
  rowKey?: (row: T) => string;
  className?: string;
  actions?: (row: T) => ReactNode;
  actionWidth?: number;
  openLabel?: (row: T) => string;
  density?: 'default' | 'compact';
  /** Keep row actions reachable when the data columns need horizontal scrolling. */
  stickyActions?: boolean;
}) {
  const hasActions = !!(onOpen || actions);
  const widths = columns.map((column, index) => column.width ?? (index === 0 ? 260 : 160));
  const total = widths.reduce((sum, width) => sum + width, hasActions ? actionWidth : 0);
  return (
    <TableFrame label={label} busy={busy}>
      <Table
        className={cn(
          density === 'compact' && 'ui-data-table-compact',
          stickyActions && hasActions && 'ui-data-table-sticky-actions',
          className,
        )}
        style={{ minWidth: total }}
      >
        <TableCaption>{label}</TableCaption>
        <colgroup>
          {columns.map((column, index) => (
            <col key={column.key} style={{ width: `${(widths[index] / total) * 100}%` }} />
          ))}
          {hasActions && <col style={{ width: `${(actionWidth / total) * 100}%` }} />}
        </colgroup>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead key={column.key} scope="col" data-align={column.align}>
                {column.title}
              </TableHead>
            ))}
            {hasActions && (
              <TableHead scope="col" className="ui-table-actions">
                操作
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={rowKey ? rowKey(row) : row.id}>
              {columns.map((column) => (
                <TableCell key={column.key} data-align={column.align}>
                  {column.render(row)}
                </TableCell>
              ))}
              {hasActions && (
                <TableCell className="ui-table-actions">
                  {actions ? (
                    actions(row)
                  ) : (
                    <Button
                      variant="ghost"
                      className="ui-table-detail"
                      onClick={() => onOpen?.(row)}
                      aria-label={
                        openLabel?.(row) ??
                        `查看 ${'email' in row ? String(row.email) : row.id} 详情`
                      }
                    >
                      详情 <ChevronRight size={15} aria-hidden="true" />
                    </Button>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableFrame>
  );
}
