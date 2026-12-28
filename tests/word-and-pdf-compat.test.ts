import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { computeDxaColumnWidths, fitPx, generateLayoutWordReport } from '../src/generators/layout-word.js';
import { renderReportHtml } from '../src/generators/pdf.js';
import { computeDocxWalkingDepth, fitCm } from '../src/generators/word.js';
import { IssueMediaResult } from '../src/redmine/media.js';
import { buildReportDataset } from '../src/redmine/normalizer.js';
import { RedmineIssue, RedmineMetadata, ReportOptions, ReportTemplateLayout } from '../src/redmine/types.js';

describe('Word & PDF Cross-Platform Layout Compatibility', () => {
  it('computes exact DXA column widths summing to totalDxa without rounding drift', () => {
    const portrait = computeDxaColumnWidths([4, 4, 4], 10306);
    expect(portrait).toHaveLength(3);
    expect(portrait.reduce((a, b) => a + b, 0)).toBe(10306);

    const uneven = computeDxaColumnWidths([3, 5, 4], 15238);
    expect(uneven.reduce((a, b) => a + b, 0)).toBe(15238);
  });

  it('prevents upscaling small images in both fitPx and fitCm', () => {
    // 100x80 small screenshot inside 400x300 box should remain 100x80
    expect(fitPx(100, 80, 400, 300)).toEqual({ width: 100, height: 80 });
    // Large 1600x1200 image should still scale down cleanly
    expect(fitPx(1600, 1200, 400, 300)).toEqual({ width: 400, height: 300 });

    // 120x90 px at 96dpi is ~3.18x2.38 cm, must not upscale to 7.6cm
    const smallCm = fitCm(120, 90, 7.6, 5.8);
    expect(smallCm.width).toBeCloseTo(3.18, 1);
    expect(smallCm.height).toBeCloseTo(2.38, 1);

    // Large 1600x1200 px should fit inside 7.6x5.8 cm
    const largeCm = fitCm(1600, 1200, 7.6, 5.8);
    expect(largeCm.width).toBeLessThanOrEqual(7.6);
    expect(largeCm.height).toBeLessThanOrEqual(5.8);
  });

  it('generates layout DOCX with fixed DXA tables, eastAsia font, cantSplit/keepNext, and stripped HTML', async () => {
    const metadata: RedmineMetadata = {
      user: { id: 1, login: 'tester', name: 'Tester' },
      projects: [{ id: 1, identifier: 'demo', name: 'Demo Project' }],
      trackers: [{ id: 1, name: 'Punch' }],
      statuses: [{ id: 1, name: 'New', is_closed: false }],
      priorities: [{ id: 1, name: 'A' }],
      queries: [],
      customFields: [],
    };

    const rawIssues: RedmineIssue[] = [
      {
        id: 701,
        project: { id: 1, name: 'Demo Project' },
        tracker: { id: 1, name: 'Punch' },
        status: { id: 1, name: 'New', is_closed: false },
        priority: { id: 1, name: 'A' },
        author: { id: 1, name: 'Tester' },
        subject: '管道保温层破损',
        description: '<p>现场发现<strong>保温层脱落</strong><br/>需尽快修复</p>',
        created_on: '2026-12-01T00:00:00Z',
        updated_on: '2026-12-02T00:00:00Z',
        journals: [
          {
            id: 1,
            user: { id: 1, name: 'Engineer' },
            created_on: '2026-12-02T08:00:00Z',
            notes: '<p>已安排承包商返工</p>',
          },
        ],
      },
    ];

    const layout: ReportTemplateLayout = {
      version: 1,
      name: 'Compat Test Layout',
      page: {
        orientation: 'portrait',
        showCover: true,
        showCoverSignature: true,
        showSummary: true,
        cardPageMode: 'flow',
        accentColor: '#1b365d',
      },
      cardHeader: { show: true, showBadges: true },
      cardRows: [
        {
          id: 'r1',
          blocks: [
            { id: 'b1', kind: 'field', fieldKey: 'description', label: '详细描述', colSpan: 8 },
            { id: 'b2', kind: 'field', fieldKey: 'status', label: '状态', colSpan: 4 },
          ],
        },
        {
          id: 'r2',
          blocks: [{ id: 'b3', kind: 'journals', label: '历史记录', colSpan: 12 }],
        },
      ],
    };

    const options: ReportOptions = {
      titleZh: '兼容性测试报告',
      titleEn: 'Compatibility Test Report',
      groupBy: 'none',
      splitByGroup: false,
      includeJournals: true,
      formats: ['docx', 'pdf'],
      columns: [{ key: 'id', labelZh: '编号', labelEn: 'ID' }],
      templateLayout: layout,
    };

    const dataset = buildReportDataset(
      rawIssues,
      new Map<number, IssueMediaResult>(),
      metadata,
      options,
      'https://redmine.example.com'
    );

    const docxBuf = await generateLayoutWordReport(dataset, layout);
    const zip = await JSZip.loadAsync(docxBuf);
    const docXml = await zip.file('word/document.xml')!.async('string');

    expect(docXml).toContain('w:tblLayout w:type="fixed"');
    expect(docXml).toContain('w:eastAsia="Microsoft YaHei"');
    expect(docXml).toContain('w:cantSplit');
    expect(docXml).toContain('w:keepNext');
    expect(docXml).toContain('现场发现保温层脱落');
    expect(docXml).toContain('已安排承包商返工');
    expect(docXml).not.toContain('&lt;p&gt;');
    expect(docXml).not.toContain('&lt;strong&gt;');

    // Verify unified PDF margins and pagination rules in layout HTML
    const html = await renderReportHtml(dataset);
    expect(html).toContain('margin: 15mm 11mm 15mm 11mm;');
    expect(html).toContain('.designer-grid-row');
    expect(html).toContain('break-inside: avoid;');
    expect(html).toContain('.issue-card-header');
    expect(html).toContain('break-after: avoid;');
  });

  it('scales docx-templates maximumWalkingDepth for large issue datasets to prevent false infinite-loop errors', () => {
    const smallDepth = computeDocxWalkingDepth({ issues: [] });
    expect(smallDepth).toBe(1_000_000);

    const largeIssues = Array.from({ length: 1200 }, () => ({
      customFieldsList: Array.from({ length: 8 }, () => ({ key: 'cf', name: 'k', value: 'v' })),
      journals: Array.from({ length: 3 }, () => ({ id: 1, user: 'u', createdOn: '', notes: '', changesSummary: '' })),
      otherAttachmentImages: [],
    })) as never;
    const largeDepth = computeDocxWalkingDepth({ issues: largeIssues });
    expect(largeDepth).toBeGreaterThan(10_000_000);
    expect(largeDepth).toBeLessThanOrEqual(50_000_000);
  });
});
