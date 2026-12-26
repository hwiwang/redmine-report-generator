import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Download,
  Eye,
  FileText,
  GripVertical,
  Image as ImageIcon,
  PenTool,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Button,
  CSS,
  DndContext,
  DragOverlay,
  JsonDropzone,
  ModalDialog,
  SortableContext,
  Tooltip,
  horizontalListSortingStrategy,
  hybridCollisionDetection,
  notify,
  useDraggable,
  useDroppable,
  useSortable,
  useWorkbenchDndSensors,
  verticalListSortingStrategy,
  type DragEndEvent,
  type DragStartEvent,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  appendBlockToRow,
  buildPaletteGroups,
  buildStarterLayout,
  findBlockLocation,
  getSampleValueText,
  insertNewRowWithBlock,
  makeBlock,
  moveBlockByOffset,
  moveBlockToNewRow,
  moveBlockToRow,
  removeBlockFromLayout,
  removeRow,
  reorderRows,
  updateBlockProps,
  validateTemplateLayoutJson,
  type PaletteItemSpec,
  type StarterPresetKey,
} from '@/lib/designer-model';
import type {
  CustomFieldDef,
  PreviewIssue,
  TemplateBlock,
  TemplateLayout,
  TemplateRow,
} from '@/lib/types';

export interface TemplateDesignerProps {
  enabled: boolean;
  layout: TemplateLayout;
  scopedCustomFields: CustomFieldDef[];
  sampleIssue: PreviewIssue | null;
  onToggleEnabled: (enabled: boolean) => void;
  onChangeLayout: (next: TemplateLayout, autoEnable?: boolean) => void;
  onSavePreset: () => void;
  onPreviewLayout: () => void;
}

type ActiveDragMeta =
  | { type: 'palette'; item: PaletteItemSpec }
  | { type: 'block'; rowId: string; block: TemplateBlock }
  | { type: 'row'; rowId: string; rowIndex: number };

function PaletteDraggableItem({
  item,
  onQuickAdd,
}: {
  item: PaletteItemSpec;
  onQuickAdd: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: item.id,
    data: { type: 'palette', item } satisfies ActiveDragMeta,
  });

  const Icon =
    item.kind === 'image' ? ImageIcon : item.kind === 'signature' ? PenTool : FileText;

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'flex items-center justify-between gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs transition-colors hover:border-brand-700/50 hover:bg-brand-50/40',
        isDragging && 'opacity-40'
      )}
    >
      <div
        {...attributes}
        {...listeners}
        className="flex flex-1 items-center gap-1.5 min-w-0 cursor-grab active:cursor-grabbing select-none"
      >
        <Icon className="h-3.5 w-3.5 shrink-0 text-brand-900/80" aria-hidden="true" />
        <span className="truncate text-slate-700">{item.label}</span>
      </div>
      <Tooltip content="添加到画布新行">
        <button
          type="button"
          onClick={onQuickAdd}
          aria-label={`添加 ${item.label} 到画布新行`}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-50 text-slate-600 hover:border-brand-700 hover:bg-brand-900 hover:text-white cursor-pointer"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
}

function SortableBlockCard({
  rowId,
  block,
  selected,
  sampleIssue,
  onSelect,
}: {
  rowId: string;
  block: TemplateBlock;
  selected: boolean;
  sampleIssue: PreviewIssue | null;
  onSelect: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
    data: { type: 'block', rowId, block } satisfies ActiveDragMeta,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    gridColumn: `span ${Math.min(12, Math.max(1, block.colSpan))} / span ${Math.min(12, Math.max(1, block.colSpan))}`,
    backgroundColor: block.bgColor && block.bgColor !== '#ffffff' ? block.bgColor : undefined,
  };

  const pct = Math.round((block.colSpan / 12) * 100);

  return (
    <div
      ref={setNodeRef}
      style={style}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      className={cn(
        'group rounded-lg border bg-white p-2 transition-all cursor-pointer',
        selected
          ? 'border-brand-700 ring-2 ring-brand-700/25 shadow-xs'
          : 'border-slate-200 hover:border-brand-700/50',
        block.kind === 'image' && 'min-h-[78px] border-dashed border-blue-300 bg-blue-50/30',
        isDragging && 'opacity-35'
      )}
    >
      <div className="flex items-center justify-between gap-1.5 border-b border-slate-100 pb-1 text-[11px]">
        <div
          {...attributes}
          {...listeners}
          className="flex items-center gap-1 min-w-0 cursor-grab active:cursor-grabbing font-semibold text-slate-700"
        >
          <GripVertical className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
          <span className="truncate">{block.label || block.fieldKey || block.kind}</span>
        </div>
        <span className="shrink-0 rounded bg-slate-100 px-1 py-0.5 text-[10px] font-medium text-slate-500 tabular-nums">
          {block.colSpan}/12 ({pct}%)
        </span>
      </div>
      <div
        className={cn(
          'mt-1.5 text-xs text-slate-600 break-words',
          block.align === 'center' && 'text-center',
          block.align === 'right' && 'text-right',
          block.bold && 'font-bold',
          block.fontSize === 'sm' && 'text-[11px]',
          block.fontSize === 'lg' && 'text-sm'
        )}
      >
        {getSampleValueText(block, sampleIssue)}
      </div>
    </div>
  );
}

function SortableCanvasRow({
  row,
  rowIndex,
  totalRows,
  selectedBlockId,
  sampleIssue,
  onSelectBlock,
  onMoveRow,
  onDeleteRow,
}: {
  row: TemplateRow;
  rowIndex: number;
  totalRows: number;
  selectedBlockId: string | null;
  sampleIssue: PreviewIssue | null;
  onSelectBlock: (blockId: string) => void;
  onMoveRow: (from: number, to: number) => void;
  onDeleteRow: (rowId: string) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef: setSortableRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: row.id,
    data: { type: 'row', rowId: row.id, rowIndex } satisfies ActiveDragMeta,
  });

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `row-drop:${row.id}`,
    data: { type: 'row-drop', rowId: row.id },
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setSortableRef}
      style={style}
      className={cn(
        'rounded-lg border border-slate-200 bg-slate-50/70 p-2 space-y-1.5',
        isDragging && 'opacity-40 shadow-lg'
      )}
    >
      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold text-slate-600 hover:bg-slate-200/70 cursor-grab active:cursor-grabbing"
        >
          <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
          <span>第 {rowIndex + 1} 行</span>
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={rowIndex === 0}
            aria-label={`上移第 ${rowIndex + 1} 行`}
            onClick={() => onMoveRow(rowIndex, rowIndex - 1)}
            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <ArrowUp className="h-3 w-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={rowIndex === totalRows - 1}
            aria-label={`下移第 ${rowIndex + 1} 行`}
            onClick={() => onMoveRow(rowIndex, rowIndex + 1)}
            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <ArrowDown className="h-3 w-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`删除第 ${rowIndex + 1} 行`}
            onClick={() => onDeleteRow(row.id)}
            className="rounded border border-red-200 bg-white px-1.5 py-0.5 text-red-600 hover:bg-red-50 cursor-pointer"
          >
            删行
          </button>
        </div>
      </div>

      <div
        ref={setDropRef}
        className={cn(
          'grid grid-cols-12 gap-2 rounded-md p-1 transition-colors min-h-[60px]',
          isOver && 'bg-blue-100/60 ring-2 ring-dashed ring-brand-700'
        )}
      >
        <SortableContext
          items={row.blocks.map((b) => b.id)}
          strategy={horizontalListSortingStrategy}
        >
          {row.blocks.map((block) => (
            <SortableBlockCard
              key={block.id}
              rowId={row.id}
              block={block}
              selected={selectedBlockId === block.id}
              sampleIssue={sampleIssue}
              onSelect={() => onSelectBlock(block.id)}
            />
          ))}
        </SortableContext>
      </div>
    </div>
  );
}

function NewRowDropzone() {
  const { setNodeRef, isOver } = useDroppable({
    id: 'canvas:new-row',
    data: { type: 'new-row' },
  });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'rounded-lg border-2 border-dashed px-4 py-4 text-center text-xs font-medium transition-colors',
        isOver
          ? 'border-brand-700 bg-brand-50 text-brand-900'
          : 'border-slate-300 bg-slate-50/50 text-slate-500'
      )}
    >
      + 将左侧字段、图片或画布区块拖拽到此处新建一行
    </div>
  );
}

export function TemplateDesigner({
  enabled,
  layout,
  scopedCustomFields,
  sampleIssue,
  onToggleEnabled,
  onChangeLayout,
  onSavePreset,
  onPreviewLayout,
}: TemplateDesignerProps) {
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveDragMeta | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const sensors = useWorkbenchDndSensors();
  const paletteGroups = useMemo(
    () => buildPaletteGroups(scopedCustomFields),
    [scopedCustomFields]
  );

  const selectedLoc = useMemo(
    () => (selectedBlockId ? findBlockLocation(layout, selectedBlockId) : null),
    [layout, selectedBlockId]
  );

  const handleStarter = (key: StarterPresetKey) => {
    const next = buildStarterLayout(key, scopedCustomFields);
    setSelectedBlockId(null);
    onChangeLayout(next, true);
    notify.info(`已应用起步版式「${next.name}」`);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `report-template-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify.success('已导出模板 JSON 文件');
  };

  const handleImportJsonFile = async (file: File) => {
    try {
      const parsed = validateTemplateLayoutJson(await file.text());
      setSelectedBlockId(null);
      onChangeLayout(parsed, true);
      setImportModalOpen(false);
      notify.success(`已导入设计器模板「${parsed.name || '未命名'}」`);
    } catch (err) {
      notify.error('模板 JSON 导入失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDragStart = (ev: DragStartEvent) => {
    const data = ev.active.data.current as ActiveDragMeta | undefined;
    if (data) setActiveDrag(data);
  };

  const handleDragEnd = (ev: DragEndEvent) => {
    const meta = ev.active.data.current as ActiveDragMeta | undefined;
    const over = ev.over;
    setActiveDrag(null);
    if (!meta || !over) return;

    const overId = String(over.id);
    const overData = over.data.current as
      | { type?: string; rowId?: string; rowIndex?: number; block?: TemplateBlock }
      | undefined;

    // 1. Row drag reorder
    if (meta.type === 'row') {
      const fromIdx = layout.cardRows.findIndex((r) => r.id === meta.rowId);
      let targetRowId = overData?.rowId;
      if (!targetRowId && overId.startsWith('row-drop:')) {
        targetRowId = overId.slice('row-drop:'.length);
      }
      if (!targetRowId) {
        const directRow = layout.cardRows.find((r) => r.id === overId);
        if (directRow) targetRowId = directRow.id;
      }
      if (targetRowId) {
        const toIdx = layout.cardRows.findIndex((r) => r.id === targetRowId);
        if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
          onChangeLayout(reorderRows(layout, fromIdx, toIdx), true);
        }
      }
      return;
    }

    // 2. Palette item drop
    if (meta.type === 'palette') {
      const created = makeBlock(meta.item);
      if (overId === 'canvas:new-row') {
        onChangeLayout(insertNewRowWithBlock(layout, created), true);
        setSelectedBlockId(created.id);
        return;
      }
      if (overData?.type === 'block' && overData.rowId) {
        const targetRow = layout.cardRows.find((r) => r.id === overData.rowId);
        const bIdx = targetRow?.blocks.findIndex((b) => b.id === overId) ?? -1;
        onChangeLayout(
          appendBlockToRow(layout, overData.rowId, created, bIdx >= 0 ? bIdx : undefined),
          true
        );
        setSelectedBlockId(created.id);
        return;
      }
      const targetRowId =
        overData?.rowId ||
        (overId.startsWith('row-drop:') ? overId.slice('row-drop:'.length) : undefined) ||
        layout.cardRows.find((r) => r.id === overId)?.id;
      if (targetRowId) {
        onChangeLayout(appendBlockToRow(layout, targetRowId, created), true);
        setSelectedBlockId(created.id);
      }
      return;
    }

    // 3. Canvas block drag (same-row reorder, cross-row move, or new-row)
    if (meta.type === 'block') {
      if (overId === 'canvas:new-row') {
        onChangeLayout(moveBlockToNewRow(layout, meta.block.id), true);
        setSelectedBlockId(meta.block.id);
        return;
      }
      if (overData?.type === 'block' && overData.rowId) {
        if (overId === meta.block.id) return;
        const targetRow = layout.cardRows.find((r) => r.id === overData.rowId);
        const targetIdx = targetRow?.blocks.findIndex((b) => b.id === overId) ?? -1;
        if (targetIdx >= 0) {
          onChangeLayout(moveBlockToRow(layout, meta.block.id, overData.rowId, targetIdx), true);
          setSelectedBlockId(meta.block.id);
        }
        return;
      }
      const targetRowId =
        overData?.rowId ||
        (overId.startsWith('row-drop:') ? overId.slice('row-drop:'.length) : undefined) ||
        layout.cardRows.find((r) => r.id === overId)?.id;
      if (targetRowId && targetRowId !== meta.rowId) {
        onChangeLayout(moveBlockToRow(layout, meta.block.id, targetRowId), true);
        setSelectedBlockId(meta.block.id);
      }
    }
  };

  const patchPage = (patch: Partial<TemplateLayout['page']>) => {
    onChangeLayout({ ...layout, page: { ...layout.page, ...patch } }, true);
  };

  const patchCardHeader = (patch: Partial<TemplateLayout['cardHeader']>) => {
    onChangeLayout({ ...layout, cardHeader: { ...layout.cardHeader, ...patch } }, true);
  };

  return (
    <div className="space-y-2.5">
      {/* Top Designer Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 rounded-full border border-brand-100 bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-900 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => onToggleEnabled(e.target.checked)}
            />
            <span>启用设计器模板驱动 PDF &amp; Word</span>
          </label>
          <span className="text-xs text-slate-500">起步版式:</span>
          <Button variant="outline" size="xs" onClick={() => handleStarter('standard')}>
            标准双图对比
          </Button>
          <Button variant="outline" size="xs" onClick={() => handleStarter('compact')}>
            紧凑三列卡片
          </Button>
          <Button variant="outline" size="xs" onClick={() => handleStarter('checklist')}>
            一题一页检查单
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              const blk = makeBlock({
                kind: 'text',
                label: '备注',
                colSpan: 12,
                staticText: '说明文本 / Remarks',
              });
              onChangeLayout(insertNewRowWithBlock(layout, blk), true);
              setSelectedBlockId(blk.id);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            加一行
          </Button>
          <Button variant="outline" size="xs" onClick={() => setImportModalOpen(true)}>
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            导入 JSON
          </Button>
          <Button variant="outline" size="xs" onClick={handleExportJson}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            导出 JSON
          </Button>
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              onToggleEnabled(true);
              onSavePreset();
            }}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            保存为方案
          </Button>
          <Button
            variant="apply"
            size="xs"
            onClick={() => {
              onToggleEnabled(true);
              onPreviewLayout();
            }}
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            立即排版预览 →
          </Button>
        </div>
      </div>

      {/* Page Settings Bar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={layout.page.showCover}
            onChange={(e) => patchPage({ showCover: e.target.checked })}
          />
          <span>封面页</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={layout.page.showCoverSignature}
            onChange={(e) => patchPage({ showCoverSignature: e.target.checked })}
          />
          <span>封面签字栏</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={layout.page.showSummary}
            onChange={(e) => patchPage({ showSummary: e.target.checked })}
          />
          <span>统计汇总页</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={layout.cardHeader.show}
            onChange={(e) => patchCardHeader({ show: e.target.checked })}
          />
          <span>卡片标题栏</span>
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={layout.cardHeader.showBadges}
            onChange={(e) => patchCardHeader({ showBadges: e.target.checked })}
          />
          <span>状态徽章</span>
        </label>

        <label className="inline-flex items-center gap-1.5">
          <span className="text-slate-500">明细分页</span>
          <select
            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs"
            value={layout.page.cardPageMode}
            onChange={(e) =>
              patchPage({ cardPageMode: e.target.value as 'flow' | 'one-per-page' })
            }
          >
            <option value="flow">流式连续排布</option>
            <option value="one-per-page">一题一页 (独立检查单)</option>
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5">
          <span className="text-slate-500">纸张方向</span>
          <select
            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs"
            value={layout.page.orientation}
            onChange={(e) =>
              patchPage({ orientation: e.target.value as 'portrait' | 'landscape' })
            }
          >
            <option value="portrait">A4 纵向</option>
            <option value="landscape">A4 横向</option>
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5">
          <span className="text-slate-500">主题色</span>
          <input
            type="color"
            className="h-6 w-8 rounded border border-slate-300 cursor-pointer"
            value={layout.page.accentColor || '#1b365d'}
            onChange={(e) => patchPage({ accentColor: e.target.value })}
          />
        </label>
      </div>

      {/* 3-Column Studio with dnd-kit */}
      <DndContext
        sensors={sensors}
        collisionDetection={hybridCollisionDetection}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="grid gap-3 lg:grid-cols-[235px_1fr_255px] items-start">
          {/* Left Palette */}
          <aside className="rounded-xl border border-slate-200 bg-white p-3 space-y-3 max-h-[680px] overflow-y-auto">
            <div className="text-xs font-bold text-slate-800 border-b border-slate-100 pb-1.5">
              字段与组件库 (拖拽或点 +)
            </div>
            {paletteGroups.map((grp) => (
              <div key={grp.title} className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  {grp.title}
                </div>
                {grp.items.length === 0 ? (
                  <div className="text-[11.5px] text-slate-400">无启用字段</div>
                ) : (
                  <div className="space-y-1">
                    {grp.items.map((item) => (
                      <PaletteDraggableItem
                        key={item.id}
                        item={item}
                        onQuickAdd={() => {
                          const blk = makeBlock(item);
                          onChangeLayout(insertNewRowWithBlock(layout, blk), true);
                          setSelectedBlockId(blk.id);
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </aside>

          {/* Center 12-Col Grid Canvas */}
          <section className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 min-h-[540px]">
            <div className="text-xs font-bold text-slate-800 border-b border-slate-100 pb-1.5">
              单条问题卡片排版画布 (12列网格 · 支持鼠标/触屏/键盘跨行与换序拖拽)
            </div>

            {layout.cardHeader.show ? (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-white text-xs"
                style={{ backgroundColor: layout.page.accentColor || '#1b365d' }}
              >
                <div>
                  <strong>#{sampleIssue ? sampleIssue.id : '934'}</strong>{' '}
                  {sampleIssue ? sampleIssue.subject : '示例问题标题 / Sample Issue Subject'}
                </div>
                {layout.cardHeader.showBadges ? (
                  <div className="flex items-center gap-1">
                    <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10.5px]">
                      {sampleIssue?.tracker || 'Finding'}
                    </span>
                    <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10.5px]">
                      {sampleIssue?.priority || 'D'}
                    </span>
                    <span className="rounded bg-emerald-400/30 px-1.5 py-0.5 text-[10.5px]">
                      {sampleIssue?.status || 'Closed'}
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}

            <SortableContext
              items={layout.cardRows.map((r) => r.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-2">
                {layout.cardRows.map((row, rIdx) => (
                  <SortableCanvasRow
                    key={row.id}
                    row={row}
                    rowIndex={rIdx}
                    totalRows={layout.cardRows.length}
                    selectedBlockId={selectedBlockId}
                    sampleIssue={sampleIssue}
                    onSelectBlock={setSelectedBlockId}
                    onMoveRow={(from, to) => onChangeLayout(reorderRows(layout, from, to), true)}
                    onDeleteRow={(rowId) => {
                      if (selectedLoc?.row.id === rowId) setSelectedBlockId(null);
                      onChangeLayout(removeRow(layout, rowId), true);
                    }}
                  />
                ))}
              </div>
            </SortableContext>

            <NewRowDropzone />
          </section>

          {/* Right Block Inspector */}
          <aside className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
            {!selectedLoc ? (
              <>
                <div className="text-xs font-bold text-slate-800 border-b border-slate-100 pb-1.5">
                  区块属性
                </div>
                <p className="m-0 text-xs leading-relaxed text-slate-500">
                  点击画布中任意字段或图片块即可编辑其宽度、标签、对齐、字体与背景色；也可直接拖拽调整位置。
                </p>
              </>
            ) : (
              <>
                <div className="text-xs font-bold text-slate-800 border-b border-slate-100 pb-1.5">
                  区块属性 ({selectedLoc.block.kind})
                </div>

                <div>
                  <label htmlFor="inspLabel" className="eng-label">
                    显示标题
                  </label>
                  <input
                    id="inspLabel"
                    type="text"
                    className="eng-input"
                    value={selectedLoc.block.label || ''}
                    onChange={(e) =>
                      onChangeLayout(
                        updateBlockProps(layout, selectedLoc.block.id, { label: e.target.value }),
                        true
                      )
                    }
                  />
                </div>

                {selectedLoc.block.kind === 'field' || selectedLoc.block.kind === 'text' ? (
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedLoc.block.showLabel !== false}
                      onChange={(e) =>
                        onChangeLayout(
                          updateBlockProps(layout, selectedLoc.block.id, {
                            showLabel: e.target.checked,
                          }),
                          true
                        )
                      }
                    />
                    <span>显示标签标题</span>
                  </label>
                ) : null}

                <div>
                  <label htmlFor="inspSpan" className="eng-label">
                    列宽占比 (12栅格)
                  </label>
                  <select
                    id="inspSpan"
                    className="eng-input"
                    value={String(selectedLoc.block.colSpan)}
                    onChange={(e) =>
                      onChangeLayout(
                        updateBlockProps(layout, selectedLoc.block.id, {
                          colSpan: Number(e.target.value),
                        }),
                        true
                      )
                    }
                  >
                    <option value="3">3/12 (25% · 4列)</option>
                    <option value="4">4/12 (33% · 3列)</option>
                    <option value="6">6/12 (50% · 2列)</option>
                    <option value="8">8/12 (67% · 2/3)</option>
                    <option value="9">9/12 (75% · 3/4)</option>
                    <option value="12">12/12 (100% · 整行)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="inspAlign" className="eng-label">
                      对齐
                    </label>
                    <select
                      id="inspAlign"
                      className="eng-input"
                      value={selectedLoc.block.align || 'left'}
                      onChange={(e) =>
                        onChangeLayout(
                          updateBlockProps(layout, selectedLoc.block.id, {
                            align: e.target.value as 'left' | 'center' | 'right',
                          }),
                          true
                        )
                      }
                    >
                      <option value="left">左对齐</option>
                      <option value="center">居中</option>
                      <option value="right">右对齐</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="inspSize" className="eng-label">
                      字号
                    </label>
                    <select
                      id="inspSize"
                      className="eng-input"
                      value={selectedLoc.block.fontSize || 'md'}
                      onChange={(e) =>
                        onChangeLayout(
                          updateBlockProps(layout, selectedLoc.block.id, {
                            fontSize: e.target.value as 'sm' | 'md' | 'lg',
                          }),
                          true
                        )
                      }
                    >
                      <option value="sm">小号</option>
                      <option value="md">标准</option>
                      <option value="lg">大号</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 items-end">
                  <div>
                    <label htmlFor="inspBg" className="eng-label">
                      背景色
                    </label>
                    <input
                      id="inspBg"
                      type="color"
                      className="h-8 w-full rounded border border-slate-300 cursor-pointer"
                      value={selectedLoc.block.bgColor || '#ffffff'}
                      onChange={(e) =>
                        onChangeLayout(
                          updateBlockProps(layout, selectedLoc.block.id, {
                            bgColor: e.target.value,
                          }),
                          true
                        )
                      }
                    />
                  </div>
                  <label className="flex items-center gap-1.5 pb-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedLoc.block.bold)}
                      onChange={(e) =>
                        onChangeLayout(
                          updateBlockProps(layout, selectedLoc.block.id, { bold: e.target.checked }),
                          true
                        )
                      }
                    />
                    <span>文本加粗</span>
                  </label>
                </div>

                {selectedLoc.block.kind === 'image' ? (
                  <div>
                    <label htmlFor="inspImgHeight" className="eng-label">
                      图片框高度 (px)
                    </label>
                    <input
                      id="inspImgHeight"
                      type="number"
                      min={80}
                      max={480}
                      step={10}
                      className="eng-input"
                      value={selectedLoc.block.imageHeightPx || 190}
                      onChange={(e) =>
                        onChangeLayout(
                          updateBlockProps(layout, selectedLoc.block.id, {
                            imageHeightPx: Number(e.target.value) || 190,
                          }),
                          true
                        )
                      }
                    />
                  </div>
                ) : null}

                {selectedLoc.block.kind === 'text' ? (
                  <div>
                    <label htmlFor="inspStaticText" className="eng-label">
                      静态文本内容
                    </label>
                    <textarea
                      id="inspStaticText"
                      rows={3}
                      className="eng-input"
                      value={selectedLoc.block.staticText || ''}
                      onChange={(e) =>
                        onChangeLayout(
                          updateBlockProps(layout, selectedLoc.block.id, {
                            staticText: e.target.value,
                          }),
                          true
                        )
                      }
                    />
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={selectedLoc.bIdx === 0}
                    onClick={() =>
                      onChangeLayout(moveBlockByOffset(layout, selectedLoc.block.id, -1), true)
                    }
                  >
                    <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                    左移
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={selectedLoc.bIdx === selectedLoc.row.blocks.length - 1}
                    onClick={() =>
                      onChangeLayout(moveBlockByOffset(layout, selectedLoc.block.id, 1), true)
                    }
                  >
                    右移
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="danger-outline"
                    size="xs"
                    onClick={() => {
                      const { layout: next } = removeBlockFromLayout(layout, selectedLoc.block.id);
                      setSelectedBlockId(null);
                      onChangeLayout(next, true);
                    }}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    删除
                  </Button>
                </div>
              </>
            )}
          </aside>
        </div>

        <DragOverlay>
          {activeDrag ? (
            <div className="rounded-lg border-2 border-brand-700 bg-white/95 px-3 py-2 text-xs font-semibold text-brand-900 shadow-xl">
              {activeDrag.type === 'palette'
                ? activeDrag.item.label
                : activeDrag.type === 'block'
                  ? activeDrag.block.label || activeDrag.block.fieldKey || activeDrag.block.kind
                  : `移动第 ${activeDrag.rowIndex + 1} 行`}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      <ModalDialog
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="导入设计器模板 JSON"
        size="sm"
      >
        <JsonDropzone
          label="拖放设计器模板 JSON 文件到此处，或点击选择"
          hint="兼容本设计器导出的 version: 1 模板布局文件"
          onJsonFile={handleImportJsonFile}
          onError={(msg) => notify.error('无法导入文件', msg)}
        />
      </ModalDialog>
    </div>
  );
}
