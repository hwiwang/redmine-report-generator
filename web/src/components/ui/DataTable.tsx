import { useId, useRef, useState, type ReactNode } from 'react';
import {
  columnVisibilityFeature,
  createSortedRowModel,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ColumnVisibilityState,
  type RowData,
  type RowSelectionState,
  type SortingState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '@/lib/cn';

const zhCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  rowSelectionFeature,
  columnVisibilityFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
});

export type DataTableFeatures = typeof dataTableFeatures;
export type DataTableColumnDef<TData extends RowData> = ColumnDef<DataTableFeatures, TData, any>;
export type { ColumnVisibilityState, RowSelectionState };

export interface DataTableProps<TData extends RowData> {
  data: TData[];
  columns: DataTableColumnDef<TData>[];
  getRowId: (row: TData) => string;
  caption: string;
  emptyMessage?: string;
  loading?: boolean;
  loadingText?: string;
  rowSelection?: RowSelectionState;
  onRowSelectionChange?: (next: RowSelectionState) => void;
  columnVisibility?: ColumnVisibilityState;
  onColumnVisibilityChange?: (next: ColumnVisibilityState) => void;
  /** Enables virtualization automatically when row count exceeds threshold */
  virtualizeThreshold?: number;
  maxHeightClassName?: string;
  headerRightSlot?: ReactNode;
}

export function zhAlphanumericSort(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  return zhCollator.compare(String(a ?? ''), String(b ?? ''));
}

export function DataTable<TData extends RowData>({
  data,
  columns,
  getRowId,
  caption,
  emptyMessage = '暂无数据',
  loading = false,
  loadingText = '正在加载...',
  rowSelection = {},
  onRowSelectionChange,
  columnVisibility = {},
  onColumnVisibilityChange,
  virtualizeThreshold = 80,
  maxHeightClassName = 'max-h-[560px]',
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [sortStatusText, setSortStatusText] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const captionId = useId();

  const table = useTable({
    features: dataTableFeatures,
    data,
    columns,
    getRowId,
    enableRowSelection: Boolean(onRowSelectionChange),
    state: {
      sorting,
      rowSelection,
      columnVisibility,
    },
    onSortingChange: (updater) => {
      setSorting((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        if (next.length > 0) {
          setSortStatusText(
            `已按列 ${next[0].id} ${next[0].desc ? '降序' : '升序'}排列，共 ${data.length} 条记录`
          );
        } else {
          setSortStatusText(`已恢复默认排序，共 ${data.length} 条记录`);
        }
        return next;
      });
    },
    onRowSelectionChange: onRowSelectionChange
      ? (updater) => {
          const next = typeof updater === 'function' ? updater(rowSelection) : updater;
          onRowSelectionChange(next);
        }
      : undefined,
    onColumnVisibilityChange: onColumnVisibilityChange
      ? (updater) => {
          const next = typeof updater === 'function' ? updater(columnVisibility) : updater;
          onColumnVisibilityChange(next);
        }
      : undefined,
  });

  const rows = table.getRowModel().rows;
  const shouldVirtualize = rows.length > virtualizeThreshold;

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 46,
    overscan: 10,
    enabled: shouldVirtualize,
  });

  const virtualItems = shouldVirtualize ? rowVirtualizer.getVirtualItems() : [];
  const paddingTop = shouldVirtualize && virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    shouldVirtualize && virtualItems.length > 0
      ? rowVirtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end
      : 0;

  const visibleColCount = table.getVisibleLeafColumns().length || columns.length;

  return (
    <div className="relative rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div role="status" className="sr-only">
        {sortStatusText}
      </div>

      {loading ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center gap-2 bg-white/80 backdrop-blur-[1px] text-slate-700 font-medium">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-900 border-t-transparent" />
          <span>{loadingText}</span>
        </div>
      ) : null}

      <div
        ref={scrollContainerRef}
        role="region"
        aria-labelledby={captionId}
        tabIndex={0}
        className={cn(
          'overflow-auto focus-visible:outline-2 focus-visible:outline-brand-700',
          maxHeightClassName
        )}
      >
        <table className="w-full min-w-[820px] border-collapse text-left text-[12.5px]">
          <caption id={captionId} className="sr-only">
            {caption}
          </caption>
          <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 shadow-[0_1px_0_#cbd5e1]">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sortDir = header.column.getIsSorted();
                  const ariaSort =
                    sortDir === 'asc'
                      ? 'ascending'
                      : sortDir === 'desc'
                        ? 'descending'
                        : undefined;
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={ariaSort}
                      className={cn(
                        'whitespace-nowrap border-b border-slate-200 font-semibold text-slate-700 select-none',
                        canSort ? 'p-0' : 'px-2.5 py-2'
                      )}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          aria-description="Sortable"
                          onClick={header.column.getToggleSortingHandler()}
                          className="flex w-full min-h-[34px] items-center gap-1 px-2.5 py-2 text-left font-semibold text-slate-700 hover:bg-slate-200/60 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-brand-700"
                        >
                          <span>
                            <table.FlexRender header={header} />
                          </span>
                          <span className="text-slate-400" aria-hidden="true">
                            {sortDir === 'asc' ? (
                              <ArrowUp className="h-3.5 w-3.5 text-brand-900" />
                            ) : sortDir === 'desc' ? (
                              <ArrowDown className="h-3.5 w-3.5 text-brand-900" />
                            ) : (
                              <ArrowUpDown className="h-3 w-3 opacity-60" />
                            )}
                          </span>
                        </button>
                      ) : (
                        <table.FlexRender header={header} />
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={visibleColCount} className="px-4 py-10 text-center text-slate-400">
                  {emptyMessage}
                </td>
              </tr>
            ) : shouldVirtualize ? (
              <>
                {paddingTop > 0 ? (
                  <tr>
                    <td colSpan={visibleColCount} style={{ height: `${paddingTop}px`, padding: 0 }} />
                  </tr>
                ) : null}
                {virtualItems.map((virtualRow) => {
                  const row = rows[virtualRow.index];
                  return (
                    <tr
                      key={row.id}
                      data-index={virtualRow.index}
                      ref={(node) => {
                        if (node) rowVirtualizer.measureElement(node);
                      }}
                      className={cn(
                        'transition-colors hover:bg-brand-50/50',
                        row.getIsSelected() && 'bg-blue-50/80'
                      )}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td key={cell.id} className="px-2.5 py-2 align-top text-slate-700">
                          <table.FlexRender cell={cell} />
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {paddingBottom > 0 ? (
                  <tr>
                    <td colSpan={visibleColCount} style={{ height: `${paddingBottom}px`, padding: 0 }} />
                  </tr>
                ) : null}
              </>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  className={cn(
                    'transition-colors hover:bg-brand-50/50',
                    row.getIsSelected() && 'bg-blue-50/80'
                  )}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-2.5 py-2 align-top text-slate-700">
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
