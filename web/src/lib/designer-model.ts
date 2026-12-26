import type {
  CustomFieldDef,
  PreviewIssue,
  TemplateBlock,
  TemplateBlockKind,
  TemplateLayout,
  TemplateRow,
} from './types';

export interface PaletteItemSpec {
  id: string;
  kind: TemplateBlockKind;
  fieldKey?: string;
  label: string;
  colSpan: number;
  imageHeightPx?: number;
  staticText?: string;
}

export const STANDARD_FIELDS = [
  { key: 'subject', label: '主题 / Subject', defaultSpan: 12 },
  { key: 'description', label: '详细说明 / Description', defaultSpan: 12 },
  { key: 'project', label: '项目 / Project', defaultSpan: 4 },
  { key: 'tracker', label: '类型 / Tracker', defaultSpan: 4 },
  { key: 'status', label: '状态 / Status', defaultSpan: 4 },
  { key: 'priority', label: '优先级 / Priority', defaultSpan: 4 },
  { key: 'assignedTo', label: '责任人 / Assignee', defaultSpan: 4 },
  { key: 'author', label: '提出人 / Author', defaultSpan: 4 },
  { key: 'startDate', label: '发现日期 / Start', defaultSpan: 4 },
  { key: 'dueDate', label: '整改期限 / Due', defaultSpan: 4 },
  { key: 'closedOn', label: '关闭时间 / Closed', defaultSpan: 4 },
  { key: 'doneRatio', label: '完成度 / Done%', defaultSpan: 4 },
  { key: 'id', label: '编号 / ID', defaultSpan: 3 },
] as const;

export const SPECIAL_BLOCKS: Array<{
  kind: TemplateBlockKind;
  label: string;
  defaultSpan: number;
  staticText?: string;
}> = [
  { kind: 'journals', label: '历史处理记录 / Journals', defaultSpan: 12 },
  { kind: 'nonImageFiles', label: '非图片附件 / Files', defaultSpan: 12 },
  { kind: 'text', label: '自定义文本 / Static Text', defaultSpan: 12, staticText: '备注说明 / Remarks: ' },
  { kind: 'signature', label: '验收签字栏 / Sign-Off', defaultSpan: 12 },
];

let seq = 1;
export function createDesignerUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${seq++}`;
}

export function makeBlock(
  spec: Partial<TemplateBlock> & { kind: TemplateBlockKind }
): TemplateBlock {
  return {
    id: createDesignerUid('blk'),
    kind: spec.kind,
    fieldKey: spec.fieldKey,
    label: spec.label,
    showLabel: spec.showLabel !== undefined ? spec.showLabel : true,
    colSpan: spec.colSpan || 4,
    align: spec.align || 'left',
    fontSize: spec.fontSize || 'md',
    bold: Boolean(spec.bold),
    bgColor: spec.bgColor || '#ffffff',
    imageHeightPx: spec.imageHeightPx || 190,
    staticText: spec.staticText || '',
  };
}

export function buildPaletteGroups(scopedCustomFields: CustomFieldDef[]): Array<{
  title: string;
  items: PaletteItemSpec[];
}> {
  const nonAttCfs = scopedCustomFields.filter((cf) => cf.field_format !== 'attachment');
  const attCfs = scopedCustomFields.filter((cf) => cf.field_format === 'attachment');

  return [
    {
      title: '标准字段',
      items: STANDARD_FIELDS.map((f) => ({
        id: `palette:field:${f.key}`,
        kind: 'field',
        fieldKey: f.key,
        label: f.label,
        colSpan: f.defaultSpan,
      })),
    },
    {
      title: '自定义属性',
      items: nonAttCfs.map((cf) => ({
        id: `palette:cf:${cf.id}`,
        kind: 'field',
        fieldKey: `cf_${cf.id}`,
        label: cf.name,
        colSpan: 4,
      })),
    },
    {
      title: '图片槽位',
      items: [
        ...attCfs.map((cf) => ({
          id: `palette:img:${cf.id}`,
          kind: 'image' as const,
          fieldKey: `cf_${cf.id}`,
          label: cf.name,
          colSpan: 6,
          imageHeightPx: 190,
        })),
        {
          id: 'palette:img:__attachments',
          kind: 'image',
          fieldKey: '__attachments',
          label: '其他附件图 / Attachments',
          colSpan: 12,
          imageHeightPx: 190,
        },
      ],
    },
    {
      title: '功能区块',
      items: SPECIAL_BLOCKS.map((b) => ({
        id: `palette:special:${b.kind}`,
        kind: b.kind,
        label: b.label,
        colSpan: b.defaultSpan,
        staticText: b.staticText,
      })),
    },
  ];
}

export type StarterPresetKey = 'standard' | 'compact' | 'checklist';

export function buildStarterLayout(
  presetKey: StarterPresetKey,
  scopedCustomFields: CustomFieldDef[] = []
): TemplateLayout {
  const nonAtt = scopedCustomFields.filter((cf) => cf.field_format !== 'attachment');
  const att = scopedCustomFields.filter((cf) => cf.field_format === 'attachment');
  const rows: TemplateRow[] = [];

  if (presetKey === 'compact') {
    rows.push({
      id: createDesignerUid('row'),
      blocks: [
        makeBlock({ kind: 'field', fieldKey: 'project', label: '项目 / Project', colSpan: 4 }),
        makeBlock({ kind: 'field', fieldKey: 'assignedTo', label: '责任人 / Assignee', colSpan: 4 }),
        makeBlock({ kind: 'field', fieldKey: 'dueDate', label: '整改期限 / Due', colSpan: 4 }),
      ],
    });
  } else {
    rows.push({
      id: createDesignerUid('row'),
      blocks: [
        makeBlock({ kind: 'field', fieldKey: 'project', label: '项目 / Project', colSpan: 4 }),
        makeBlock({ kind: 'field', fieldKey: 'assignedTo', label: '责任人 / Assignee', colSpan: 4 }),
        makeBlock({ kind: 'field', fieldKey: 'author', label: '提出人 / Author', colSpan: 4 }),
      ],
    });
    rows.push({
      id: createDesignerUid('row'),
      blocks: [
        makeBlock({ kind: 'field', fieldKey: 'startDate', label: '发现日期 / Start', colSpan: 4 }),
        makeBlock({ kind: 'field', fieldKey: 'dueDate', label: '整改期限 / Due', colSpan: 4 }),
        makeBlock({ kind: 'field', fieldKey: 'closedOn', label: '关闭时间 / Closed', colSpan: 4 }),
      ],
    });
  }

  const cfPerRow = presetKey === 'checklist' ? 2 : 3;
  const cfSpan = Math.floor(12 / cfPerRow);
  for (let i = 0; i < nonAtt.length; i += cfPerRow) {
    const slice = nonAtt.slice(i, i + cfPerRow);
    rows.push({
      id: createDesignerUid('row'),
      blocks: slice.map((cf) =>
        makeBlock({
          kind: 'field',
          fieldKey: `cf_${cf.id}`,
          label: cf.name,
          colSpan: slice.length === 1 ? 12 : cfSpan,
        })
      ),
    });
  }

  rows.push({
    id: createDesignerUid('row'),
    blocks: [
      makeBlock({
        kind: 'field',
        fieldKey: 'description',
        label: '详细说明 / Description',
        colSpan: 12,
        bgColor: '#f8fafc',
      }),
    ],
  });

  const imgHeight = presetKey === 'compact' ? 150 : presetKey === 'checklist' ? 230 : 190;
  if (att.length > 0) {
    for (let i = 0; i < att.length; i += 2) {
      const pair = att.slice(i, i + 2);
      rows.push({
        id: createDesignerUid('row'),
        blocks: pair.map((cf) =>
          makeBlock({
            kind: 'image',
            fieldKey: `cf_${cf.id}`,
            label: cf.name,
            colSpan: pair.length === 1 ? 12 : 6,
            imageHeightPx: imgHeight,
          })
        ),
      });
    }
  } else {
    rows.push({
      id: createDesignerUid('row'),
      blocks: [
        makeBlock({
          kind: 'image',
          fieldKey: '__attachments',
          label: '现场照片 / Attachments',
          colSpan: 12,
          imageHeightPx: imgHeight,
        }),
      ],
    });
  }

  if (presetKey === 'checklist') {
    rows.push({
      id: createDesignerUid('row'),
      blocks: [makeBlock({ kind: 'journals', label: '处理记录 / History & Journals', colSpan: 12 })],
    });
    rows.push({
      id: createDesignerUid('row'),
      blocks: [
        makeBlock({
          kind: 'signature',
          label: '现场验收签字 / Inspection Sign-Off',
          colSpan: 12,
          bgColor: '#f8fafc',
        }),
      ],
    });
  }

  return {
    version: 1,
    name:
      presetKey === 'compact'
        ? '紧凑三列卡片'
        : presetKey === 'checklist'
          ? '一题一页检查单'
          : '标准双图对比',
    page: {
      orientation: 'portrait',
      showCover: true,
      showCoverSignature: true,
      showSummary: presetKey !== 'checklist',
      cardPageMode: presetKey === 'checklist' ? 'one-per-page' : 'flow',
      accentColor: '#1b365d',
    },
    cardHeader: { show: true, showBadges: true },
    cardRows: rows,
  };
}

export function findBlockLocation(
  layout: TemplateLayout,
  blockId: string
): { row: TemplateRow; rIdx: number; block: TemplateBlock; bIdx: number } | null {
  for (let rIdx = 0; rIdx < layout.cardRows.length; rIdx++) {
    const row = layout.cardRows[rIdx];
    const bIdx = row.blocks.findIndex((b) => b.id === blockId);
    if (bIdx >= 0) {
      return { row, rIdx, block: row.blocks[bIdx], bIdx };
    }
  }
  return null;
}

function rebalanceRowWithBlock(blocks: TemplateBlock[], incoming: TemplateBlock, insertAt?: number): TemplateBlock[] {
  const nextBlock = { ...incoming };
  const cloned = blocks.map((b) => ({ ...b }));
  const sum = cloned.reduce((acc, b) => acc + b.colSpan, 0);

  if (sum + nextBlock.colSpan > 12) {
    if (sum < 12) {
      nextBlock.colSpan = Math.max(2, 12 - sum);
    } else {
      const count = cloned.length + 1;
      const evenSpan = Math.max(2, Math.floor(12 / count));
      cloned.forEach((b) => {
        b.colSpan = evenSpan;
      });
      nextBlock.colSpan = Math.max(2, 12 - evenSpan * cloned.length);
    }
  }

  if (typeof insertAt === 'number' && insertAt >= 0 && insertAt <= cloned.length) {
    cloned.splice(insertAt, 0, nextBlock);
  } else {
    cloned.push(nextBlock);
  }
  return cloned;
}

export function appendBlockToRow(
  layout: TemplateLayout,
  rowId: string,
  block: TemplateBlock,
  insertAt?: number
): TemplateLayout {
  return {
    ...layout,
    cardRows: layout.cardRows.map((row) =>
      row.id === rowId
        ? { ...row, blocks: rebalanceRowWithBlock(row.blocks, block, insertAt) }
        : row
    ),
  };
}

export function insertNewRowWithBlock(
  layout: TemplateLayout,
  block: TemplateBlock,
  atIndex?: number
): TemplateLayout {
  const newRow: TemplateRow = {
    id: createDesignerUid('row'),
    blocks: [{ ...block, colSpan: Math.min(12, block.colSpan || 12) }],
  };
  const nextRows = [...layout.cardRows];
  if (typeof atIndex === 'number' && atIndex >= 0 && atIndex <= nextRows.length) {
    nextRows.splice(atIndex, 0, newRow);
  } else {
    nextRows.push(newRow);
  }
  return { ...layout, cardRows: nextRows };
}

export function removeBlockFromLayout(
  layout: TemplateLayout,
  blockId: string
): { layout: TemplateLayout; removed: TemplateBlock | null } {
  let removed: TemplateBlock | null = null;
  const nextRows: TemplateRow[] = [];

  for (const row of layout.cardRows) {
    const idx = row.blocks.findIndex((b) => b.id === blockId);
    if (idx >= 0) {
      removed = row.blocks[idx];
      const remaining = row.blocks.filter((b) => b.id !== blockId);
      if (remaining.length > 0) {
        nextRows.push({ ...row, blocks: remaining });
      }
    } else {
      nextRows.push(row);
    }
  }

  return { layout: { ...layout, cardRows: nextRows }, removed };
}

export function moveBlockToRow(
  layout: TemplateLayout,
  blockId: string,
  targetRowId: string,
  targetIndex?: number
): TemplateLayout {
  const loc = findBlockLocation(layout, blockId);
  if (!loc) return layout;

  // Same-row reorder
  if (loc.row.id === targetRowId) {
    if (typeof targetIndex !== 'number' || targetIndex === loc.bIdx) return layout;
    return {
      ...layout,
      cardRows: layout.cardRows.map((r) => {
        if (r.id !== targetRowId) return r;
        const blocks = [...r.blocks];
        const [item] = blocks.splice(loc.bIdx, 1);
        const clamped = Math.max(0, Math.min(targetIndex, blocks.length));
        blocks.splice(clamped, 0, item);
        return { ...r, blocks };
      }),
    };
  }

  // Cross-row move
  const { layout: stripped, removed } = removeBlockFromLayout(layout, blockId);
  if (!removed) return layout;
  return appendBlockToRow(stripped, targetRowId, removed, targetIndex);
}

export function moveBlockToNewRow(layout: TemplateLayout, blockId: string): TemplateLayout {
  const { layout: stripped, removed } = removeBlockFromLayout(layout, blockId);
  if (!removed) return layout;
  return insertNewRowWithBlock(stripped, removed);
}

export function reorderRows(layout: TemplateLayout, fromIndex: number, toIndex: number): TemplateLayout {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= layout.cardRows.length ||
    toIndex >= layout.cardRows.length ||
    fromIndex === toIndex
  ) {
    return layout;
  }
  const nextRows = [...layout.cardRows];
  const [moved] = nextRows.splice(fromIndex, 1);
  nextRows.splice(toIndex, 0, moved);
  return { ...layout, cardRows: nextRows };
}

export function removeRow(layout: TemplateLayout, rowId: string): TemplateLayout {
  return {
    ...layout,
    cardRows: layout.cardRows.filter((r) => r.id !== rowId),
  };
}

export function moveBlockByOffset(
  layout: TemplateLayout,
  blockId: string,
  delta: -1 | 1
): TemplateLayout {
  const loc = findBlockLocation(layout, blockId);
  if (!loc) return layout;
  const nextIdx = loc.bIdx + delta;
  if (nextIdx < 0 || nextIdx >= loc.row.blocks.length) return layout;
  return moveBlockToRow(layout, blockId, loc.row.id, nextIdx);
}

export function updateBlockProps(
  layout: TemplateLayout,
  blockId: string,
  patch: Partial<TemplateBlock>
): TemplateLayout {
  return {
    ...layout,
    cardRows: layout.cardRows.map((row) => ({
      ...row,
      blocks: row.blocks.map((block) =>
        block.id === blockId ? { ...block, ...patch } : block
      ),
    })),
  };
}

export function validateTemplateLayoutJson(rawText: string): TemplateLayout {
  const parsed = JSON.parse(rawText) as Partial<TemplateLayout> | null;
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.cardRows)) {
    throw new Error('无效的模板 JSON 格式（必须包含 version: 1 与 cardRows 数组）');
  }
  return {
    version: 1,
    name: parsed.name || '导入模板',
    page: {
      orientation: parsed.page?.orientation === 'landscape' ? 'landscape' : 'portrait',
      showCover: parsed.page?.showCover !== false,
      showCoverSignature: parsed.page?.showCoverSignature !== false,
      showSummary: parsed.page?.showSummary !== false,
      cardPageMode: parsed.page?.cardPageMode === 'one-per-page' ? 'one-per-page' : 'flow',
      accentColor: parsed.page?.accentColor || '#1b365d',
    },
    cardHeader: {
      show: parsed.cardHeader?.show !== false,
      showBadges: parsed.cardHeader?.showBadges !== false,
    },
    cardRows: parsed.cardRows,
  };
}

export function getSampleValueText(block: TemplateBlock, sample: PreviewIssue | null): string {
  if (block.kind === 'image') return '[图片预览区域]';
  if (block.kind === 'journals') return '[时间线变更与历史备注]';
  if (block.kind === 'nonImageFiles') return '[PDF/Excel 等非图片附件]';
  if (block.kind === 'signature') return '检查人 / 复核人 / 批准签字栏';
  if (block.kind === 'text') return block.staticText || '自定义静态文本';
  if (!sample) return `示例值 (${block.fieldKey})`;

  const key = block.fieldKey || '';
  if (key === 'id') return `#${sample.id}`;
  if (key === 'project') return sample.project || '-';
  if (key === 'tracker') return sample.tracker || '-';
  if (key === 'status') return sample.status || '-';
  if (key === 'priority') return sample.priority || '-';
  if (key === 'subject') return sample.subject || '-';
  if (key === 'assignedTo') return sample.assignedTo || '-';
  if (key === 'startDate') return sample.startDate || '-';
  if (key === 'dueDate') return sample.dueDate || '-';
  if (key.startsWith('cf_')) return sample.customFields?.[key] || '(空)';
  return `(${key})`;
}
