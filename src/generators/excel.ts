import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { loadExcelTemplate } from '../config/excel-templates.js';
import { readAssetText } from '../config/runtime-paths.js';
import { getIssueFieldValue } from '../redmine/normalizer.js';
import { ProcessedImage, ReportDataset, StatBucket } from '../redmine/types.js';
import { generateGroupedExcelReport } from './excel-grouped.js';
import {
  EXCEL_MAX_ROW_HEIGHT_PT,
  estimateTextLines,
  sanitizeExcelText,
  stripHtmlToPlainText,
} from './excel-utils.js';

interface ExcelStyleConfig {
  fontFamily: string;
  colors: {
    primary: string;
    primaryText: string;
    accent: string;
    subHeaderBg: string;
    zebraBg: string;
    border: string;
    textDark: string;
    textMuted: string;
    status: Record<string, { bg: string; fg: string }>;
    priority: Record<string, { bg: string; fg: string }>;
  };
  imageCell: {
    colWidth: number;
    maxWidthPx: number;
    maxHeightPx: number;
  };
  imageColumns: Array<{ key: 'asFound' | 'closed' | 'other'; labelZh: string; labelEn: string }>;
}

const DEFAULT_STYLE_PATH = path.resolve(process.cwd(), 'templates', 'excel', 'style.json');

function fitIntoBox(srcW: number, srcH: number, maxW: number, maxH: number): { width: number; height: number } {
  if (!srcW || !srcH) return { width: maxW, height: maxH };
  const ratio = Math.min(maxW / srcW, maxH / srcH, 1);
  return {
    width: Math.max(20, Math.round(srcW * ratio)),
    height: Math.max(20, Math.round(srcH * ratio)),
  };
}

function thinBorder(color: string): Partial<ExcelJS.Borders> {
  return {
    top: { style: 'thin', color: { argb: color } },
    left: { style: 'thin', color: { argb: color } },
    bottom: { style: 'thin', color: { argb: color } },
    right: { style: 'thin', color: { argb: color } },
  };
}

function addStatTable(
  sheet: ExcelJS.Worksheet,
  startRow: number,
  title: string,
  firstColLabel: string,
  buckets: StatBucket[],
  style: ExcelStyleConfig
): number {
  let rowIdx = startRow;
  const titleRow = sheet.getRow(rowIdx++);
  titleRow.getCell(1).value = title;
  titleRow.getCell(1).font = { name: style.fontFamily, size: 11, bold: true, color: { argb: style.colors.primary } };

  const headerRow = sheet.getRow(rowIdx++);
  const headers = [firstColLabel, '总数 / Total', '未关闭 / Open', '待验证 / Completed', '已关闭 / Closed', '关闭率 / Rate'];
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: style.fontFamily, size: 10, bold: true, color: { argb: style.colors.primaryText } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.colors.primary } };
    cell.border = thinBorder(style.colors.primary);
    cell.alignment = { vertical: 'middle', horizontal: idx === 0 ? 'left' : 'right' };
  });
  headerRow.height = 24;

  buckets.forEach((b, bIdx) => {
    const r = sheet.getRow(rowIdx++);
    const vals = [b.name, b.total, b.open, b.completed, b.closed, b.closureRate];
    vals.forEach((v, idx) => {
      const cell = r.getCell(idx + 1);
      cell.value = v;
      cell.font = { name: style.fontFamily, size: 10, color: { argb: style.colors.textDark } };
      if (bIdx % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.colors.zebraBg } };
      }
      cell.border = thinBorder(style.colors.border);
      cell.alignment = { vertical: 'middle', horizontal: idx === 0 ? 'left' : 'right' };
    });
    r.height = 20;
  });

  return rowIdx + 1;
}

export async function generateExcelReport(
  dataset: ReportDataset,
  stylePath = DEFAULT_STYLE_PATH
): Promise<Buffer> {
  if (dataset.customExcelLayout) {
    return generateGroupedExcelReport(dataset, dataset.customExcelLayout);
  }
  if (dataset.excelTemplate && dataset.excelTemplate !== 'default') {
    const customTpl = await loadExcelTemplate(dataset.excelTemplate);
    if (customTpl) {
      return generateGroupedExcelReport(dataset, customTpl);
    }
  }

  const styleRaw =
    stylePath === DEFAULT_STYLE_PATH
      ? await readAssetText('templates/excel/style.json')
      : await fs.readFile(stylePath, 'utf8');
  const style = JSON.parse(styleRaw) as ExcelStyleConfig;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = dataset.preparedBy || 'Redmine Report Generator';
  workbook.created = new Date();

  // === SHEET 1: Summary ===
  const summarySheet = workbook.addWorksheet('汇总统计 Summary', {
    views: [{ showGridLines: true }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
    },
  });
  summarySheet.columns = [
    { width: 32 },
    { width: 16 },
    { width: 16 },
    { width: 18 },
    { width: 16 },
    { width: 16 },
  ];

  // Banner
  summarySheet.mergeCells('A1:F1');
  const bannerCell = summarySheet.getCell('A1');
  bannerCell.value = `${dataset.titleZh}  |  ${dataset.titleEn}`;
  bannerCell.font = { name: style.fontFamily, size: 15, bold: true, color: { argb: style.colors.primaryText } };
  bannerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.colors.primary } };
  bannerCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  summarySheet.getRow(1).height = 36;

  summarySheet.mergeCells('A2:F2');
  const subCell = summarySheet.getCell('A2');
  subCell.value = dataset.subtitle || dataset.projectTitle;
  subCell.font = { name: style.fontFamily, size: 10, italic: true, color: { argb: style.colors.primary } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.colors.subHeaderBg } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  summarySheet.getRow(2).height = 22;

  const metaPairs: Array<[string, string, string, string]> = [
    ['项目名称 / Project', dataset.projectTitle, '生成时间 / Generated At', dataset.generatedAt],
    ['数据来源 / Source', dataset.redmineUrl, '编制人 / Prepared By', dataset.preparedBy],
    ['分组维度 / Grouped By', dataset.groupByLabel, '筛选条件 / Filter', dataset.filterSummary],
  ];

  let nextRow = 4;
  for (const [k1, v1, k2, v2] of metaPairs) {
    const r = summarySheet.getRow(nextRow++);
    r.getCell(1).value = k1;
    r.getCell(1).font = { name: style.fontFamily, size: 10, bold: true };
    r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'F1F5F9' } };
    summarySheet.mergeCells(r.number, 2, r.number, 3);
    r.getCell(2).value = v1;
    r.getCell(4).value = k2;
    r.getCell(4).font = { name: style.fontFamily, size: 10, bold: true };
    r.getCell(4).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'F1F5F9' } };
    summarySheet.mergeCells(r.number, 5, r.number, 6);
    r.getCell(5).value = v2;
    for (let c = 1; c <= 6; c++) {
      r.getCell(c).border = thinBorder(style.colors.border);
      r.getCell(c).font = r.getCell(c).font ?? { name: style.fontFamily, size: 10 };
      r.getCell(c).alignment = { vertical: 'middle', wrapText: true };
    }
    r.height = 22;
  }

  // KPI cards row
  nextRow += 1;
  const kpiHeaders = ['总项数 / Total', '未关闭 / Open', '处理中 / In Progress', '待验证 / Completed', '已关闭 / Closed', '关闭率 / Closure Rate'];
  const kpiValues = [
    dataset.stats.total,
    dataset.stats.openCount,
    dataset.stats.inProgressCount,
    dataset.stats.completedCount,
    dataset.stats.closedCount,
    dataset.stats.closureRate,
  ];
  const kpiHeadRow = summarySheet.getRow(nextRow++);
  const kpiValRow = summarySheet.getRow(nextRow++);
  kpiHeaders.forEach((h, idx) => {
    const hc = kpiHeadRow.getCell(idx + 1);
    hc.value = h;
    hc.font = { name: style.fontFamily, size: 9.5, bold: true, color: { argb: style.colors.primaryText } };
    hc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.colors.accent } };
    hc.alignment = { vertical: 'middle', horizontal: 'center' };
    hc.border = thinBorder(style.colors.accent);

    const vc = kpiValRow.getCell(idx + 1);
    vc.value = kpiValues[idx];
    vc.font = { name: style.fontFamily, size: 14, bold: true, color: { argb: style.colors.primary } };
    vc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.colors.subHeaderBg } };
    vc.alignment = { vertical: 'middle', horizontal: 'center' };
    vc.border = thinBorder(style.colors.border);
  });
  kpiHeadRow.height = 22;
  kpiValRow.height = 30;
  nextRow += 1;

  nextRow = addStatTable(summarySheet, nextRow, `按分组统计 / By ${dataset.groupByLabel}`, '分组名称 / Group', dataset.stats.byGroup, style);
  nextRow = addStatTable(summarySheet, nextRow, '按状态统计 / By Status', '状态 / Status', dataset.stats.byStatus, style);
  nextRow = addStatTable(summarySheet, nextRow, '按等级统计 / By Priority', '等级 / Priority', dataset.stats.byPriority, style);

  for (const bd of dataset.stats.customBreakdowns) {
    nextRow = addStatTable(summarySheet, nextRow, bd.title, bd.label, bd.buckets, style);
  }

  // === SHEET 2: Issue Register ===
  const regSheet = workbook.addWorksheet('明细台账 Issue Register', {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:1',
      margins: { left: 0.25, right: 0.25, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  });

  const textColumns = dataset.columns.map((c) => ({
    key: c.key,
    header: `${c.labelZh}\n${c.labelEn}`,
    width: c.width ?? 16,
  }));

  if (dataset.includeJournals) {
    textColumns.push({
      key: 'latestNotes',
      header: '最新备注\nLatest Notes',
      width: 34,
    });
  }

  const slotDefs = dataset.mediaSlotDefs ?? [];
  const imageColDefs = slotDefs.map((slot) => ({
    key: `__img_${slot.key}`,
    slotKey: slot.key,
    header: `${slot.label}\n(图片 / Photo)`,
    width: style.imageCell.colWidth,
  }));

  const allColumns = [...textColumns, ...imageColDefs];
  regSheet.columns = allColumns.map((col) => ({
    header: col.header,
    key: col.key,
    width: col.width,
  }));

  const regHeaderRow = regSheet.getRow(1);
  regHeaderRow.height = 34;
  allColumns.forEach((_, idx) => {
    const cell = regHeaderRow.getCell(idx + 1);
    cell.font = { name: style.fontFamily, size: 10, bold: true, color: { argb: style.colors.primaryText } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.colors.primary } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder(style.colors.primary);
  });

  const hasAnyImageOverall = dataset.issues.some(
    (i) => i.mediaSlots.some((s) => s.hasImage) || i.hasOtherImages
  );
  const imageRowHeightPt = hasAnyImageOverall
    ? Math.max(36, Math.round(style.imageCell.maxHeightPx * 0.75 + 14))
    : 26;

  const imageIdByAttachment = new Map<number, number>();
  const getOrAddImageId = (img: ProcessedImage): number => {
    const existing = imageIdByAttachment.get(img.attachmentId);
    if (existing !== undefined) return existing;
    const id = workbook.addImage({
      buffer: img.thumb.buffer as unknown as ExcelJS.Buffer,
      extension: 'jpeg',
    });
    imageIdByAttachment.set(img.attachmentId, id);
    return id;
  };

  let currentRowNum = 2;
  for (let iIdx = 0; iIdx < dataset.issues.length; iIdx++) {
    const issue = dataset.issues[iIdx];
    const rowValues: Record<string, string | number> = {};
    let maxLines = 1;

    for (const tc of textColumns) {
      if (tc.key === 'id') {
        rowValues[tc.key] = issue.id;
      } else {
        let val = getIssueFieldValue(issue, tc.key);
        if ((tc.key === 'description' || tc.key === 'latestNotes') && /<[^>]+>/.test(val)) {
          val = stripHtmlToPlainText(val);
        }
        const safeVal = sanitizeExcelText(val);
        rowValues[tc.key] = safeVal;
        if (safeVal) {
          const lines = estimateTextLines(safeVal, tc.width);
          if (lines > maxLines) maxLines = lines;
        }
      }
    }

    for (const ic of imageColDefs) {
      const slot = issue.mediaSlots.find((s) => s.key === ic.slotKey);
      if (slot && slot.extraCount > 0) {
        rowValues[ic.key] = `共 ${slot.images.length} 张图片`;
      }
    }

    const row = regSheet.addRow(rowValues);
    const rowHasImage = issue.mediaSlots.some((s) => s.hasImage);
    const textDrivenPt = Math.min(260, Math.ceil(maxLines * 14.5 + 10));
    row.height = Math.min(
      EXCEL_MAX_ROW_HEIGHT_PT,
      rowHasImage ? Math.max(imageRowHeightPt, textDrivenPt) : Math.max(28, textDrivenPt)
    );

    allColumns.forEach((col, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.font = { name: style.fontFamily, size: 9.5, color: { argb: style.colors.textDark } };
      cell.border = thinBorder(style.colors.border);
      cell.alignment = {
        vertical: col.key.startsWith('__img_') ? 'bottom' : 'middle',
        horizontal: col.key === 'id' || col.key === 'status' || col.key === 'priority' ? 'center' : 'left',
        wrapText: true,
      };

      if (iIdx % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.colors.zebraBg } };
      }

      if (col.key === 'id') {
        cell.value = { text: `#${issue.id}`, hyperlink: issue.url };
        cell.font = { name: style.fontFamily, size: 9.5, bold: true, color: { argb: style.colors.accent }, underline: true };
      } else if (col.key === 'status') {
        const badge = style.colors.status[issue.status];
        if (badge) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: badge.bg } };
          cell.font = { name: style.fontFamily, size: 9.5, bold: true, color: { argb: badge.fg } };
        }
      } else if (col.key === 'priority') {
        const badge = style.colors.priority[issue.priority];
        if (badge) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: badge.bg } };
          cell.font = { name: style.fontFamily, size: 9.5, bold: true, color: { argb: badge.fg } };
        }
      }
    });

    // Embed thumbnails for each dynamic media slot column
    const embedSlot = (img: ProcessedImage | null | undefined, col0: number) => {
      if (!img || !img.thumb.buffer || img.thumb.buffer.length === 0) return;
      const imageId = getOrAddImageId(img);
      const dims = fitIntoBox(
        img.thumb.width,
        img.thumb.height,
        style.imageCell.maxWidthPx,
        style.imageCell.maxHeightPx
      );
      regSheet.addImage(imageId, {
        tl: { col: col0 + 0.08, row: currentRowNum - 1 + 0.06 },
        ext: dims,
        editAs: 'oneCell',
      });
    };

    imageColDefs.forEach((ic, idx) => {
      const slot = issue.mediaSlots.find((s) => s.key === ic.slotKey);
      embedSlot(slot?.primary, textColumns.length + idx);
    });

    currentRowNum++;
  }

  if (allColumns.length > 0) {
    regSheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: Math.max(1, dataset.issues.length + 1), column: allColumns.length },
    };
  }

  const arrBuf = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}
