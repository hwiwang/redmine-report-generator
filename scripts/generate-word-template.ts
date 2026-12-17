import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

const PRIMARY = '1B365D';
const SUB_HEADER = 'EBF3FA';
const META_LABEL = 'F1F5F9';
const BORDER_COLOR = 'CBD5E1';

const cellBorders = {
  top: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  left: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
  right: { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR },
};

function cmdRun(text: string, opts?: { bold?: boolean; size?: number; color?: string }): TextRun {
  return new TextRun({
    text,
    bold: opts?.bold ?? false,
    size: opts?.size ?? 19,
    color: opts?.color ?? '1E293B',
    font: 'Microsoft YaHei',
  });
}

function cmdPara(text: string, opts?: {
  bold?: boolean;
  size?: number;
  color?: string;
  align?: (typeof AlignmentType)[keyof typeof AlignmentType];
  spacingAfter?: number;
  spacingBefore?: number;
  pageBreakBefore?: boolean;
}): Paragraph {
  return new Paragraph({
    alignment: opts?.align,
    pageBreakBefore: opts?.pageBreakBefore,
    spacing: {
      before: opts?.spacingBefore ?? 0,
      after: opts?.spacingAfter ?? 80,
    },
    children: [cmdRun(text, opts)],
  });
}

function makeCell(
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
    margins: { top: 70, bottom: 70, left: 100, right: 100 },
    children: lines.map(
      (line) =>
        new Paragraph({
          alignment: opts?.align ?? AlignmentType.LEFT,
          spacing: { before: 0, after: lines.length > 1 ? 30 : 0 },
          children: [
            cmdRun(line, {
              bold: opts?.bold,
              color: opts?.color,
              size: opts?.size ?? 18,
            }),
          ],
        })
    ),
  });
}

function cmdRow(cmd: string, columnSpan: number): TableRow {
  return new TableRow({
    children: [
      new TableCell({
        columnSpan,
        children: [
          new Paragraph({
            spacing: { before: 0, after: 0 },
            children: [new TextRun({ text: cmd, size: 16 })],
          }),
        ],
      }),
    ],
  });
}

export async function generateDefaultWordTemplate(outputPath?: string): Promise<string> {
  const targetPath = outputPath ?? path.resolve(process.cwd(), 'templates', 'word', 'report-template.docx');
  await fs.mkdir(path.dirname(targetPath), { recursive: true });

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: 'Microsoft YaHei',
            size: 19,
            color: '1E293B',
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            margin: { top: 900, right: 850, bottom: 900, left: 850 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  cmdRun('{{companyName}} · {{projectTitle}} | {{titleEn}}', {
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
                  cmdRun('Generated on {{generatedDate}}   |   Page ', { size: 16, color: '64748B' }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '64748B', font: 'Microsoft YaHei' }),
                  cmdRun(' / ', { size: 16, color: '64748B' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: '64748B', font: 'Microsoft YaHei' }),
                ],
              }),
            ],
          }),
        },
        children: [
          // === COVER PAGE ===
          cmdPara('{{companyName}}  |  {{projectTitle}}', {
            bold: true,
            size: 24,
            color: PRIMARY,
            spacingAfter: 240,
          }),
          cmdPara('ENGINEERING INSPECTION & CLOSURE REPORT', {
            bold: true,
            size: 20,
            color: '2B6CB0',
            spacingBefore: 400,
            spacingAfter: 120,
          }),
          cmdPara('{{titleZh}}', {
            bold: true,
            size: 40,
            color: '0F172A',
            spacingAfter: 80,
          }),
          cmdPara('{{titleEn}}', {
            bold: true,
            size: 28,
            color: PRIMARY,
            spacingAfter: 120,
          }),
          cmdPara('{{subtitle}}', {
            size: 21,
            color: '475569',
            spacingAfter: 360,
          }),

          // Cover KPI table
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('总项数 / Total', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
                  makeCell('未关闭 / Open', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
                  makeCell('待验证 / Completed', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
                  makeCell('已关闭 / Closed', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
                  makeCell('关闭率 / Rate', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 20 }),
                ],
              }),
              new TableRow({
                children: [
                  makeCell('{{stats.total}}', { bold: true, size: 24, align: AlignmentType.CENTER }),
                  makeCell('{{stats.openCount}}', { bold: true, size: 24, align: AlignmentType.CENTER, color: '1E40AF' }),
                  makeCell('{{stats.completedCount}}', { bold: true, size: 24, align: AlignmentType.CENTER, color: '3730A3' }),
                  makeCell('{{stats.closedCount}}', { bold: true, size: 24, align: AlignmentType.CENTER, color: '166534' }),
                  makeCell('{{stats.closureRate}}', { bold: true, size: 24, align: AlignmentType.CENTER, color: '0F766E' }),
                ],
              }),
            ],
          }),
          cmdPara('', { spacingAfter: 200 }),

          // Cover Metadata Table
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('项目名称 / Project', { bg: META_LABEL, bold: true, widthPct: 22 }),
                  makeCell('{{projectTitle}}', { widthPct: 28 }),
                  makeCell('生成日期 / Generated', { bg: META_LABEL, bold: true, widthPct: 22 }),
                  makeCell('{{generatedAt}}', { widthPct: 28 }),
                ],
              }),
              new TableRow({
                children: [
                  makeCell('数据来源 / Source', { bg: META_LABEL, bold: true }),
                  makeCell('{{redmineUrl}}'),
                  makeCell('编制人 / Prepared By', { bg: META_LABEL, bold: true }),
                  makeCell('{{preparedBy}}'),
                ],
              }),
              new TableRow({
                children: [
                  makeCell('分组维度 / Grouped By', { bg: META_LABEL, bold: true }),
                  makeCell('{{groupByLabel}}'),
                  makeCell('筛选条件 / Filter', { bg: META_LABEL, bold: true }),
                  makeCell('{{filterSummary}}'),
                ],
              }),
            ],
          }),
          cmdPara('', { spacingAfter: 360 }),

          // Signature Table
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('{{coverSig1}}', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 33 }),
                  makeCell('{{coverSig2}}', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 33 }),
                  makeCell('{{coverSig3}}', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.CENTER, widthPct: 34 }),
                ],
              }),
              new TableRow({
                children: [
                  makeCell('姓名/Name: {{coverSig1Name}}\n日期/Date: {{coverSig1Date}}'),
                  makeCell('姓名/Name: _____________\n日期/Date: _____________'),
                  makeCell('姓名/Name: _____________\n日期/Date: _____________'),
                ],
              }),
            ],
          }),

          // === SUMMARY PAGE ===
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [new PageBreak(), cmdRun('1. 统计汇总 / Executive Summary', { bold: true, size: 28, color: PRIMARY })],
            spacing: { after: 160 },
          }),

          cmdPara('1.1 按分组统计 / Breakdown ({{groupByLabel}})', { bold: true, size: 22, color: PRIMARY, spacingAfter: 80 }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  makeCell('分组 / Group', { bg: PRIMARY, color: 'FFFFFF', bold: true, widthPct: 38 }),
                  makeCell('总数 / Total', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 12 }),
                  makeCell('未关闭 / Open', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 13 }),
                  makeCell('待验证 / Completed', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 13 }),
                  makeCell('已关闭 / Closed', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 12 }),
                  makeCell('关闭率 / Rate', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 12 }),
                ],
              }),
              cmdRow('{{FOR row IN stats.byGroup}}', 6),
              new TableRow({
                children: [
                  makeCell('{{$row.name}}', { widthPct: 38 }),
                  makeCell('{{$row.total}}', { align: AlignmentType.RIGHT, widthPct: 12 }),
                  makeCell('{{$row.open}}', { align: AlignmentType.RIGHT, widthPct: 13 }),
                  makeCell('{{$row.completed}}', { align: AlignmentType.RIGHT, widthPct: 13 }),
                  makeCell('{{$row.closed}}', { align: AlignmentType.RIGHT, widthPct: 12 }),
                  makeCell('{{$row.closureRate}}', { align: AlignmentType.RIGHT, widthPct: 12 }),
                ],
              }),
              cmdRow('{{END-FOR row}}', 6),
            ],
          }),
          cmdPara('', { spacingAfter: 160 }),

          cmdPara('1.2 按状态统计 / By Status', { bold: true, size: 22, color: PRIMARY, spacingAfter: 80 }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  makeCell('状态 / Status', { bg: PRIMARY, color: 'FFFFFF', bold: true, widthPct: 40 }),
                  makeCell('总数 / Total', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 20 }),
                  makeCell('未关闭 / Open', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 20 }),
                  makeCell('已关闭 / Closed', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 20 }),
                ],
              }),
              cmdRow('{{FOR s IN stats.byStatus}}', 4),
              new TableRow({
                children: [
                  makeCell('{{$s.name}}', { widthPct: 40 }),
                  makeCell('{{$s.total}}', { align: AlignmentType.RIGHT, widthPct: 20 }),
                  makeCell('{{$s.open}}', { align: AlignmentType.RIGHT, widthPct: 20 }),
                  makeCell('{{$s.closed}}', { align: AlignmentType.RIGHT, widthPct: 20 }),
                ],
              }),
              cmdRow('{{END-FOR s}}', 4),
            ],
          }),

          // Dynamic Custom Breakdowns
          cmdPara('{{FOR bd IN stats.customBreakdowns}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
          cmdPara('{{$bd.title}}', { bold: true, size: 22, color: PRIMARY, spacingBefore: 120, spacingAfter: 80 }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  makeCell('{{$bd.label}}', { bg: PRIMARY, color: 'FFFFFF', bold: true, widthPct: 40 }),
                  makeCell('总数 / Total', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 15 }),
                  makeCell('未关闭 / Open', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 15 }),
                  makeCell('已关闭 / Closed', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 15 }),
                  makeCell('关闭率 / Rate', { bg: PRIMARY, color: 'FFFFFF', bold: true, align: AlignmentType.RIGHT, widthPct: 15 }),
                ],
              }),
              cmdRow('{{FOR b IN $bd.buckets}}', 5),
              new TableRow({
                children: [
                  makeCell('{{$b.name}}', { widthPct: 40 }),
                  makeCell('{{$b.total}}', { align: AlignmentType.RIGHT, widthPct: 15 }),
                  makeCell('{{$b.open}}', { align: AlignmentType.RIGHT, widthPct: 15 }),
                  makeCell('{{$b.closed}}', { align: AlignmentType.RIGHT, widthPct: 15 }),
                  makeCell('{{$b.closureRate}}', { align: AlignmentType.RIGHT, widthPct: 15 }),
                ],
              }),
              cmdRow('{{END-FOR b}}', 5),
            ],
          }),
          cmdPara('{{END-FOR bd}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),

          // === ISSUE DETAILS SECTION ===
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [new PageBreak(), cmdRun('2. 问题明细与图文记录 / Issue Details & Photos', { bold: true, size: 28, color: PRIMARY })],
            spacing: { after: 140 },
          }),

          cmdPara('{{FOR g IN groups}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),

          // Group Header Banner
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('分组 / Group: {{$g.name}}   (共 {{$g.total}} 项 | Open: {{$g.openCount}} | Closed: {{$g.closedCount}} | 关闭率: {{$g.closureRate}})', {
                    bg: PRIMARY,
                    color: 'FFFFFF',
                    bold: true,
                    size: 21,
                  }),
                ],
              }),
            ],
          }),
          cmdPara('', { spacingAfter: 80 }),

          cmdPara('{{FOR item IN $g.items}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),

          // Issue Header + Standard Fields Table
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('#{{$item.id}}  {{$item.subject}}', {
                    bg: SUB_HEADER,
                    color: PRIMARY,
                    bold: true,
                    size: 21,
                    columnSpan: 4,
                  }),
                ],
              }),
              new TableRow({
                children: [
                  makeCell('项目 / Project', { bg: META_LABEL, bold: true, widthPct: 20 }),
                  makeCell('{{$item.project}}', { widthPct: 30 }),
                  makeCell('类型 / Tracker', { bg: META_LABEL, bold: true, widthPct: 20 }),
                  makeCell('{{$item.tracker}}', { widthPct: 30 }),
                ],
              }),
              new TableRow({
                children: [
                  makeCell('状态 / Status', { bg: META_LABEL, bold: true }),
                  makeCell('{{$item.status}}'),
                  makeCell('等级 / Priority', { bg: META_LABEL, bold: true }),
                  makeCell('{{$item.priority}}'),
                ],
              }),
              new TableRow({
                children: [
                  makeCell('提出人 / Author', { bg: META_LABEL, bold: true }),
                  makeCell('{{$item.author}}'),
                  makeCell('责任人 / Assignee', { bg: META_LABEL, bold: true }),
                  makeCell('{{$item.assignedTo}}'),
                ],
              }),
              new TableRow({
                children: [
                  makeCell('发现日期 / Start', { bg: META_LABEL, bold: true, widthPct: 20 }),
                  makeCell('{{$item.startDate}}', { widthPct: 30 }),
                  makeCell('整改期限 / Due', { bg: META_LABEL, bold: true, widthPct: 20 }),
                  makeCell('{{$item.dueDate}}', { widthPct: 30 }),
                ],
              }),
              cmdRow('{{FOR p IN $item.customFieldsPairs}}', 4),
              new TableRow({
                children: [
                  makeCell('{{$p.leftName}}', { bg: META_LABEL, bold: true, widthPct: 20 }),
                  makeCell('{{$p.leftValue}}', { widthPct: 30 }),
                  makeCell('{{$p.rightName}}', { bg: META_LABEL, bold: true, widthPct: 20 }),
                  makeCell('{{$p.rightValue}}', { widthPct: 30 }),
                ],
              }),
              cmdRow('{{END-FOR p}}', 4),
            ],
          }),
          cmdPara('', { spacingAfter: 40 }),

          // Description
          cmdPara('{{IF $item.description}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
          cmdPara('详细说明 / Description: {{$item.description}}', { size: 18, color: '334155', spacingAfter: 60 }),
          cmdPara('{{END-IF}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),

          // Dynamic Media Slots (pairs of custom attachment fields)
          cmdPara('{{IF $item.hasAnyMediaSlots}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
          cmdPara('{{FOR pair IN $item.slotPairs}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('{{$pair.left.label}}', { bg: SUB_HEADER, color: PRIMARY, bold: true, align: AlignmentType.CENTER, widthPct: 50 }),
                  makeCell('{{IF $pair.right}}{{$pair.right.label}}{{END-IF}}', { bg: SUB_HEADER, color: PRIMARY, bold: true, align: AlignmentType.CENTER, widthPct: 50 }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({
                    borders: cellBorders,
                    width: { size: 50, type: WidthType.PERCENTAGE },
                    margins: { top: 80, bottom: 80, left: 80, right: 80 },
                    children: [
                      cmdPara('{{IF $pair.left.hasImage}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
                      cmdPara('{{IMAGE renderSideImg($pair.left.primary)}}', { align: AlignmentType.CENTER, spacingAfter: 40 }),
                      cmdPara('{{$pair.left.primary.filename}}', { align: AlignmentType.CENTER, size: 15, color: '64748B', spacingAfter: 0 }),
                      cmdPara('{{END-IF}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
                      cmdPara('{{IF !$pair.left.hasImage}}暂无照片 / No Photo{{END-IF}}', { align: AlignmentType.CENTER, size: 17, color: '94A3B8', spacingAfter: 0 }),
                    ],
                  }),
                  new TableCell({
                    borders: cellBorders,
                    width: { size: 50, type: WidthType.PERCENTAGE },
                    margins: { top: 80, bottom: 80, left: 80, right: 80 },
                    children: [
                      cmdPara('{{IF $pair.right && $pair.right.hasImage}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
                      cmdPara('{{IMAGE renderSideImg($pair.right.primary)}}', { align: AlignmentType.CENTER, spacingAfter: 40 }),
                      cmdPara('{{$pair.right.primary.filename}}', { align: AlignmentType.CENTER, size: 15, color: '64748B', spacingAfter: 0 }),
                      cmdPara('{{END-IF}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
                      cmdPara('{{IF $pair.right && !$pair.right.hasImage}}暂无照片 / No Photo{{END-IF}}', { align: AlignmentType.CENTER, size: 17, color: '94A3B8', spacingAfter: 0 }),
                    ],
                  }),
                ],
              }),
            ],
          }),
          cmdPara('{{END-FOR pair}}', { size: 16, color: 'FFFFFF', spacingAfter: 20 }),
          cmdPara('{{END-IF}}', { size: 16, color: 'FFFFFF', spacingAfter: 40 }),

          // Other Attachment Images
          cmdPara('{{IF $item.hasOtherImages}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
          cmdPara('其他附件图片 / Other Attachment Photos:', { bold: true, size: 18, color: PRIMARY, spacingAfter: 40 }),
          cmdPara('{{FOR img IN $item.otherAttachmentImages}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
          cmdPara('{{IMAGE renderWideImg($img)}}', { align: AlignmentType.CENTER, spacingAfter: 20 }),
          cmdPara('{{$img.fieldLabel}} - {{$img.filename}}', { align: AlignmentType.CENTER, size: 15, color: '64748B', spacingAfter: 60 }),
          cmdPara('{{END-FOR img}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
          cmdPara('{{END-IF}}', { size: 16, color: 'FFFFFF', spacingAfter: 20 }),

          // Optional Journals
          cmdPara('{{IF includeJournals && $item.hasJournals}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
          cmdPara('历史处理记录 / History & Journals:', { bold: true, size: 18, color: PRIMARY, spacingAfter: 40 }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  makeCell('时间 / Time', { bg: META_LABEL, bold: true, widthPct: 22 }),
                  makeCell('人员 / User', { bg: META_LABEL, bold: true, widthPct: 16 }),
                  makeCell('变更与备注 / Details & Notes', { bg: META_LABEL, bold: true, widthPct: 62 }),
                ],
              }),
              cmdRow('{{FOR j IN $item.journals}}', 3),
              new TableRow({
                children: [
                  makeCell('{{$j.createdOn}}', { widthPct: 22 }),
                  makeCell('{{$j.user}}', { widthPct: 16 }),
                  makeCell('{{$j.changesSummary}} {{$j.notes}}', { widthPct: 62 }),
                ],
              }),
              cmdRow('{{END-FOR j}}', 3),
            ],
          }),
          cmdPara('{{END-IF}}', { size: 16, color: 'FFFFFF', spacingAfter: 140 }),

          cmdPara('{{END-FOR item}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
          cmdPara('{{END-FOR g}}', { size: 16, color: 'FFFFFF', spacingAfter: 0 }),
        ],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  await fs.writeFile(targetPath, buffer);
  return targetPath;
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith('generate-word-template.ts')) {
  generateDefaultWordTemplate()
    .then((p) => console.log(`Generated Word template: ${p}`))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
