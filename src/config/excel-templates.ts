import path from 'node:path';
import { listAssetsUnder, readAssetText } from './runtime-paths.js';

export interface ExcelGroupHeaderSpec {
  startCol: number;
  endCol: number;
  kind?: 'unitProject' | 'label';
  label?: string;
  align?: 'left' | 'center' | 'right';
}

export type ExcelColumnSource =
  | { kind: 'index' }
  | { kind: 'field'; fieldKey: string }
  | { kind: 'customField'; matchNames: string[]; fallbackKey?: string }
  | { kind: 'date'; primaryField: string; fallbackField?: string; format?: string }
  | {
      kind: 'image';
      matchSlotNames: string[];
      fallbackSlotIndex?: number;
      emptyFallback?: 'latestJournalNote';
    }
  | { kind: 'closureDate'; format?: string }
  | { kind: 'closureStatus'; closedText?: string; openText?: string }
  | { kind: 'blank' };

export interface ExcelColumnSpec {
  header: string;
  width: number;
  align?: 'left' | 'center' | 'right';
  source: ExcelColumnSource;
}

export interface ExcelTemplateLayout {
  id: string;
  name: string;
  description?: string;
  sheetName: string;
  defaultTitleZh: string;
  requiresJournals?: boolean;
  fontFamily: string;
  imageCell: {
    maxWidthPx: number;
    maxHeightPx: number;
    rowHeightPt: number;
  };
  unitProjectLabel?: string;
  unitField?: {
    matchNames: string[];
    fallbackKey?: string;
  };
  groupHeaders: ExcelGroupHeaderSpec[];
  columns: ExcelColumnSpec[];
}

export interface ExcelTemplateSummary {
  id: string;
  name: string;
  description?: string;
  defaultTitleZh?: string;
  supportsUnitProject: boolean;
  requiresJournals: boolean;
}

const LAYOUTS_REL_DIR = 'templates/excel/layouts';

function sanitizeTemplateId(id: string): string {
  const base = path.basename(id.trim());
  if (!/^[a-zA-Z0-9_-]+$/.test(base)) {
    throw new Error(`Invalid Excel template ID: ${id}`);
  }
  return base;
}

export async function loadExcelTemplate(id?: string): Promise<ExcelTemplateLayout | null> {
  const trimmed = id?.trim();
  if (!trimmed || trimmed === 'default') return null;

  const safeId = sanitizeTemplateId(trimmed);
  try {
    const raw = await readAssetText(`${LAYOUTS_REL_DIR}/${safeId}.json`);
    return JSON.parse(raw) as ExcelTemplateLayout;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    const msg = err instanceof Error ? err.message : '';
    if (code === 'ENOENT' || /cannot find asset|no such asset/i.test(msg)) {
      throw new Error(`Excel template '${safeId}' not found.`);
    }
    throw err;
  }
}

export async function listExcelTemplates(): Promise<ExcelTemplateSummary[]> {
  const builtins: ExcelTemplateSummary[] = [
    {
      id: 'default',
      name: '默认双 Sheet 台账 (汇总统计 + 明细台账)',
      description: '包含汇总统计 KPI 与可自定义明细列',
      supportsUnitProject: false,
      requiresJournals: false,
    },
  ];

  const entries = await listAssetsUnder(LAYOUTS_REL_DIR);
  const customs: ExcelTemplateSummary[] = [];
  for (const file of entries) {
    if (!file.endsWith('.json')) continue;
    try {
      const raw = await readAssetText(`${LAYOUTS_REL_DIR}/${file}`);
      const tpl = JSON.parse(raw) as ExcelTemplateLayout;
      const supportsUnitProject = tpl.groupHeaders?.some((g) => g.kind === 'unitProject') ?? false;
      customs.push({
        id: tpl.id || file.replace(/\.json$/i, ''),
        name: tpl.name || tpl.id,
        description: tpl.description,
        defaultTitleZh: tpl.defaultTitleZh,
        supportsUnitProject,
        requiresJournals: Boolean(tpl.requiresJournals),
      });
    } catch {
      // Skip malformed template files
    }
  }

  return [...builtins, ...customs];
}
