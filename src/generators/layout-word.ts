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

const BORDER_COLOR = 'CBD5E1';
const META_LABEL = 'F1F5F9';
const SUB_HEADER = 'EBF3FA';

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
    font: 'Microsoft YaHei',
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
  }
): Paragraph {
  return new Paragraph({
    alignment: opts?.align ?? AlignmentType.LEFT,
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
    widthPct?: number;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    columnSpan?: number;
  }
): TableCell {
  const lines = text.split('\n');
  return new TableCell({
    borders: cellBorders,
    columnSpan: opts?.columnSpan,
    width: opts?.widthPct ? { size: opts.widthPct, type: WidthType.PERCENTAGE } : undefined,
    shading: opts?.bg ? { type: ShadingType.CLEAR, fill: opts.bg, color: 'auto' } : undefined,
    margins: { top: 60, bottom: 60, left: 90, right: 90 },
    children: lines.map(
      (line) =>
        new Paragraph({
          alignment: opts?.align ?? AlignmentType.LEFT,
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

function buildStatTable(firstCol: string, buckets: StatBucket[], primaryHex: string): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: [
          simpleCell(firstCol, { bg: primaryHex, color: 'FFFFFF', bold: true, widthPct: 38 }),
          simpleCell('总数 / Total', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 12 }),
          simpleCell('未关闭 / Open', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 13 }),
          simpleCell('待验证 / Completed', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 13 }),
          simpleCell('已关闭 / Closed', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 12 }),
          simpleCell('关闭率 / Rate', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 12 }),
        ],
      }),
      ...buckets.map(
        (b, idx) =>
          new TableRow({
            children: [
              simpleCell(b.name, { bg: idx % 2 === 1 ? 'F8FAFC' : undefined }),
              simpleCell(String(b.total), { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined }),
              simpleCell(String(b.open), { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined }),
              simpleCell(String(b.completed), { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined }),
              simpleCell(String(b.closed), { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined }),
              simpleCell(b.closureRate, { align: AlignmentType.RIGHT, bg: idx % 2 === 1 ? 'F8FAFC' : undefined }),
            ],
          })
      ),
    ],
  });
}

function fitPx(srcW: number, srcH: number, maxWpx: number, maxHpx: number): { width: number; height: number } {
  if (!srcW || !srcH) return { width: Math.round(maxWpx), height: Math.round(maxHpx) };
  const ratio = Math.min(maxWpx / srcW, maxHpx / srcH);
  return {
    width: Math.max(40, Math.round(srcW * ratio)),
    height: Math.max(40, Math.round(srcH * ratio)),
  };
}

function buildBlockCell(
  issue: NormalizedIssue,
  block: TemplateBlock,
  widthPct: number,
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
    const val = getIssueFieldValue(issue, block.fieldKey || '').trim() || '-';
    for (const line of val.split('\n')) {
      children.push(paraText(line, { bold: block.bold, size: textSize, color: '0F172A', align, spacingAfter: 20 }));
    }
  } else if (block.kind === 'image') {
    const label = block.label || block.fieldKey || '图片 / Picture';
    children.push(
      paraText(label, { bold: true, size: 17, color: '1B365D', align: AlignmentType.CENTER, spacingAfter: 40 })
    );
    const imgs = resolveLayoutBlockImages(issue, block.fieldKey);
    const maxWpx = Math.max(120, usableWidthPx * (widthPct / 100) - 24);
    const maxHpx = Math.min(420, Math.max(90, block.imageHeightPx || 190));

    if (imgs.length === 0) {
      children.push(
        paraText('暂无照片 / No Photo', { size: 17, color: '94A3B8', align: AlignmentType.CENTER, spacingAfter: 40 })
      );
    } else {
      for (const img of imgs.slice(0, 4)) {
        if (img.medium.buffer && img.medium.buffer.length > 0) {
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
        const line = `[${j.createdOn}] ${j.user}: ${[j.changesSummary, j.notes].filter(Boolean).join(' | ')}`;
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
    width: { size: widthPct, type: WidthType.PERCENTAGE },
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

  const docChildren: Array<Paragraph | Table> = [];

  // === COVER PAGE ===
  if (layout.page.showCover) {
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
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              simpleCell('总项数 / Total', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
              simpleCell('未关闭 / Open', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
              simpleCell('待验证 / Completed', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
              simpleCell('已关闭 / Closed', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
              simpleCell('关闭率 / Rate', { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
            ],
          }),
          new TableRow({
            children: [
              simpleCell(String(dataset.stats.total), { bold: true, size: 24, align: AlignmentType.CENTER }),
              simpleCell(String(dataset.stats.openCount), { bold: true, size: 24, align: AlignmentType.CENTER, color: '1E40AF' }),
              simpleCell(String(dataset.stats.completedCount), { bold: true, size: 24, align: AlignmentType.CENTER, color: '3730A3' }),
              simpleCell(String(dataset.stats.closedCount), { bold: true, size: 24, align: AlignmentType.CENTER, color: '166534' }),
              simpleCell(dataset.stats.closureRate, { bold: true, size: 24, align: AlignmentType.CENTER, color: '0F766E' }),
            ],
          }),
        ],
      }),
      paraText('', { spacingAfter: 160 }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              simpleCell('项目名称 / Project', { bg: META_LABEL, bold: true, widthPct: 22 }),
              simpleCell(dataset.projectTitle, { widthPct: 28 }),
              simpleCell('生成日期 / Generated', { bg: META_LABEL, bold: true, widthPct: 22 }),
              simpleCell(dataset.generatedAt, { widthPct: 28 }),
            ],
          }),
          new TableRow({
            children: [
              simpleCell('数据来源 / Source', { bg: META_LABEL, bold: true }),
              simpleCell(dataset.redmineUrl),
              simpleCell('编制人 / Prepared By', { bg: META_LABEL, bold: true }),
              simpleCell(dataset.preparedBy),
            ],
          }),
          new TableRow({
            children: [
              simpleCell('分组维度 / Grouped By', { bg: META_LABEL, bold: true }),
              simpleCell(dataset.groupByLabel),
              simpleCell('筛选条件 / Filter', { bg: META_LABEL, bold: true }),
              simpleCell(dataset.filterSummary),
            ],
          }),
        ],
      })
    );

    if (layout.page.showCoverSignature) {
      docChildren.push(
        paraText('', { spacingAfter: 240 }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                simpleCell(dataset.coverSig1, { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 33 }),
                simpleCell(dataset.coverSig2, { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 33 }),
                simpleCell(dataset.coverSig3, { bg: primaryHex, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 34 }),
              ],
            }),
            new TableRow({
              children: [
                simpleCell(
                  dataset.coverSignAutoFillFirst
                    ? `姓名/Name: ${dataset.preparedBy}\n日期/Date: ${dataset.generatedDate}`
                    : '姓名/Name: _____________\n日期/Date: _____________'
                ),
                simpleCell('姓名/Name: _____________\n日期/Date: _____________'),
                simpleCell('姓名/Name: _____________\n日期/Date: _____________'),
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
        children: [
          ...(layout.page.showCover ? [new PageBreak()] : []),
          runText('1. 统计汇总 / Executive Summary', { bold: true, size: 28, color: primaryHex }),
        ],
        spacing: { after: 140 },
      }),
      paraText(`1.1 按分组统计 / Breakdown (${dataset.groupByLabel})`, { bold: true, size: 22, color: primaryHex, spacingAfter: 70 }),
      buildStatTable('分组 / Group', dataset.stats.byGroup, primaryHex),
      paraText('1.2 按状态统计 / By Status', { bold: true, size: 22, color: primaryHex, spacingBefore: 140, spacingAfter: 70 }),
      buildStatTable('状态 / Status', dataset.stats.byStatus, primaryHex),
      paraText('1.3 按等级统计 / By Priority', { bold: true, size: 22, color: primaryHex, spacingBefore: 140, spacingAfter: 70 }),
      buildStatTable('等级 / Priority', dataset.stats.byPriority, primaryHex)
    );

    for (const bd of dataset.stats.customBreakdowns) {
      docChildren.push(
        paraText(bd.title, { bold: true, size: 22, color: primaryHex, spacingBefore: 140, spacingAfter: 70 }),
        buildStatTable(bd.label, bd.buckets, primaryHex)
      );
    }
  }

  // === ISSUE DETAILS ===
  const sectionNum = layout.page.showSummary ? 2 : 1;
  const needsInitialBreak = layout.page.showCover || layout.page.showSummary;
  docChildren.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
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
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              simpleCell(
                `分组 / Group: ${group.name}   (共 ${group.total} 项 | Open: ${group.openCount} | Closed: ${group.closedCount} | 关闭率: ${group.closureRate})`,
                { bg: primaryHex, color: 'FFFFFF', bold: true, size: 20 }
              ),
            ],
          }),
        ],
      }),
      paraText('', { spacingAfter: 60 })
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
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  simpleCell(`#${item.id}  ${item.subject}${badgeText}`, {
                    bg: SUB_HEADER,
                    color: primaryHex,
                    bold: true,
                    size: 20,
                  }),
                ],
              }),
            ],
          })
        );
      }

      for (const row of layout.cardRows) {
        if (row.blocks.length === 0) continue;
        const totalSpan = row.blocks.reduce((sum, b) => sum + Math.max(1, b.colSpan || 1), 0);
        const cells = row.blocks.map((b) => {
          const pct = Math.max(8, Math.round((Math.max(1, b.colSpan || 1) / totalSpan) * 100));
          return buildBlockCell(item, b, pct, usableWidthPx);
        });
        docChildren.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [new TableRow({ children: cells })],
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
          run: { font: 'Microsoft YaHei', size: 19, color: '1E293B' },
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
                  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '64748B', font: 'Microsoft YaHei' }),
                  runText(' / ', { size: 16, color: '64748B' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: '64748B', font: 'Microsoft YaHei' }),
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
