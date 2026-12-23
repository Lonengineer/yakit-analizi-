import React, { useRef } from 'react';
import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowUpDown, Download } from 'lucide-react';
import { exportGenericObjectsToCsv } from '../lib/exportUtils';

interface ColumnAlignMeta {
  align?: 'left' | 'right';
}

interface VirtualDataTableProps<TData> {
  data: TData[];
  columns: ColumnDef<TData, unknown>[];
  heightPx?: number;
  rowHeightPx?: number;
  emptyMessage?: string;
  exportFileName?: string;
  onRowClick?: (row: TData) => void;
  selectedRowPredicate?: (row: TData) => boolean;
  rowClassName?: (row: TData) => string;
}

export function VirtualDataTable<TData>({
  data,
  columns,
  heightPx = 420,
  rowHeightPx = 46,
  emptyMessage = 'Gösterilecek kayıt bulunamadı.',
  exportFileName = 'filo_analitik_kayitlar.csv',
  onRowClick,
  selectedRowPredicate,
  rowClassName,
}: VirtualDataTableProps<TData>): React.ReactElement {
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const parentRef = useRef<HTMLDivElement | null>(null);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const { rows } = table.getRowModel();

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeightPx,
    overscan: 10,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const totalSize = rowVirtualizer.getTotalSize();

  const isColumnRightAligned = (colMeta: unknown, columnId: string): boolean => {
    const explicit = (colMeta as ColumnAlignMeta | undefined)?.align;
    if (explicit === 'right') return true;
    if (explicit === 'left') return false;
    if (rows.length > 0) {
      const sample = rows[0]!.getValue(columnId);
      return typeof sample === 'number';
    }
    return false;
  };

  return (
    <div className="surface-card overflow-hidden">
      <div
        ref={parentRef}
        style={{ height: `${heightPx}px` }}
        className="overflow-auto relative"
        data-testid="virtual-table-scroll"
      >
        <table className="w-full text-left text-sm border-collapse">
          <thead className="sticky top-0 z-10 bg-[var(--bg-subtle)] border-b border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)]">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sortedDir = header.column.getIsSorted();
                  const alignRight = isColumnRightAligned(
                    header.column.columnDef.meta,
                    header.column.id
                  );
                  return (
                    <th
                      key={header.id}
                      aria-sort={
                        canSort
                          ? sortedDir === 'asc'
                            ? 'ascending'
                            : sortedDir === 'desc'
                              ? 'descending'
                              : 'none'
                          : undefined
                      }
                      tabIndex={canSort ? 0 : undefined}
                      onClick={canSort ? header.column.getToggleSortingHandler() : undefined}
                      onKeyDown={
                        canSort
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                header.column.toggleSorting();
                              }
                            }
                          : undefined
                      }
                      className={`px-3.5 py-2.5 select-none whitespace-nowrap ${
                        alignRight ? 'text-right' : 'text-left'
                      } ${canSort ? 'cursor-pointer hover:text-[var(--text-primary)]' : ''}`}
                    >
                      <div
                        className={`inline-flex items-center gap-1.5 ${
                          alignRight ? 'justify-end' : ''
                        }`}
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {canSort && <ArrowUpDown className="w-3.5 h-3.5 opacity-65" />}
                      </div>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>

          {rows.length === 0 ? (
            <tbody>
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-4 py-12 text-center text-[var(--text-muted)] text-xs"
                >
                  {emptyMessage}
                </td>
              </tr>
            </tbody>
          ) : virtualItems.length === 0 ? (
            <tbody>
              {rows.slice(0, 15).map((row, idx) => {
                const isSelected = selectedRowPredicate
                  ? selectedRowPredicate(row.original)
                  : false;
                return (
                  <tr
                    key={row.id}
                    data-index={idx}
                    aria-selected={isSelected || undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onRowClick(row.original);
                            }
                          }
                        : undefined
                    }
                    className={`border-b border-[var(--border-subtle)] transition-colors ${
                      onRowClick ? 'cursor-pointer' : ''
                    } ${
                      isSelected
                        ? 'bg-[var(--bg-selected)]'
                        : `${rowClassName ? rowClassName(row.original) : ''} hover:bg-[var(--bg-hover)]`
                    }`}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const alignRight = isColumnRightAligned(
                        cell.column.columnDef.meta,
                        cell.column.id
                      );
                      return (
                        <td
                          key={cell.id}
                          className={`px-3.5 py-2.5 text-[var(--text-primary)] tabular-nums ${
                            alignRight ? 'text-right' : 'text-left'
                          }`}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          ) : (
            <tbody>
              {virtualItems.length > 0 && virtualItems[0]!.start > 0 && (
                <tr>
                  <td colSpan={columns.length} style={{ height: `${virtualItems[0]!.start}px` }} />
                </tr>
              )}
              {virtualItems.map((virtualRow) => {
                const row = rows[virtualRow.index]!;
                const isSelected = selectedRowPredicate
                  ? selectedRowPredicate(row.original)
                  : false;
                return (
                  <tr
                    key={row.id}
                    data-index={virtualRow.index}
                    aria-selected={isSelected || undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onRowClick(row.original);
                            }
                          }
                        : undefined
                    }
                    className={`border-b border-[var(--border-subtle)] transition-colors ${
                      onRowClick ? 'cursor-pointer' : ''
                    } ${
                      isSelected
                        ? 'bg-[var(--bg-selected)]'
                        : `${rowClassName ? rowClassName(row.original) : ''} hover:bg-[var(--bg-hover)]`
                    }`}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const alignRight = isColumnRightAligned(
                        cell.column.columnDef.meta,
                        cell.column.id
                      );
                      return (
                        <td
                          key={cell.id}
                          className={`px-3.5 py-2.5 text-[var(--text-primary)] tabular-nums ${
                            alignRight ? 'text-right' : 'text-left'
                          }`}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {virtualItems.length > 0 &&
                totalSize - virtualItems[virtualItems.length - 1]!.end > 0 && (
                  <tr>
                    <td
                      colSpan={columns.length}
                      style={{
                        height: `${totalSize - virtualItems[virtualItems.length - 1]!.end}px`,
                      }}
                    />
                  </tr>
                )}
            </tbody>
          )}
        </table>
      </div>
      <div className="px-4 py-2 bg-[var(--bg-subtle)] border-t border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
        <span className="tabular-nums">
          Görüntülenen Kayıt: {rows.length.toLocaleString('tr-TR')}
        </span>
        <div className="flex items-center gap-3">
          {rows.length > 0 && (
            <button
              type="button"
              data-testid="virtual-table-csv-export"
              onClick={() =>
                exportGenericObjectsToCsv(
                  exportFileName,
                  rows.map((r) => r.original)
                )
              }
              className="btn-secondary py-1 px-2.5 text-[11px]"
            >
              <Download className="w-3 h-3 text-[var(--accent-ink)]" />
              CSV İndir
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
