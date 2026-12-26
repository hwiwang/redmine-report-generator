import { describe, expect, it } from 'vitest';
import {
  appendBlockToRow,
  buildStarterLayout,
  findBlockLocation,
  insertNewRowWithBlock,
  makeBlock,
  moveBlockByOffset,
  moveBlockToRow,
  removeBlockFromLayout,
  reorderRows,
  validateTemplateLayoutJson,
} from './designer-model';
import type { CustomFieldDef } from './types';

const SAMPLE_CFS: CustomFieldDef[] = [
  { id: 10, name: 'Unit', field_format: 'list' },
  { id: 11, name: 'Discipline', field_format: 'list' },
  { id: 20, name: 'As-found', field_format: 'attachment' },
  { id: 21, name: 'After-rectified', field_format: 'attachment' },
];

describe('designer-model pure layout operations', () => {
  it('builds standard, compact, and checklist starter layouts with version 1 schema', () => {
    const standard = buildStarterLayout('standard', SAMPLE_CFS);
    const compact = buildStarterLayout('compact', SAMPLE_CFS);
    const checklist = buildStarterLayout('checklist', SAMPLE_CFS);

    expect(standard.version).toBe(1);
    expect(standard.page.cardPageMode).toBe('flow');
    expect(compact.cardRows.length).toBeLessThan(standard.cardRows.length);
    expect(checklist.page.cardPageMode).toBe('one-per-page');
    expect(checklist.page.showSummary).toBe(false);
    expect(checklist.cardRows.some((r) => r.blocks.some((b) => b.kind === 'signature'))).toBe(true);
  });

  it('rebalances 12-column spans when appending blocks into a full row', () => {
    const layout = buildStarterLayout('compact', []);
    const firstRowId = layout.cardRows[0].id;
    expect(layout.cardRows[0].blocks).toHaveLength(3); // 4 + 4 + 4 = 12

    const extra = makeBlock({ kind: 'field', fieldKey: 'priority', label: 'Priority', colSpan: 4 });
    const next = appendBlockToRow(layout, firstRowId, extra);

    const blocks = next.cardRows[0].blocks;
    expect(blocks).toHaveLength(4);
    const totalSpan = blocks.reduce((acc, b) => acc + b.colSpan, 0);
    expect(totalSpan).toBe(12);
    expect(blocks.every((b) => b.colSpan === 3)).toBe(true);
  });

  it('supports same-row reorder, cross-row move, empty-row cleanup, and row reorder', () => {
    let layout = buildStarterLayout('compact', []);
    const row0 = layout.cardRows[0];
    const firstBlockId = row0.blocks[0].id;

    // Move first block right within row 0
    layout = moveBlockByOffset(layout, firstBlockId, 1);
    expect(layout.cardRows[0].blocks[1].id).toBe(firstBlockId);

    // Insert a single-block row and then move its only block into row 0 -> old row auto-removed
    const customBlk = makeBlock({ kind: 'text', label: 'Note', colSpan: 12, staticText: 'hi' });
    layout = insertNewRowWithBlock(layout, customBlk);
    const rowCountBefore = layout.cardRows.length;

    layout = moveBlockToRow(layout, customBlk.id, layout.cardRows[0].id);
    expect(layout.cardRows.length).toBe(rowCountBefore - 1);
    expect(findBlockLocation(layout, customBlk.id)?.rIdx).toBe(0);

    // Reorder rows
    const origFirstId = layout.cardRows[0].id;
    layout = reorderRows(layout, 0, 1);
    expect(layout.cardRows[1].id).toBe(origFirstId);

    // Remove block
    const removedRes = removeBlockFromLayout(layout, customBlk.id);
    expect(removedRes.removed?.id).toBe(customBlk.id);
    expect(findBlockLocation(removedRes.layout, customBlk.id)).toBeNull();
  });

  it('validates imported template JSON and rejects invalid schemas', () => {
    const valid = buildStarterLayout('standard', SAMPLE_CFS);
    const parsed = validateTemplateLayoutJson(JSON.stringify(valid));
    expect(parsed.version).toBe(1);
    expect(parsed.cardRows.length).toBe(valid.cardRows.length);

    expect(() => validateTemplateLayoutJson('{"version": 2, "cardRows": []}')).toThrow();
    expect(() => validateTemplateLayoutJson('{"version": 1}')).toThrow();
  });
});
