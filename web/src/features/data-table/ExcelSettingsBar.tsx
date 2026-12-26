import { GripVertical } from 'lucide-react';
import {
  CSS,
  DndContext,
  SortableContext,
  arrayMove,
  closestCenter,
  rectSortingStrategy,
  useSortable,
  useWorkbenchDndSensors,
  type DragEndEvent,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import type { ColumnConfig, ExcelTemplateInfo } from '@/lib/types';

export interface ExcelSettingsBarProps {
  excelTemplates: ExcelTemplateInfo[];
  excelTemplate: string;
  unitProjectName: string;
  columns: ColumnConfig[];
  onChangeTemplate: (templateId: string) => void;
  onChangeUnitProject: (value: string) => void;
  onToggleColumn: (key: string, enabled: boolean) => void;
  onReorderColumns: (nextColumns: ColumnConfig[]) => void;
}

function SortableColumnChip({
  col,
  disabled,
  onToggle,
}: {
  col: ColumnConfig;
  disabled: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: col.key,
    disabled,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const label = col.labelZh === col.labelEn ? col.labelZh : `${col.labelZh} (${col.labelEn})`;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs transition-colors',
        col.enabled
          ? 'border-slate-200 bg-white text-slate-700'
          : 'border-slate-200/70 bg-slate-50 text-slate-400',
        isDragging && 'z-20 border-brand-700 shadow-md ring-2 ring-brand-700/20'
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        disabled={disabled}
        aria-label={`拖拽调整列 ${col.labelZh} 顺序`}
        className="text-slate-400 hover:text-slate-700 cursor-grab active:cursor-grabbing disabled:cursor-not-allowed"
      >
        <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <label className="flex flex-1 items-center gap-1.5 cursor-pointer select-none min-w-0">
        <input
          type="checkbox"
          disabled={disabled}
          checked={col.enabled}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span className="truncate">{label}</span>
      </label>
    </div>
  );
}

export function ExcelSettingsBar({
  excelTemplates,
  excelTemplate,
  unitProjectName,
  columns,
  onChangeTemplate,
  onChangeUnitProject,
  onToggleColumn,
  onReorderColumns,
}: ExcelSettingsBarProps) {
  const sensors = useWorkbenchDndSensors();
  const list =
    excelTemplates.length > 0
      ? excelTemplates
      : [
          {
            id: 'default',
            name: '默认双 Sheet 台账 (汇总统计 + 明细台账)',
            supportsUnitProject: false,
          },
        ];

  const activeTpl = list.find((t) => t.id === excelTemplate) || list[0];
  const isFixedTemplate = Boolean(excelTemplate && excelTemplate !== 'default');

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = columns.findIndex((c) => c.key === active.id);
    const newIdx = columns.findIndex((c) => c.key === over.id);
    if (oldIdx >= 0 && newIdx >= 0) {
      onReorderColumns(arrayMove(columns, oldIdx, newIdx));
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="grid gap-2.5 sm:grid-cols-2 rounded-lg border border-slate-200 bg-white p-3">
        <div>
          <label htmlFor="excelTemplateSelect" className="eng-label">
            Excel 报表模板
          </label>
          <select
            id="excelTemplateSelect"
            className="eng-input"
            value={excelTemplate}
            onChange={(e) => onChangeTemplate(e.target.value)}
          >
            {list.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
              </option>
            ))}
          </select>
        </div>
        {activeTpl?.supportsUnitProject ? (
          <div>
            <label htmlFor="unitProjectInput" className="eng-label">
              单位工程名称 (留空则按 Unit 自动提取)
            </label>
            <input
              id="unitProjectInput"
              type="text"
              className="eng-input"
              placeholder="如：101/102/201（留空自动汇总）"
              value={unitProjectName}
              onChange={(e) => onChangeUnitProject(e.target.value)}
            />
          </div>
        ) : null}
      </div>

      <details
        className={cn(
          'rounded-lg border border-slate-200 bg-white px-3 py-2',
          isFixedTemplate && 'opacity-70'
        )}
      >
        <summary className="cursor-pointer select-none text-xs font-semibold text-slate-700 flex items-center justify-between gap-2">
          <span>
            自定义台账导出列（支持拖拽排序与显隐）
            {isFixedTemplate ? (
              <span className="ml-1.5 font-normal text-amber-700">
                （当前模板已固定列结构，此项不生效）
              </span>
            ) : null}
          </span>
          <span className="text-[11px] font-normal text-slate-400">
            已启用 {columns.filter((c) => c.enabled).length} / {columns.length} 列
          </span>
        </summary>

        <div className="mt-2.5">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={columns.map((c) => c.key)} strategy={rectSortingStrategy}>
              <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {columns.map((col) => (
                  <SortableColumnChip
                    key={col.key}
                    col={col}
                    disabled={isFixedTemplate}
                    onToggle={(checked) => onToggleColumn(col.key, checked)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        </div>
      </details>
    </div>
  );
}
