export const EXCEL_MAX_ROW_HEIGHT_PT = 409;

const FORMULA_PREFIX_RE = /^[\t\r]*[=+\-@]/;
const PLAIN_SIGNED_NUMBER_RE = /^[+-]?\d+(?:\.\d+)?$/;

/**
 * Prevents Excel/WPS from interpreting user-supplied text starting with
 * =, +, -, @, tab, or CR as formulas (CSV/Excel formula injection guard),
 * while leaving legitimate signed numbers (e.g. "-12.5") untouched.
 */
export function sanitizeExcelText(raw: string): string {
  if (!raw) return raw;
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  if (PLAIN_SIGNED_NUMBER_RE.test(trimmed)) return raw;
  if (FORMULA_PREFIX_RE.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

/**
 * Sanitizes an Excel worksheet name per OOXML rules:
 * strips []:*?/\, trims leading/trailing single quotes, and caps length at 31 chars.
 */
export function sanitizeExcelSheetName(raw?: string, fallback = 'Sheet1'): string {
  const cleaned = (raw ?? '')
    .replace(/[\[\]:*?/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '')
    .slice(0, 31)
    .trim();
  return cleaned || fallback;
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

export function estimateTextLines(text: string, colWidth: number): number {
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
