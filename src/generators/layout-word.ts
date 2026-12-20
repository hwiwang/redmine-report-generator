import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { getIssueFieldValue, resolveLayoutBlockImages } from '../redmine/normalizer.js';
import {
  NormalizedIssue,
  ReportDataset,
  ReportTemplateLayout,
  StatBucket,
  TemplateBlock,
} from '../redmine/types.js';
import { stripHtmlToPlainText } from './excel-utils.js';

const BORDER_COLOR = 'CBD5E1';
const META_LABEL = 'F1F5F9';
const SUB_HEADER = 'EBF3FA';
const WORD_FONT = {
  name: 'Microsoft YaHei',
  ascii: 'Microsoft YaHei',
  hAnsi: 'Microsoft YaHei',
  eastAsia: 'Microsoft YaHei',
};
const A4_PORTRAIT_USABLE_DXA = 10306; // 11906 - 800*2 margins
const A4_LANDSCAPE_USABLE_DXA = 15238; // 16838 - 800*2 margins

export function computeDxaColumnWidths(weights: number[], totalDxa: number): number[] {
  if (weights.length === 0) return [];
  const safeWeights = weights.map((w) => Math.max(1, Number.isFinite(w) ? w : 1));
  const sum = safeWeights.reduce((acc, w) => acc + w, 0);
  const widths: number[] = [];
  let allocated = 0;

  for (let i = 0; i < safeWeights.length; i++) {
    if (i === safeWeights.length - 1) {
      widths.push(Math.max(400, totalDxa - allocated));
    } else {
      const w = Math.max(400, Math.round((safeWeights[i] / sum) * totalDxa));
      widths.push(w);
      allocated += w;
    }
  }

  return widths;
}

function cleanRichText(val: string): string {
  if (!val || !/<[^>]+>/.test(val)) return val;
  return stripHtmlToPlainText(val);
}

const cellBorders = {
  top: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  left: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  right: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
};

function sanitizeWordHex(hex?: string, fallback = '1B365D'): string {
  if (!hex) return fallback;
  const clean = hex.trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(clean) ? clean.toUpperCase() : fallback;
}

function toDocxAlign(align?: 'left' | 'center' | 'right'): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  return AlignmentType.LEFT;
}

function runText(text: string, opts?: { bold?: boolean; size?: number; color?: string }): TextRun {
  return new TextRun({
    text,
    bold: opts?.bold ?? false,
    size: opts?.size ?? 19,
    color: opts?.color ?? '1E293B',
    font: WORD_FONT,
  });
}

function paraText(
  text: string,
  opts?: {
    bold?: boolean;
    size?: number;
    color?: string;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    spacingAfter?: number;
    spacingBefore?: number;
    keepNext?: boolean;
  }
): Paragraph {
  return new Paragraph({
    alignment: opts?.align ?? AlignmentType.LEFT,
    keepNext: opts?.keepNext,
    spacing: { before: opts?.spacingBefore ?? 0, after: opts?.spacingAfter ?? 60 },
    children: [runText(text, opts)],
  });
}

function simpleCell(
  text: string,
  opts?: {
    bg?: string;
    bold?: boolean;
    color?: string;
    size?: number;
    widthDxa?: number;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    columnSpan?: number;
    keepNext?: boolean;
  }
): TableCell {
  const lines = text.split('\n');
  return new TableCell({
    borders: cellBorders,
    columnSpan: opts?.columnSpan,
    width: opts?.widthDxa ? { size: opts.widthDxa, type: WidthType.DXA } : undefined,
    shading: opts?.bg ? { type: ShadingType.CLEAR, fill: opts.bg, color: 'auto' } : undefined,
    margins: { top: 60, bottom: 60, left: 90, right: 90 },
    children: lines.map(
      (line) =>
        new Paragraph({
          alignment: opts?.align ?? AlignmentType.LEFT,
          keepNext: opts?.keepNext,
          spacing: { before: 0, after: 20 },
          children: [
            runText(line, {
              bold: opts?.bold,
              color: opts?.color,
              size: opts?.size ?? 18,
            }),
          ],
        })
    ),
  });
}

function buildStatTable(
  firstCol: string,
  buckets: StatBucket[],
  primaryHex: string,
  usableDxa: number
): Table {
  const colWidths = computeDxaColumnWidths([38, 12, 13, 13, 12, 12], usableDxa);
  return new Table({
    layout: TableLayoutType.FIXED,
    columnWidths: colWidths,
    width: { size: usableDxa, type: WidthType.DXA },
    rows: [
      new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: [
          simpleCell(firstCol, { bg: primaryHex, color: 'FFFFFF', bold: true, widthDxa: colWidths[0] }),
          simpleCell('总数 / Total', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthDxa: colWidths[1] }),
          simpleCell('未关闭 / Open', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthDxa: colWidths[2] }),
          simpleCell('待验证 / Completed', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthDxa: colWidths[3] }),
          simpleCell('已关闭 / Closed', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthDxa: colWidths[4] }),
          simpleCell('关闭率 / Rate', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthDxa: colWidths[5] }),
        ],
      }),
      ...buckets.map(
        (b, idx) =>
          new TableRow({
            cantSplit: true,
            children: [
              simpleCell(b.name, { bg: idx % 2 === 1 ? 'F8FAFC' : undefined, widthDxa: colWidths[0] }),
              simpleCell(String(b.total), { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined, widthDxa: colWidths[1] }),
              simpleCell(String(b.open), { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined, widthDxa: colWidths[2] }),
              simpleCell(String(b.completed), { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined, widthDxa: colWidths[3] }),
              simpleCell(String(b.closed), { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined, widthDxa: colWidths[4] }),
              simpleCell(b.closureRate, { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined, widthDxa: colWidths[5] }),
            ],
          })
      ),
    ],
  });
}

export function fitPx(srcW: number, srcH: number, maxWpx: number, maxHpx: number): { width: number; height: number } {
  if (!srcW || !srcH) return { width: Math.round(maxWpx), height: Math.round(maxHpx) };
  // Never upscale small images beyond their original pixel dimensions
  const ratio = Math.min(maxWpx / srcW, maxHpx / srcH, 1);
  return {
    width: Math.max(40, Math.round(srcW * ratio)),
    height: Math.max(40, Math.round(srcH * ratio)),
  };
}

function buildBlockCell(
  issue: NormalizedIssue,
  block: TemplateBlock,
  widthDxa: number,
  usableDxa: number,
  usableWidthPx: number
): TableCell {
  const align = toDocxAlign(block.align);
  const textSize = block.fontSize === 'lg' ? 23 : block.fontSize === 'sm' ? 17 : 19;
  const bgHex = block.bgColor ? sanitizeWordHex(block.bgColor, '') : '';
  const shading = bgHex ? { type: ShadingType.CLEAR, fill: bgHex, color: 'auto' } : undefined;
  const children: Paragraph[] = [];

  if (block.kind === 'field') {
    if (block.showLabel !== false && block.label) {
      children.push(paraText(block.label, { bold: true, size: 16, color: '475569', align, spacingAfter: 20 }));
    }
    const rawVal = getIssueFieldValue(issue, block.fieldKey || '');
    const cleaned =
      block.fieldKey === 'description' || block.fieldKey === 'latestNotes'
        ? cleanRichText(rawVal)
        : rawVal;
    const val = cleaned.trim() || '-';
    for (const line of val.split('\n')) {
      children.push(paraText(line, { bold: block.bold, size: textSize, color: '0F172A', align, spacingAfter: 20 }));
    }
  } else if (block.kind === 'image') {
    const label = block.label || block.fieldKey || '图片 / Picture';
    children.push(
      paraText(label, { bold: true, size: 17, color: '1B365D', align: AlignmentType.CENTER, spacingAfter: 40 })
    );
    const imgs = resolveLayoutBlockImages(issue, block.fieldKey);
    const maxWpx = Math.max(120, usableWidthPx * (widthDxa / Math.max(1, usableDxa)) - 24);
    const baseMaxHpx = Math.min(420, Math.max(90, block.imageHeightPx || 190));
    // Cap per-image height when stacking multiple images in one cell to avoid single-cell page overflow
    const displayedImgs = imgs.slice(0, 4);
    const perImgMaxHpx =
      displayedImgs.length >= 3
        ? Math.min(baseMaxHpx, 130)
        : displayedImgs.length === 2
          ? Math.min(baseMaxHpx, 165)
          : baseMaxHpx;

    if (imgs.length === 0) {
      children.push(
        paraText('暂无照片 / No Photo', { size: 17, color: '94A3B8', align: AlignmentType.CENTER, spacingAfter: 40 })
      );
    } else {
      for (const img of displayedImgs) {
        if (img.medium.buffer && img.medium.buffer.length > 0) {
          const dims = fitPx(img.medium.width, img.medium.height, maxWpx, perImgMaxHpx);
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 20, after: 20 },
              children: [
                new ImageRun({
                  data: img.medium.buffer,
                  transformation: dims,
                  type: 'jpg',
                }),
              ],
            })
          );
        }
        children.push(
          paraText(img.filename, { size: 15, color: '64748B', align: AlignmentType.CENTER, spacingAfter: 40 })
        );
      }
      if (imgs.length > 4) {
        children.push(
          paraText(`另有 ${imgs.length - 4} 张图片未展示`, { size: 15, color: '64748B', align: AlignmentType.CENTER })
        );
      }
    }
  } else if (block.kind === 'journals') {
    const label = block.label || '历史处理记录 / History & Journals';
    children.push(paraText(label, { bold: true, size: 17, color: '1B365D', spacingAfter: 30 }));
    if (!issue.hasJournals) {
      children.push(paraText('暂无处理记录 / No Journals', { size: 16, color: '94A3B8' }));
    } else {
      for (const j of issue.journals) {
        const cleanNotes = cleanRichText(j.notes);
        const line = `[${j.createdOn}] ${j.user}: ${[j.changesSummary, cleanNotes].filter(Boolean).join(' | ')}`;
        children.push(paraText(line, { size: 16, color: '334155', spacingAfter: 25 }));
      }
    }
  } else if (block.kind === 'nonImageFiles') {
    const label = block.label || '其他非图片附件 / Non-Image Files';
    children.push(paraText(label, { bold: true, size: 17, color: '475569', spacingAfter: 25 }));
    if (!issue.hasNonImageAttachments) {
      children.push(paraText('无 / None', { size: 16, color: '94A3B8' }));
    } else {
      for (const f of issue.nonImageAttachments) {
        children.push(paraText(`• ${f.filename} (${f.filesizeLabel})`, { size: 16, color: '1E293B', spacingAfter: 20 }));
      }
    }
  } else if (block.kind === 'text') {
    if (block.showLabel && block.label) {
      children.push(paraText(block.label, { bold: true, size: 16, color: '475569', align, spacingAfter: 20 }));
    }
    for (const line of (block.staticText || '').split('\n')) {
      children.push(paraText(line, { bold: block.bold, size: textSize, color: '0F172A', align, spacingAfter: 20 }));
    }
  } else if (block.kind === 'signature') {
    const label = block.label || '验收签字 / Sign-Off';
    children.push(paraText(label, { bold: true, size: 17, color: '1B365D', spacingAfter: 40 }));
    children.push(
      paraText(
        '检查人/Inspector: ____________    复核人/Reviewer: ____________    批准/Approved: ____________',
        { size: 17, color: '334155', spacingAfter: 40 }
      )
    );
    children.push(
      paraText(
        '日期/Date:        ____________    日期/Date:      ____________    日期/Date:    ____________',
        { size: 17, color: '64748B', spacingAfter: 20 }
      )
    );
  }

  if (children.length === 0) {
    children.push(paraText('-', { size: 17, color: '94A3B8' }));
  }

  return new TableCell({
    borders: cellBorders,
    width: { size: widthDxa, type: WidthType.DXA },
    shading,
    margins: { top: 70, bottom: 70, left: 95, right: 95 },
    children,
  });
}

export async function generateLayoutWordReport(
  dataset: ReportDataset,
  layout: ReportTemplateLayout
): Promise<Buffer> {
  const primaryHex = sanitizeWordHex(layout.page.accentColor);
  const isLandscape = layout.page.orientation === 'landscape';
  const usableWidthPx = isLandscape ? 880 : 580;
  const usableDxa = isLandscape ? A4_LANDSCAPE_USABLE_DXA : A4_PORTRAIT_USABLE_DXA;

  const docChildren: Array<Paragraph | Table> = [];

  // === COVER PAGE ===
  if (layout.page.showCover) {
    const kpiCols = computeDxaColumnWidths([20, 20, 20, 20, 20], usableDxa);
    const metaCols = computeDxaColumnWidths([22, 28, 22, 28], usableDxa);
    const sigCols = computeDxaColumnWidths([33, 33, 34], usableDxa);

    docChildren.push(
      paraText(`${dataset.companyName}  |  ${dataset.projectTitle}`, {
        bold: true,
        size: 24,
        color: primaryHex,
        spacingAfter: 200,
      }),
      paraText('ENGINEERING INSPECTION & CLOSURE REPORT', {
        bold: true,
        size: 20,
        color: '2B6CB0',
        spacingBefore: 320,
        spacingAfter: 100,
      }),
      paraText(dataset.titleZh, { bold: true, size: 40, color: '0F172A', spacingAfter: 70 }),
      paraText(dataset.titleEn, { bold: true, size: 28, color: primaryHex, spacingAfter: 100 }),
      paraText(dataset.subtitle || '', { size: 21, color: '475569', spacingAfter: 300 }),
      new Table({
        layout: TableLayoutType.FIXED,
        columnWidths: kpiCols,
        width: { size: usableDxa, type: WidthType.DXA },
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              simpleCell('总项数 / Total', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthDxa: kpiCols[0] }),
              simpleCell('未关闭 / Open', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthDxa: kpiCols[1] }),
              simpleCell('待验证 / Completed', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthDxa: kpiCols[2] }),
              simpleCell('已关闭 / Closed', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthDxa: kpiCols[3] }),
              simpleCell('关闭率 / Rate', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthDxa: kpiCols[4] }),
            ],
          }),
          new TableRow({
            cantSplit: true,
            children: [
              simpleCell(String(dataset.stats.total), { bold: true, size: 24, align: AlignmentType.CENTER, widthDxa: kpiCols[0] }),
              simpleCell(String(dataset.stats.openCount), { bold: true, size: 24, align: AlignmentType.CENTER, color: '1E40AF', widthDxa: kpiCols[1] }),
              simpleCell(String(dataset.stats.completedCount), { bold: true, size: 24, align: AlignmentType.CENTER, color: '3730A3', widthDxa: kpiCols[2] }),
              simpleCell(String(dataset.stats.closedCount), { bold: true, size: 24, align: AlignmentType.CENTER, color: '166534', widthDxa: kpiCols[3] }),
              simpleCell(dataset.stats.closureRate, { bold: true, size: 24, align: AlignmentType.CENTER, color: '0F766E', widthDxa: kpiCols[4] }),
            ],
          }),
        ],
      }),
      paraText('', { spacingAfter: 160 }),
      new Table({
        layout: TableLayoutType.FIXED,
        columnWidths: metaCols,
        width: { size: usableDxa, type: WidthType.DXA },
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              simpleCell('项目名称 / Project', { bg: META_LABEL, bold: true, widthDxa: metaCols[0] }),
              simpleCell(dataset.projectTitle, { widthDxa: metaCols[1] }),
              simpleCell('生成日期 / Generated', { bg: META_LABEL, bold: true, widthDxa: metaCols[2] }),
              simpleCell(dataset.generatedAt, { widthDxa: metaCols[3] }),
            ],
          }),
          new TableRow({
            cantSplit: true,
            children: [
              simpleCell('数据来源 / Source', { bg: META_LABEL, bold: true, widthDxa: metaCols[0] }),
              simpleCell(dataset.redmineUrl, { widthDxa: metaCols[1] }),
              simpleCell('编制人 / Prepared By', { bg: META_LABEL, bold: true, widthDxa: metaCols[2] }),
              simpleCell(dataset.preparedBy, { widthDxa: metaCols[3] }),
            ],
          }),
          new TableRow({
            cantSplit: true,
            children: [
              simpleCell('分组维度 / Grouped By', { bg: META_LABEL, bold: true, widthDxa: metaCols[0] }),
              simpleCell(dataset.groupByLabel, { widthDxa: metaCols[1] }),
              simpleCell('筛选条件 / Filter', { bg: META_LABEL, bold: true, widthDxa: metaCols[2] }),
              simpleCell(dataset.filterSummary, { widthDxa: metaCols[3] }),
            ],
          }),
        ],
      })
    );

    if (layout.page.showCoverSignature) {
      docChildren.push(
        paraText('', { spacingAfter: 240 }),
        new Table({
          layout: TableLayoutType.FIXED,
          columnWidths: sigCols,
          width: { size: usableDxa, type: WidthType.DXA },
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                simpleCell(dataset.coverSig1, { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthDxa: sigCols[0] }),
                simpleCell(dataset.coverSig2, { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthDxa: sigCols[1] }),
                simpleCell(dataset.coverSig3, { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthDxa: sigCols[2] }),
              ],
            }),
            new TableRow({
              cantSplit: true,
              children: [
                simpleCell(
                  dataset.coverSignAutoFillFirst
                    ? `姓名/Name: ${dataset.preparedBy}\n日期/Date: ${dataset.generatedDate}`
                    : '姓名/Name: _____________\n日期/Date: _____________',
                  { widthDxa: sigCols[0] }
                ),
                simpleCell('姓名/Name: _____________\n日期/Date: _____________', { widthDxa: sigCols[1] }),
                simpleCell('姓名/Name: _____________\n日期/Date: _____________', { widthDxa: sigCols[2] }),
              ],
            }),
          ],
        })
      );
    }
  }

  // === SUMMARY PAGE ===
  if (layout.page.showSummary) {
    docChildren.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        keepNext: true,
        children: [
          ...(layout.page.showCover ? [new PageBreak()] : []),
          runText('1. 统计汇总 / Executive Summary', { bold: true, size: 28, color: primaryHex }),
        ],
        spacing: { after: 140 },
      }),
      paraText(`1.1 按分组统计 / Breakdown (${dataset.groupByLabel})`, { bold: true, size: 22, color: primaryHex, spacingAfter: 70, keepNext: true }),
      buildStatTable('分组 / Group', dataset.stats.byGroup, primaryHex, usableDxa),
      paraText('1.2 按状态统计 / By Status', { bold: true, size: 22, color: primaryHex, spacingBefore: 140, spacingAfter: 70, keepNext: true }),
      buildStatTable('状态 / Status', dataset.stats.byStatus, primaryHex, usableDxa),
      paraText('1.3 按等级统计 / By Priority', { bold: true, size: 22, color: primaryHex, spacingBefore: 140, spacingAfter: 70, keepNext: true }),
      buildStatTable('等级 / Priority', dataset.stats.byPriority, primaryHex, usableDxa)
    );

    for (const bd of dataset.stats.customBreakdowns) {
      docChildren.push(
        paraText(bd.title, { bold: true, size: 22, color: primaryHex, spacingBefore: 140, spacingAfter: 70, keepNext: true }),
        buildStatTable(bd.label, bd.buckets, primaryHex, usableDxa)
      );
    }
  }

  // === ISSUE DETAILS ===
  const sectionNum = layout.page.showSummary ? 2 : 1;
  const needsInitialBreak = layout.page.showCover || layout.page.showSummary;
  docChildren.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      keepNext: true,
      children: [
        ...(needsInitialBreak ? [new PageBreak()] : []),
        runText(`${sectionNum}. 问题明细与图文记录 / Issue Details & Photos`, { bold: true, size: 28, color: primaryHex }),
      ],
      spacing: { after: 120 },
    })
  );

  let cardIndex = 0;
  for (const group of dataset.groups) {
    docChildren.push(
      new Table({
        layout: TableLayoutType.FIXED,
        columnWidths: [usableDxa],
        width: { size: usableDxa, type: WidthType.DXA },
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              simpleCell(
                `分组 / Group: ${group.name}   (共 ${group.total} 项 | Open: ${group.openCount} | Closed: ${group.closedCount} | 关闭率: ${group.closureRate})`,
                { bg: primaryHex, color: 'FFFFFF', bold: true, size: 20, widthDxa: usableDxa, keepNext: true }
              ),
            ],
          }),
        ],
      }),
      paraText('', { spacingAfter: 60, keepNext: true })
    );

    for (const item of group.items) {
      if (layout.page.cardPageMode === 'one-per-page' && cardIndex > 0) {
        docChildren.push(new Paragraph({ children: [new PageBreak()], spacing: { after: 0 } }));
      }
      cardIndex++;

      if (layout.cardHeader.show) {
        const badgeText = layout.cardHeader.showBadges
          ? `   [${item.tracker} | ${item.priority} | ${item.status}]`
          : '';
        docChildren.push(
          new Table({
            layout: TableLayoutType.FIXED,
            columnWidths: [usableDxa],
            width: { size: usableDxa, type: WidthType.DXA },
            rows: [
              new TableRow({
                cantSplit: true,
                children: [
                  simpleCell(`#${item.id}  ${item.subject}${badgeText}`, {
                    bg: SUB_HEADER,
                    color: primaryHex,
                    bold: true,
                    size: 20,
                    widthDxa: usableDxa,
                    keepNext: true,
                  }),
                ],
              }),
            ],
          })
        );
      }

      for (const row of layout.cardRows) {
        if (row.blocks.length === 0) continue;
        const colWidths = computeDxaColumnWidths(
          row.blocks.map((b) => Math.max(1, b.colSpan || 1)),
          usableDxa
        );
        const cells = row.blocks.map((b, idx) =>
          buildBlockCell(item, b, colWidths[idx], usableDxa, usableWidthPx)
        );
        docChildren.push(
          new Table({
            layout: TableLayoutType.FIXED,
            columnWidths: colWidths,
            width: { size: usableDxa, type: WidthType.DXA },
            rows: [new TableRow({ cantSplit: true, children: cells })],
          })
        );
      }

      docChildren.push(paraText('', { spacingAfter: 120 }));
    }
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: WORD_FONT, size: 19, color: '1E293B' },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation: isLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: { top: 820, right: 800, bottom: 820, left: 800 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  runText(`${dataset.companyName} · ${dataset.projectTitle} | ${dataset.titleEn}`, {
                    size: 16,
                    color: '64748B',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  runText(`Generated on ${dataset.generatedDate}   |   Page `, { size: 16, color: '64748B' }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '64748B', font: WORD_FONT }),
                  runText(' / ', { size: 16, color: '64748B' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: '64748B', font: WORD_FONT }),
                ],
              }),
            ],
          }),
        },
        children: docChildren,
      },
    ],
  });

  const buf = await Packer.toBuffer(doc);
  return Buffer.from(buf);
}

function buildCompactIssueImageParagraphs(
  label: string,
  img: { filename: string; medium: { buffer: Buffer; width: number; height: number } } | null,
  maxWpx: number,
  maxHpx: number
): Paragraph[] {
  const children: Paragraph[] = [
    paraText(label, { bold: true, size: 17, color: '1B365D', align: AlignmentType.CENTER, spacingAfter: 40 }),
  ];
  if (!img || !img.medium.buffer || img.medium.buffer.length === 0) {
    children.push(
      paraText('暂无照片 / No Photo', { size: 17, color: '94A3B8', align: AlignmentType.CENTER, spacingAfter: 40 })
    );
    return children;
  }
  const dims = fitPx(img.medium.width, img.medium.height, maxWpx, maxHpx);
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 20, after: 20 },
      children: [
        new ImageRun({
          data: img.medium.buffer,
          transformation: dims,
          type: 'jpg',
        }),
      ],
    }),
    paraText(img.filename, { size: 15, color: '64748B', align: AlignmentType.CENTER, spacingAfter: 30 })
  );
  return children;
}

export async function generateSingleIssueWordReport(dataset: ReportDataset): Promise<Buffer> {
  const primaryHex = '1B365D';
  const usableDxa = A4_PORTRAIT_USABLE_DXA;
  const usableWidthPx = 580;
  const docChildren: Array<Paragraph | Table> = [];

  // Compact header strip (no cover page, no executive summary)
  docChildren.push(
    paraText(`${dataset.titleZh}${dataset.titleEn ? ` / ${dataset.titleEn}` : ''}`, {
      bold: true,
      size: 26,
      color: primaryHex,
      spacingAfter: 30,
    }),
    paraText(`${dataset.companyName} · ${dataset.projectTitle}  |  ${dataset.generatedDate}  |  ${dataset.preparedBy}`, {
      size: 16,
      color: '64748B',
      spacingAfter: 120,
    })
  );

  const metaWidths = computeDxaColumnWidths([18, 32, 18, 32], usableDxa);
  const photoPairWidths = computeDxaColumnWidths([50, 50], usableDxa);

  dataset.issues.forEach((item, idx) => {
    if (idx > 0) {
      docChildren.push(new Paragraph({ children: [new PageBreak()], spacing: { after: 0 } }));
    }

    // Card header bar
    const badgeText = `   [${item.tracker} | ${item.priority} | ${item.status}]`;
    docChildren.push(
      new Table({
        layout: TableLayoutType.FIXED,
        columnWidths: [usableDxa],
        width: { size: usableDxa, type: WidthType.DXA },
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              simpleCell(`#${item.id}  ${item.subject}${badgeText}`, {
                bg: SUB_HEADER,
                color: primaryHex,
                bold: true,
                size: 21,
                widthDxa: usableDxa,
                keepNext: true,
              }),
            ],
          }),
        ],
      })
    );

    // Metadata & custom fields table
    const metaPairs: Array<[string, string, string, string]> = [
      ['项目 / Project', item.project || '-', '责任人 / Assignee', item.assignedTo || '-'],
      ['提出人 / Author', item.author || '-', '发现日期 / Start', item.startDate || '-'],
      ['整改期限 / Due', item.dueDate || '-', '关闭时间 / Closed', item.closedOn || '-'],
    ];
    for (let i = 0; i < item.customFieldsList.length; i += 2) {
      const left = item.customFieldsList[i];
      const right = item.customFieldsList[i + 1];
      metaPairs.push([
        left.name,
        left.value.trim() || '-',
        right ? right.name : '',
        right ? right.value.trim() || '-' : '',
      ]);
    }

    docChildren.push(
      new Table({
        layout: TableLayoutType.FIXED,
        columnWidths: metaWidths,
        width: { size: usableDxa, type: WidthType.DXA },
        rows: metaPairs.map(
          ([k1, v1, k2, v2]) =>
            new TableRow({
              cantSplit: true,
              children: [
                simpleCell(k1, { bg: META_LABEL, bold: true, size: 17, widthDxa: metaWidths[0] }),
                simpleCell(v1, { size: 17, widthDxa: metaWidths[1] }),
                simpleCell(k2, { bg: META_LABEL, bold: true, size: 17, widthDxa: metaWidths[2] }),
                simpleCell(v2, { size: 17, widthDxa: metaWidths[3] }),
              ],
            })
        ),
      })
    );

    // Description
    const descText = cleanRichText(item.description || '').trim();
    if (descText) {
      docChildren.push(
        new Table({
          layout: TableLayoutType.FIXED,
          columnWidths: [usableDxa],
          width: { size: usableDxa, type: WidthType.DXA },
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  borders: cellBorders,
                  width: { size: usableDxa, type: WidthType.DXA },
                  margins: { top: 70, bottom: 70, left: 95, right: 95 },
                  children: [
                    paraText('详细说明 / Description', { bold: true, size: 17, color: primaryHex, spacingAfter: 30 }),
                    ...descText.split('\n').map((line) => paraText(line, { size: 18, color: '0F172A', spacingAfter: 20 })),
                  ],
                }),
              ],
            }),
          ],
        })
      );
    }

    // Photo comparison slots
    if (item.hasAnyMediaSlots) {
      for (const pair of item.slotPairs) {
        if (pair.right) {
          docChildren.push(
            new Table({
              layout: TableLayoutType.FIXED,
              columnWidths: photoPairWidths,
              width: { size: usableDxa, type: WidthType.DXA },
              rows: [
                new TableRow({
                  cantSplit: true,
                  children: [
                    new TableCell({
                      borders: cellBorders,
                      width: { size: photoPairWidths[0], type: WidthType.DXA },
                      margins: { top: 70, bottom: 70, left: 80, right: 80 },
                      children: buildCompactIssueImageParagraphs(pair.left.label, pair.left.primary, usableWidthPx / 2 - 20, 220),
                    }),
                    new TableCell({
                      borders: cellBorders,
                      width: { size: photoPairWidths[1], type: WidthType.DXA },
                      margins: { top: 70, bottom: 70, left: 80, right: 80 },
                      children: buildCompactIssueImageParagraphs(pair.right.label, pair.right.primary, usableWidthPx / 2 - 20, 220),
                    }),
                  ],
                }),
              ],
            })
          );
        } else {
          docChildren.push(
            new Table({
              layout: TableLayoutType.FIXED,
              columnWidths: [usableDxa],
              width: { size: usableDxa, type: WidthType.DXA },
              rows: [
                new TableRow({
                  cantSplit: true,
                  children: [
                    new TableCell({
                      borders: cellBorders,
                      width: { size: usableDxa, type: WidthType.DXA },
                      margins: { top: 70, bottom: 70, left: 80, right: 80 },
                      children: buildCompactIssueImageParagraphs(pair.left.label, pair.left.primary, usableWidthPx - 40, 280),
                    }),
                  ],
                }),
              ],
            })
          );
        }
      }
    }

    // Other attachment photos
    if (item.hasOtherImages) {
      const otherChildren: Paragraph[] = [
        paraText(`其他附件图片 / Other Attachment Photos (${item.otherAttachmentImages.length})`, {
          bold: true,
          size: 17,
          color: primaryHex,
          spacingAfter: 30,
        }),
      ];
      for (const img of item.otherAttachmentImages.slice(0, 6)) {
        otherChildren.push(
          ...buildCompactIssueImageParagraphs(`${img.fieldLabel} · ${img.filename}`, img, usableWidthPx - 60, 200)
        );
      }
      docChildren.push(
        new Table({
          layout: TableLayoutType.FIXED,
          columnWidths: [usableDxa],
          width: { size: usableDxa, type: WidthType.DXA },
          rows: [
            new TableRow({
              children: [
                new TableCell({
                  borders: cellBorders,
                  width: { size: usableDxa, type: WidthType.DXA },
                  margins: { top: 70, bottom: 70, left: 80, right: 80 },
                  children: otherChildren,
                }),
              ],
            }),
          ],
        })
      );
    }

    // Non-image attachments
    if (item.hasNonImageAttachments) {
      docChildren.push(
        new Table({
          layout: TableLayoutType.FIXED,
          columnWidths: [usableDxa],
          width: { size: usableDxa, type: WidthType.DXA },
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  borders: cellBorders,
                  width: { size: usableDxa, type: WidthType.DXA },
                  margins: { top: 60, bottom: 60, left: 90, right: 90 },
                  children: [
                    paraText('其他非图片附件 / Non-Image Files', { bold: true, size: 17, color: '475569', spacingAfter: 25 }),
                    ...item.nonImageAttachments.map((f) =>
                      paraText(`• ${f.filename} (${f.filesizeLabel})`, { size: 16, color: '1E293B', spacingAfter: 18 })
                    ),
                  ],
                }),
              ],
            }),
          ],
        })
      );
    }

    // History & Journals
    if (dataset.includeJournals && item.hasJournals) {
      const jWidths = computeDxaColumnWidths([22, 16, 62], usableDxa);
      docChildren.push(
        paraText('处理记录 / History & Journals', {
          bold: true,
          size: 18,
          color: primaryHex,
          spacingBefore: 80,
          spacingAfter: 30,
          keepNext: true,
        }),
        new Table({
          layout: TableLayoutType.FIXED,
          columnWidths: jWidths,
          width: { size: usableDxa, type: WidthType.DXA },
          rows: [
            new TableRow({
              tableHeader: true,
              cantSplit: true,
              children: [
                simpleCell('时间 / Time', { bg: META_LABEL, bold: true, size: 16, widthDxa: jWidths[0] }),
                simpleCell('人员 / User', { bg: META_LABEL, bold: true, size: 16, widthDxa: jWidths[1] }),
                simpleCell('变更与备注 / Details & Notes', { bg: META_LABEL, bold: true, size: 16, widthDxa: jWidths[2] }),
              ],
            }),
            ...item.journals.map((j) => {
              const notesText = cleanRichText(j.notes || '').trim();
              const combined = [j.changesSummary, notesText].filter(Boolean).join('\n') || '-';
              return new TableRow({
                cantSplit: true,
                children: [
                  simpleCell(j.createdOn, { size: 16, widthDxa: jWidths[0] }),
                  simpleCell(j.user, { size: 16, widthDxa: jWidths[1] }),
                  simpleCell(combined, { size: 16, widthDxa: jWidths[2] }),
                ],
              });
            }),
          ],
        })
      );
    }
  });

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: WORD_FONT, size: 19, color: '1E293B' },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { orientation: PageOrientation.PORTRAIT },
            margin: { top: 820, right: 800, bottom: 820, left: 800 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  runText(`${dataset.companyName} · ${dataset.projectTitle} | ${dataset.titleEn}`, {
                    size: 16,
                    color: '64748B',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  runText(`Generated on ${dataset.generatedDate}   |   Page `, { size: 16, color: '64748B' }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '64748B', font: WORD_FONT }),
                  runText(' / ', { size: 16, color: '64748B' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: '64748B', font: WORD_FONT }),
                ],
              }),
            ],
          }),
        },
        children: docChildren,
      },
    ],
  });

  const buf = await Packer.toBuffer(doc);
  return Buffer.from(buf);
}
