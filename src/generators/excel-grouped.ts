import ExcelJS from 'exceljs';
import { ExcelColumnSource, ExcelTemplateLayout } from '../config/excel-templates.js';
import { getIssueFieldValue } from '../redmine/normalizer.js';
import { NormalizedIssue, NormalizedMediaSlot, ProcessedImage, ReportDataset } from '../redmine/types.js';

const BLACK = '000000';

function thinBlackBorder(): Partial<ExcelJS.Borders> {
  return {
    top: { style: 'thin', color: { argb: BLACK } },
    left: { style: 'thin', color: { argb: BLACK } },
    bottom: { style: 'thin', color: { argb: BLACK } },
    right: { style: 'thin', color: { argb: BLACK } },
  };
}

function fitIntoBox(srcW: number, srcH: number, maxW: number, maxH: number): { width: number; height: number } {
  if (!srcW || !srcH) return { width: maxW, height: maxH };
  const ratio = Math.min(maxW / srcW, maxH / srcH, 1);
  return {
    width: Math.max(20, Math.round(srcW * ratio)),
    height: Math.max(20, Math.round(srcH * ratio)),
  };
}

export function formatSlashDate(raw?: string | null): string {
  if (!raw) return '';
  const m = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!m) return '';
  const yyyy = m[1];
  const mm = m[2].padStart(2, '0');
  const dd = m[3].padStart(2, '0');
  return `${yyyy}/${mm}/${dd}`;
}

function isIssueCompletedOrClosed(issue: NormalizedIssue): boolean {
  return issue.isClosed || /completed|已完成|已关闭/i.test(issue.status);
}

export function extractInlineImageRefs(text?: string | null): string[] {
  if (!text) return [];
  const refs: string[] = [];

  // 1. HTML <img ... src="...">
  const htmlImgRe = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let m: RegExpExecArray | null;
  while ((m = htmlImgRe.exec(text)) !== null) {
    const val = (m[1] || m[2] || m[3] || '').trim();
    if (val) refs.push(val);
  }

  // 2. Markdown ![alt](urlOrFilename)
  const mdImgRe = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  while ((m = mdImgRe.exec(text)) !== null) {
    const val = (m[1] || '').trim();
    if (val) refs.push(val);
  }

  // 3. Textile !filename.jpg! or !{width:100%}filename.jpg!
  const textileImgRe = /!(?:[<>={][^!]*?\})?([^\s!()<>"]+\.(?:jpe?g|png|gif|webp|bmp|tiff?))!/gi;
  while ((m = textileImgRe.exec(text)) !== null) {
    const val = (m[1] || '').trim();
    if (val) refs.push(val);
  }

  return refs;
}

function safeDecodeURIComponent(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

export function matchRefsToImages(refs: string[], pool: ProcessedImage[]): ProcessedImage[] {
  if (refs.length === 0 || pool.length === 0) return [];
  const matched: ProcessedImage[] = [];
  const seenIds = new Set<number>();

  for (const rawRef of refs) {
    const cleanRef = rawRef.split(/[?#]/)[0].trim();
    if (!cleanRef) continue;

    // Try matching /attachments/<id> or /attachments/download/<id>/...
    const attIdMatch = cleanRef.match(/\/attachments\/(?:download\/)?(\d+)(?:\/|$)/i);
    if (attIdMatch) {
      const targetId = Number(attIdMatch[1]);
      const byId = pool.find((img) => img.attachmentId === targetId);
      if (byId && !seenIds.has(byId.attachmentId)) {
        seenIds.add(byId.attachmentId);
        matched.push(byId);
        continue;
      }
    }

    const baseRaw = cleanRef.split(/[/\\]/).pop() ?? cleanRef;
    const baseDecoded = safeDecodeURIComponent(baseRaw).toLowerCase();
    const baseLower = baseRaw.toLowerCase();

    const byName = pool.find((img) => {
      const fn = (img.filename || '').trim().toLowerCase();
      return fn === baseLower || fn === baseDecoded;
    });

    if (byName && !seenIds.has(byName.attachmentId)) {
      seenIds.add(byName.attachmentId);
      matched.push(byName);
    }
  }

  return matched;
}

export function stripHtmlToPlainText(raw?: string | null): string {
  if (!raw) return '';
  let text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '');

  text = text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");

  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .trim();
}

function resolveCustomFieldValue(
  issue: NormalizedIssue,
  matchNames: string[],
  fallbackKey?: string
): string {
  const normalizedNames = matchNames.map((n) => n.trim().toLowerCase()).filter(Boolean);

  for (const target of normalizedNames) {
    const exact = issue.customFieldsList.find((cf) => cf.name.trim().toLowerCase() === target);
    if (exact && exact.value.trim()) return exact.value.trim();
  }

  for (const target of normalizedNames) {
    const partial = issue.customFieldsList.find((cf) => cf.name.trim().toLowerCase().includes(target));
    if (partial && partial.value.trim()) return partial.value.trim();
  }

  if (fallbackKey) {
    const fallbackVal = issue.customFieldsMap[fallbackKey];
    if (fallbackVal && fallbackVal.trim()) return fallbackVal.trim();
  }

  return '';
}

function resolveImageSlot(
  issue: NormalizedIssue,
  matchSlotNames: string[],
  fallbackSlotIndex?: number
): NormalizedMediaSlot | undefined {
  const customSlots = issue.mediaSlots.filter((s) => s.key !== '__attachments');
  const pool = customSlots.length > 0 ? customSlots : issue.mediaSlots;
  const targets = matchSlotNames.map((n) => n.trim().toLowerCase()).filter(Boolean);

  for (const target of targets) {
    const exact = pool.find((s) => s.label.trim().toLowerCase() === target);
    if (exact) return exact;
  }

  for (const target of targets) {
    const partial = pool.find((s) => s.label.trim().toLowerCase().includes(target));
    if (partial) return partial;
  }

  if (typeof fallbackSlotIndex === 'number' && fallbackSlotIndex >= 0 && fallbackSlotIndex < customSlots.length) {
    return customSlots[fallbackSlotIndex];
  }

  return undefined;
}

function buildIssueImagePool(issue: NormalizedIssue): ProcessedImage[] {
  const pool: ProcessedImage[] = [];
  const seen = new Set<number>();

  for (const slot of issue.mediaSlots) {
    for (const img of slot.images) {
      if (!seen.has(img.attachmentId)) {
        seen.add(img.attachmentId);
        pool.push(img);
      }
    }
  }
  for (const img of issue.allAttachmentImages ?? issue.otherAttachmentImages) {
    if (!seen.has(img.attachmentId)) {
      seen.add(img.attachmentId);
      pool.push(img);
    }
  }
  return pool;
}

function getLatestCleanJournalNote(issue: NormalizedIssue): string {
  for (let i = issue.journals.length - 1; i >= 0; i--) {
    const cleaned = stripHtmlToPlainText(issue.journals[i].notes);
    if (cleaned) return cleaned;
  }
  if (issue.latestNotes) {
    return stripHtmlToPlainText(issue.latestNotes.replace(/^\[[^\]]*\]\s*/, ''));
  }
  return '';
}

function deriveUnitProjectName(dataset: ReportDataset, template: ExcelTemplateLayout): string {
  if (dataset.unitProjectName?.trim()) {
    return dataset.unitProjectName.trim();
  }

  const unitMatchNames = template.unitField?.matchNames ?? ['Unit', '单元号', '单元', 'Area'];
  const unitFallbackKey = template.unitField?.fallbackKey ?? 'cf_6';
  const codes = new Set<string>();

  for (const issue of dataset.issues) {
    const raw = resolveCustomFieldValue(issue, unitMatchNames, unitFallbackKey);
    if (!raw) continue;
    const codeMatch = raw.match(/^([A-Za-z0-9-]+)(?=[\u4e00-\u9fa5\s]|$)/);
    codes.add(codeMatch ? codeMatch[1] : raw);
  }

  if (codes.size === 0) {
    return dataset.projectTitle || '';
  }

  return Array.from(codes)
    .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' }))
    .join('/');
}

function estimateTextLines(text: string, colWidth: number): number {
  if (!text) return 1;
  const effectiveWidth = Math.max(4, colWidth - 2);
  let total = 0;
  for (const paragraph of text.split(/\r?\n/)) {
    let visualLen = 0;
    for (const ch of paragraph) {
      visualLen += ch.charCodeAt(0) > 255 ? 2 : 1;
    }
    total += Math.max(1, Math.ceil(visualLen / effectiveWidth));
  }
  return total;
}

function resolveCellData(
  source: ExcelColumnSource,
  issue: NormalizedIssue,
  rowIndex0: number
): { value: string | number; images?: ProcessedImage[] } {
  switch (source.kind) {
    case 'index':
      return { value: rowIndex0 + 1 };
    case 'field': {
      const val = getIssueFieldValue(issue, source.fieldKey);
      if (source.fieldKey === 'description' && /<[^>]+>/.test(val)) {
        return { value: stripHtmlToPlainText(val) };
      }
      return { value: val };
    }
    case 'customField':
      return { value: resolveCustomFieldValue(issue, source.matchNames, source.fallbackKey) };
    case 'date': {
      const primary = getIssueFieldValue(issue, source.primaryField);
      const raw = primary || (source.fallbackField ? getIssueFieldValue(issue, source.fallbackField) : '');
      return { value: formatSlashDate(raw) };
    }
    case 'image': {
      const slot = resolveImageSlot(issue, source.matchSlotNames, source.fallbackSlotIndex);
      if (slot && slot.images.length > 0) {
        return { value: '', images: slot.images.slice(0, 3) };
      }

      const pool = buildIssueImagePool(issue);
      if (source.emptyFallback === 'latestJournalNote') {
        // 1. Try extracting inline pasted images from journals (newest first)
        for (let jIdx = issue.journals.length - 1; jIdx >= 0; jIdx--) {
          const notes = issue.journals[jIdx].notes;
          if (!notes) continue;
          const matched = matchRefsToImages(extractInlineImageRefs(notes), pool);
          if (matched.length > 0) {
            return { value: '', images: matched.slice(0, 3) };
          }
        }

        // 2. If closed/completed and no journal inline image, check unused regular attachments
        if (isIssueCompletedOrClosed(issue)) {
          const usedIds = new Set<number>();
          for (const s of issue.mediaSlots) {
            if (s.key !== '__attachments') {
              for (const img of s.images) usedIds.add(img.attachmentId);
            }
          }
          for (const descImg of matchRefsToImages(extractInlineImageRefs(issue.description), pool)) {
            usedIds.add(descImg.attachmentId);
          }
          const unusedAtts = (issue.allAttachmentImages ?? issue.otherAttachmentImages).filter(
            (img) => !usedIds.has(img.attachmentId)
          );
          if (unusedAtts.length > 0) {
            return { value: '', images: unusedAtts.slice(-2) };
          }
        }

        // 3. Fallback to clean plain text from latest non-empty journal note
        return { value: getLatestCleanJournalNote(issue) };
      }

      // Non-closure image slot (e.g. As-found): try inline images from issue description
      const descImages = matchRefsToImages(extractInlineImageRefs(issue.description), pool);
      if (descImages.length > 0) {
        return { value: '', images: descImages.slice(0, 2) };
      }

      return { value: '' };
    }
    case 'closureDate': {
      if (issue.closedOn) {
        return { value: formatSlashDate(issue.closedOn) };
      }
      if (isIssueCompletedOrClosed(issue)) {
        return { value: formatSlashDate(issue.updatedOn) };
      }
      return { value: '' };
    }
    case 'closureStatus':
      return {
        value: isIssueCompletedOrClosed(issue) ? source.closedText ?? '已完成' : source.openText ?? '未完成',
      };
    case 'blank':
    default:
      return { value: '' };
  }
}

export async function generateGroupedExcelReport(
  dataset: ReportDataset,
  template: ExcelTemplateLayout
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = dataset.preparedBy || 'Redmine Report Generator';
  workbook.created = new Date();

  const colCount = template.columns.length;
  const fontFamily = template.fontFamily || '宋体';
  const border = thinBlackBorder();

  const sheet = workbook.addWorksheet(template.sheetName || '问题汇总', {
    views: [{ state: 'frozen', ySplit: 3, showGridLines: true }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:3',
      margins: { left: 0.25, right: 0.25, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  });

  sheet.columns = template.columns.map((c) => ({ width: c.width }));

  // Row 1: Main Title (merged across A1..lastCol, no outer border)
  sheet.mergeCells(1, 1, 1, colCount);
  const titleRow = sheet.getRow(1);
  titleRow.height = 30;
  const titleCell = titleRow.getCell(1);
  titleCell.value = dataset.titleZh || template.defaultTitleZh;
  titleCell.font = { name: fontFamily, size: 14, bold: true, color: { argb: BLACK } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

  // Row 2: Grouped Parent Headers
  const groupRow = sheet.getRow(2);
  groupRow.height = 24;
  for (let c = 1; c <= colCount; c++) {
    groupRow.getCell(c).border = border;
  }

  const unitProjectName = deriveUnitProjectName(dataset, template);
  for (const gh of template.groupHeaders) {
    if (gh.endCol > gh.startCol) {
      sheet.mergeCells(2, gh.startCol, 2, gh.endCol);
    }
    const cell = groupRow.getCell(gh.startCol);
    const labelText = gh.label ?? (gh.kind === 'unitProject' ? template.unitProjectLabel ?? '单位工程名称：' : '');
    cell.value = gh.kind === 'unitProject' ? `${labelText}  ${unitProjectName}`.trimEnd() : labelText;
    cell.font = { name: fontFamily, size: 10, bold: true, color: { argb: BLACK } };
    const align = gh.align ?? 'center';
    cell.alignment = {
      vertical: 'middle',
      horizontal: align,
      indent: align === 'left' ? 1 : 0,
      wrapText: true,
    };
  }

  // Row 3: Leaf Column Headers
  const headerRow = sheet.getRow(3);
  headerRow.height = 28;
  template.columns.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.header;
    cell.font = { name: fontFamily, size: 10, bold: true, color: { argb: BLACK } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = border;
  });

  // Data Rows (starting at Row 4)
  for (let i = 0; i < dataset.issues.length; i++) {
    const issue = dataset.issues[i];
    const rowNum = 4 + i;
    const row = sheet.getRow(rowNum);
    const pendingCells: Array<{
      colIdx1Based: number;
      items: Array<{ img: ProcessedImage; width: number; height: number }>;
    }> = [];
    let maxLines = 1;
    let maxImageStackPt = 0;

    template.columns.forEach((col, cIdx) => {
      const colNum = cIdx + 1;
      const cell = row.getCell(colNum);
      const resolved = resolveCellData(col.source, issue, i);

      cell.value = resolved.value;
      cell.font = { name: fontFamily, size: 9.5, color: { argb: BLACK } };
      cell.border = border;
      cell.alignment = {
        vertical: 'middle',
        horizontal: col.align ?? 'center',
        wrapText: true,
      };

      const imgs = (resolved.images ?? []).filter((img) => img.thumb.buffer && img.thumb.buffer.length > 0);
      if (imgs.length > 0) {
        const perMaxH = imgs.length > 1 ? Math.min(template.imageCell.maxHeightPx, 106) : template.imageCell.maxHeightPx;
        const sized = imgs.map((img) => ({
          img,
          ...fitIntoBox(img.thumb.width, img.thumb.height, template.imageCell.maxWidthPx, perMaxH),
        }));
        const totalStackPx = sized.reduce((acc, s) => acc + s.height, 0) + (sized.length + 1) * 8;
        const stackPt = Math.ceil((totalStackPx * 72) / 96);
        if (stackPt > maxImageStackPt) maxImageStackPt = stackPt;
        pendingCells.push({ colIdx1Based: colNum, items: sized });
      } else if (typeof resolved.value === 'string' && resolved.value) {
        const lines = estimateTextLines(resolved.value, col.width);
        if (lines > maxLines) maxLines = lines;
      }
    });

    const textDrivenPt = Math.min(260, maxLines * 15 + 10);
    if (pendingCells.length > 0) {
      row.height = Math.max(template.imageCell.rowHeightPt, maxImageStackPt, textDrivenPt);
    } else {
      row.height = Math.max(30, textDrivenPt);
    }

    const totalRowPx = (row.height * 96) / 72;
    for (const group of pendingCells) {
      let yPx = 8;
      for (const item of group.items) {
        const imageId = workbook.addImage({
          buffer: item.img.thumb.buffer as unknown as ExcelJS.Buffer,
          extension: 'jpeg',
        });
        const rowFraction = Math.min(0.95, yPx / Math.max(1, totalRowPx));
        sheet.addImage(imageId, {
          tl: { col: group.colIdx1Based - 1 + 0.06, row: rowNum - 1 + rowFraction },
          ext: { width: item.width, height: item.height },
          editAs: 'oneCell',
        });
        yPx += item.height + 8;
      }
    }
  }

  if (colCount > 0) {
    sheet.autoFilter = {
      from: { row: 3, column: 1 },
      to: { row: Math.max(3, 3 + dataset.issues.length), column: colCount },
    };
  }

  const arrBuf = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}
