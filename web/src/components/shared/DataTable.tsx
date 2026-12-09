import type { KeyboardEvent, ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/misc';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState } from './states';

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: 'left' | 'right' | 'center';
  className?: string;
  headerClassName?: string;
  /** Hide on small screens to keep tables readable on mobile. */
  hideBelow?: 'sm' | 'md' | 'lg';
}

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  getRowId: (row: T) => string;
  isLoading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string | undefined;
  rowLabel?: (row: T) => string;
  skeletonRows?: number;
  caption?: string;
  footer?: ReactNode;
  className?: string;
}

const ALIGN: Record<NonNullable<Column<unknown>['align']>, string> = {
  left: 'text-left',
  right: 'text-right',
  center: 'text-center',
};

const HIDE: Record<NonNullable<Column<unknown>['hideBelow']>, string> = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
};

export function DataTable<T>({
  columns,
  rows,
  getRowId,
  isLoading,
  error,
  onRetry,
  empty,
  onRowClick,
  rowClassName,
  rowLabel,
  skeletonRows = 6,
  caption,
  footer,
  className,
}: DataTableProps<T>) {
  const showSkeleton = isLoading && !rows;
  const showError = !showSkeleton && !!error && !rows;
  const showEmpty = !showSkeleton && !showError && (rows?.length ?? 0) === 0;

  const onKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, row: T) => {
    if (!onRowClick) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onRowClick(row);
    }
  };

  return (
    <div className={cn('overflow-hidden', className)}>
      <Table>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((col) => (
              <TableHead
                key={col.id}
                scope="col"
                className={cn(ALIGN[col.align ?? 'left'], col.hideBelow && HIDE[col.hideBelow], col.headerClassName)}
              >
                {col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {showSkeleton
            ? Array.from({ length: skeletonRows }, (_, i) => (
                <TableRow key={`s${i}`} className="hover:bg-transparent">
                  {columns.map((col) => (
                    <TableCell key={col.id} className={cn(col.hideBelow && HIDE[col.hideBelow])}>
                      <Skeleton className="h-4 w-full max-w-32" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            : null}
          {rows?.map((row) => (
            <TableRow
              key={getRowId(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              onKeyDown={onRowClick ? (event) => onKeyDown(event, row) : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              aria-label={rowLabel ? rowLabel(row) : undefined}
              className={cn(
                onRowClick && 'cursor-pointer focus-visible:bg-muted/60 focus-visible:outline-none',
                rowClassName?.(row),
              )}
            >
              {columns.map((col) => (
                <TableCell
                  key={col.id}
                  className={cn(ALIGN[col.align ?? 'left'], col.hideBelow && HIDE[col.hideBelow], col.className)}
                >
                  {col.cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {showError ? <ErrorState error={error} onRetry={onRetry} compact /> : null}
      {showEmpty ? (empty ?? <EmptyState title="Nothing here yet" compact />) : null}
      {footer}
    </div>
  );
}

interface PaginationProps {
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onSizeChange?: (size: number) => void;
  isFetching?: boolean;
  sizes?: number[];
}

export function Pagination({
  page,
  size,
  totalElements,
  totalPages,
  onPageChange,
  onSizeChange,
  isFetching,
  sizes = [10, 20, 50, 100],
}: PaginationProps) {
  const from = totalElements === 0 ? 0 : page * size + 1;
  const to = Math.min(totalElements, (page + 1) * size);
  const lastPage = Math.max(0, totalPages - 1);
  return (
    <div className="flex flex-col gap-3 border-t px-5 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <p aria-live="polite">
        {totalElements === 0 ? (
          'No results'
        ) : (
          <>
            Showing <span className="font-medium text-foreground tabular-nums">{formatNumber(from)}</span>–
            <span className="font-medium text-foreground tabular-nums">{formatNumber(to)}</span> of{' '}
            <span className="font-medium text-foreground tabular-nums">{formatNumber(totalElements)}</span>
          </>
        )}
        {isFetching ? <span className="ml-2 animate-pulse">Refreshing…</span> : null}
      </p>
      <div className="flex items-center gap-2">
        {onSizeChange ? (
          <div className="flex items-center gap-2">
            <span>Rows</span>
            <Select value={String(size)} onValueChange={(v) => onSizeChange(Number(v))}>
              <SelectTrigger size="sm" className="w-[72px]" aria-label="Rows per page">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sizes.map((s) => (
                  <SelectItem key={s} value={String(s)}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <span className="tabular-nums">
          Page {totalPages === 0 ? 0 : page + 1} of {formatNumber(totalPages)}
        </span>
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => onPageChange(Math.max(0, page - 1))}
          disabled={page <= 0}
          aria-label="Previous page"
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => onPageChange(Math.min(lastPage, page + 1))}
          disabled={page >= lastPage}
          aria-label="Next page"
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
