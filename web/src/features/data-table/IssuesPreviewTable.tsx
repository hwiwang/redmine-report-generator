import { useMemo, useState } from 'react';
import { Columns3, Download, Filter, RefreshCw, X } from 'lucide-react';
import {
  Button,
  DataTable,
  Popover,
  zhAlphanumericSort,
  type ColumnVisibilityState,
  type DataTableColumnDef,
  type RowSelectionState,
} from '@/components/ui';
import type { PageSizeOption, PreviewIssue } from '@/lib/types';

export interface IssuesPreviewTableProps {
  issues: PreviewIssue[];
  loading: boolean;
  errorMessage?: string | null;
  page: number;
  totalPages: number;
  totalMatched: number;
  pageSize: PageSizeOption;
  selectedIssueIds: number[];
  onChangeSelectedIds: (ids: number[]) => void;
  onExportSelected: (ids: number[]) => void;
  onFillIssueIdsFilter: (ids: number[]) => void;
  onChangePageSize: (size: PageSizeOption) => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onRefresh: () => void;
}

const COLUMN_LABELS: Record<string, string> = {
  id: 'ID',
  project: '项目',
  tracker: '类型',
  status: '状态',
  priority: '等级',
  subject: '主题',
  customFields: '自定义属性',
  photoSlots: '图片槽位',
  assignedTo: '责任人',
};

export function IssuesPreviewTable({
  issues,
  loading,
  errorMessage,
  page,
  totalPages,
  totalMatched,
  pageSize,
  selectedIssueIds,
  onChangeSelectedIds,
  onExportSelected,
  onFillIssueIdsFilter,
  onChangePageSize,
  onPrevPage,
  onNextPage,
  onRefresh,
}: IssuesPreviewTableProps) {
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>({});

  const rowSelection = useMemo<RowSelectionState>(() => {
    const map: RowSelectionState = {};
    for (const id of selectedIssueIds) {
      map[String(id)] = true;
    }
    return map;
  }, [selectedIssueIds]);

  const handleRowSelectionChange = (next: RowSelectionState) => {
    const ids = Object.entries(next)
      .filter(([, selected]) => Boolean(selected))
      .map(([key]) => Number(key))
      .filter((n) => Number.isInteger(n) && n > 0);
    onChangeSelectedIds(ids);
  };

  const columns = useMemo<DataTableColumnDef<PreviewIssue>[]>(
    () => [
      {
        id: 'select',
        enableSorting: false,
        header: ({ table }) => {
          const allSelected = table.getIsAllRowsSelected();
          const someSelected = table.getIsSomeRowsSelected();
          return (
            <input
              type="checkbox"
              aria-label="全选当前页问题"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = someSelected && !allSelected;
              }}
              onChange={table.getToggleAllRowsSelectedHandler()}
            />
          );
        },
        cell: ({ row }) => (
          <input
            type="checkbox"
            aria-label={`选择问题 #${row.original.id}`}
            checked={row.getIsSelected()}
            onChange={row.getToggleSelectedHandler()}
          />
        ),
      },
      {
        id: 'id',
        accessorKey: 'id',
        header: 'ID',
        sortFn: (a, b) => a.original.id - b.original.id,
        cell: ({ row }) => (
          <strong className="font-semibold text-brand-900 whitespace-nowrap">
            #{row.original.id}
          </strong>
        ),
      },
      {
        id: 'project',
        accessorKey: 'project',
        header: '项目',
        sortFn: (a, b) => zhAlphanumericSort(a.original.project, b.original.project),
        cell: ({ row }) => <span className="whitespace-nowrap">{row.original.project}</span>,
      },
      {
        id: 'tracker',
        accessorKey: 'tracker',
        header: '类型',
        sortFn: (a, b) => zhAlphanumericSort(a.original.tracker, b.original.tracker),
        cell: ({ row }) => <span className="whitespace-nowrap">{row.original.tracker}</span>,
      },
      {
        id: 'status',
        accessorKey: 'status',
        header: '状态',
        sortFn: (a, b) => zhAlphanumericSort(a.original.status, b.original.status),
        cell: ({ row }) => <span className="whitespace-nowrap">{row.original.status}</span>,
      },
      {
        id: 'priority',
        accessorKey: 'priority',
        header: '等级',
        sortFn: (a, b) => zhAlphanumericSort(a.original.priority, b.original.priority),
        cell: ({ row }) => <span className="whitespace-nowrap">{row.original.priority}</span>,
      },
      {
        id: 'subject',
        accessorKey: 'subject',
        header: '主题',
        sortFn: (a, b) => zhAlphanumericSort(a.original.subject, b.original.subject),
        cell: ({ row }) => (
          <div className="min-w-[180px] max-w-[320px] leading-snug text-slate-800">
            {row.original.subject}
          </div>
        ),
      },
      {
        id: 'customFields',
        enableSorting: false,
        header: '自定义属性',
        cell: ({ row }) => {
          const cfs = row.original.customFieldsDisplay || [];
          if (cfs.length === 0) return <span className="text-slate-400">-</span>;
          const visible = cfs.slice(0, 3);
          const overflow = cfs.slice(3);
          return (
            <div className="flex flex-wrap items-center gap-1 max-w-[260px]">
              {visible.map((cf, idx) => (
                <span
                  key={`${cf.name}-${idx}`}
                  className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700"
                >
                  {cf.name}: {cf.value}
                </span>
              ))}
              {overflow.length > 0 ? (
                <Popover
                  trigger={({ ref, getReferenceProps }) => (
                    <button
                      type="button"
                      ref={ref}
                      {...getReferenceProps()}
                      className="rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-900 hover:bg-brand-100 cursor-pointer"
                    >
                      +{overflow.length} 项
                    </button>
                  )}
                >
                  {() => (
                    <div className="max-w-xs space-y-1">
                      <div className="text-xs font-bold text-slate-800">
                        #{row.original.id} 全部自定义属性
                      </div>
                      <div className="flex flex-wrap gap-1 pt-1">
                        {cfs.map((cf, i) => (
                          <span
                            key={`${cf.name}-${i}`}
                            className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700"
                          >
                            {cf.name}: {cf.value}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </Popover>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'photoSlots',
        accessorKey: 'totalPhotos',
        header: '图片槽位',
        sortFn: (a, b) => (a.original.totalPhotos || 0) - (b.original.totalPhotos || 0),
        cell: ({ row }) => {
          const slots = row.original.photoSlots || [];
          if (slots.length === 0) return <span className="text-slate-400">无</span>;
          return (
            <div className="flex flex-wrap gap-1">
              {slots.map((s) => (
                <span
                  key={s.key}
                  className={
                    s.key === '__attachments'
                      ? 'rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700'
                      : 'rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-800'
                  }
                >
                  {s.name} ({s.count})
                </span>
              ))}
            </div>
          );
        },
      },
      {
        id: 'assignedTo',
        accessorKey: 'assignedTo',
        header: '责任人',
        sortFn: (a, b) => zhAlphanumericSort(a.original.assignedTo, b.original.assignedTo),
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{row.original.assignedTo || '-'}</span>
        ),
      },
    ],
    []
  );

  let rangeText = `显示 0 条 / 共 ${totalMatched} 条`;
  if (totalMatched > 0 && issues.length > 0) {
    if (pageSize === 'all') {
      rangeText = `显示全部 ${issues.length} 条 / 共 ${totalMatched} 条`;
    } else {
      const startIdx = (page - 1) * pageSize + 1;
      const endIdx = startIdx + issues.length - 1;
      rangeText = `显示第 ${startIdx}–${endIdx} 条 / 共 ${totalMatched} 条`;
    }
  }

  return (
    <div className="space-y-2">
      {/* Contextual selection action bar (explicit user choice, does not silently alter main export button) */}
      {selectedIssueIds.length > 0 ? (
        <div
          role="region"
          aria-label="已选记录操作栏"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-brand-900"
        >
          <span className="font-semibold">
            已勾选 <strong>{selectedIssueIds.length}</strong> 条问题记录（顶部「生成并导出报告」默认仍导出全部筛选结果）
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="primary"
              size="xs"
              onClick={() => onExportSelected(selectedIssueIds)}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              仅导出所选 ({selectedIssueIds.length})
            </Button>
            <Button
              variant="outline"
              size="xs"
              onClick={() => onFillIssueIdsFilter(selectedIssueIds)}
            >
              <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              填入指定编号
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onChangeSelectedIds([])}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              清空选择
            </Button>
          </div>
        </div>
      ) : null}

      {/* Table Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span className="font-medium">{rangeText}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Popover
            placement="bottom-end"
            trigger={({ ref, getReferenceProps }) => (
              <Button variant="outline" size="xs" ref={ref} {...getReferenceProps()}>
                <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
                列显隐
              </Button>
            )}
          >
            {() => (
              <div className="w-40 space-y-1.5">
                <div className="text-xs font-bold text-slate-700 pb-1 border-b border-slate-100">
                  预览表显示列
                </div>
                {Object.entries(COLUMN_LABELS).map(([colId, label]) => {
                  const visible = columnVisibility[colId] !== false;
                  return (
                    <label
                      key={colId}
                      className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={visible}
                        onChange={(e) =>
                          setColumnVisibility((prev) => ({
                            ...prev,
                            [colId]: e.target.checked,
                          }))
                        }
                      />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </Popover>

          <Button variant="outline" size="xs" onClick={onRefresh} disabled={loading}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            刷新数据
          </Button>

          <select
            aria-label="每页显示条数"
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
            value={String(pageSize)}
            onChange={(e) => {
              const v = e.target.value;
              onChangePageSize(v === 'all' ? 'all' : (Number(v) as 50 | 100));
            }}
          >
            <option value="50">每页 50 条</option>
            <option value="100">每页 100 条</option>
            <option value="all">显示全部</option>
          </select>

          <Button variant="outline" size="xs" disabled={page <= 1 || loading} onClick={onPrevPage}>
            上一页
          </Button>
          <span className="px-1.5 font-semibold text-slate-700 tabular-nums">
            {page} / {totalPages}
          </span>
          <Button
            variant="outline"
            size="xs"
            disabled={page >= totalPages || loading}
            onClick={onNextPage}
          >
            下一页
          </Button>
        </div>
      </div>

      <DataTable
        data={issues}
        columns={columns}
        getRowId={(row) => String(row.id)}
        caption="Redmine 问题台账预览表"
        loading={loading}
        loadingText="正在查询 Redmine 数据..."
        emptyMessage={
          errorMessage ? `查询失败: ${errorMessage}` : '当前筛选条件下无匹配记录'
        }
        rowSelection={rowSelection}
        onRowSelectionChange={handleRowSelectionChange}
        columnVisibility={columnVisibility}
        onColumnVisibilityChange={setColumnVisibility}
      />
    </div>
  );
}
