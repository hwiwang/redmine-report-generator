import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { generateExcelReport } from '../src/generators/excel.js';
import {
  estimateTextLines,
  sanitizeExcelSheetName,
  sanitizeExcelText,
  stripHtmlToPlainText,
} from '../src/generators/excel-utils.js';
import { renderReportHtml } from '../src/generators/pdf.js';
import { buildReportDataset } from '../src/redmine/normalizer.js';
import { IssueMediaResult } from '../src/redmine/media.js';
import { RedmineIssue, RedmineMetadata, ReportOptions } from '../src/redmine/types.js';

describe('Excel Utils & Hardening + Landscape Cover CSS', () => {
  it('guards formula prefixes while preserving signed numbers and plain text', () => {
    expect(sanitizeExcelText('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(sanitizeExcelText('+cmd|calc')).toBe("'+cmd|calc");
    expect(sanitizeExcelText('- 管道法兰渗漏')).toBe("'- 管道法兰渗漏");
    expect(sanitizeExcelText('@mention')).toBe("'@mention");
    expect(sanitizeExcelText('\t=HYPERLINK("x")')).toBe("'\t=HYPERLINK(\"x\")");

    // Legitimate signed numbers and normal text stay untouched
    expect(sanitizeExcelText('-12.5')).toBe('-12.5');
    expect(sanitizeExcelText('+100')).toBe('+100');
    expect(sanitizeExcelText('普通中文描述')).toBe('普通中文描述');
    expect(sanitizeExcelText('')).toBe('');
  });

  it('sanitizes worksheet names per OOXML constraints', () => {
    expect(sanitizeExcelSheetName("  'A/B:C*D?E[F]G\\H'  ")).toBe('A B C D E F G H');
    expect(sanitizeExcelSheetName('A'.repeat(40))).toHaveLength(31);
    expect(sanitizeExcelSheetName('///???', 'Fallback')).toBe('Fallback');
  });

  it('estimates wrapped lines accurately for CJK and ASCII text', () => {
    expect(estimateTextLines('short', 20)).toBe(1);
    expect(estimateTextLines('这是一段非常长的中文工程整改说明文本用于测试自动换行的估算结果', 16)).toBeGreaterThan(2);
    expect(stripHtmlToPlainText('<p>第一行<br/>第二行 &amp; &quot;测试&quot;</p>')).toBe('第一行\n第二行 & "测试"');
  });

  it('applies dynamic row height, print setup, HTML stripping, and formula guard in default Excel report', async () => {
    const metadata: RedmineMetadata = {
      user: { id: 1, login: 'tester', name: 'Tester' },
      projects: [{ id: 1, identifier: 'demo', name: 'Demo Project' }],
      trackers: [{ id: 1, name: 'Punch' }],
      statuses: [{ id: 1, name: 'New', is_closed: false }],
      priorities: [{ id: 1, name: 'Normal' }],
      queries: [],
      customFields: [],
    };

    const longHtmlDesc =
      '<p>=SUM(A1:A10) 危险前缀测试</p><p>' +
      '现场检查发现法兰螺栓紧固力矩不足需要重新校核并记录。'.repeat(6) +
      '</p>';

    const rawIssues: RedmineIssue[] = [
      {
        id: 101,
        project: { id: 1, name: 'Demo Project' },
        tracker: { id: 1, name: 'Punch' },
        status: { id: 1, name: 'New', is_closed: false },
        priority: { id: 1, name: 'Normal' },
        author: { id: 1, name: 'Tester' },
        subject: '- 管道支架防腐层破损',
        description: longHtmlDesc,
        created_on: '2026-12-01T00:00:00Z',
        updated_on: '2026-12-02T00:00:00Z',
      },
    ];

    const options: ReportOptions = {
      titleZh: '通用工程报告',
      titleEn: 'General Engineering Report',
      groupBy: 'none',
      splitByGroup: false,
      includeJournals: false,
      formats: ['xlsx'],
      columns: [
        { key: 'id', labelZh: '编号', labelEn: 'ID', width: 10 },
        { key: 'subject', labelZh: '主题', labelEn: 'Subject', width: 28 },
        { key: 'description', labelZh: '描述', labelEn: 'Description', width: 24 },
      ],
    };

    const dataset = buildReportDataset(
      rawIssues,
      new Map<number, IssueMediaResult>(),
      metadata,
      options,
      'https://redmine.example.com'
    );
    const buf = await generateExcelReport(dataset);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);

    const summary = wb.worksheets[0];
    const reg = wb.worksheets[1];

    expect(summary.pageSetup.orientation).toBe('portrait');
    expect(summary.pageSetup.fitToWidth).toBe(1);
    expect(reg.pageSetup.orientation).toBe('landscape');
    expect(reg.pageSetup.fitToWidth).toBe(1);
    expect(reg.pageSetup.printTitlesRow).toBe('1:1');

    // Formula prefix guarded & HTML stripped
    expect(reg.getCell('B2').value).toBe("'- 管道支架防腐层破损");
    const descVal = String(reg.getCell('C2').value);
    expect(descVal.startsWith("'=SUM(A1:A10)")).toBe(true);
    expect(descVal).not.toContain('<p>');

    // Dynamic row height grew beyond the old hardcoded 28pt
    expect(reg.getRow(2).height).toBeGreaterThan(60);
    expect(reg.getRow(2).height).toBeLessThanOrEqual(409);

    // Default PDF template injects landscape cover override CSS when orientation=landscape
    const landscapeHtml = await renderReportHtml(dataset, undefined, undefined, { orientation: 'landscape' });
    expect(landscapeHtml).toContain('@page { size: A4 landscape;');
    expect(landscapeHtml).toContain('.cover-page { min-height: 172mm;');

    const portraitHtml = await renderReportHtml(dataset, undefined, undefined, { orientation: 'portrait' });
    expect(portraitHtml).not.toContain('min-height: 172mm');
  });
});
