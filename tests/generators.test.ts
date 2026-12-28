import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateDefaultWordTemplate } from '../scripts/generate-word-template.js';
import { generateExcelReport } from '../src/generators/excel.js';
import {
  closeSharedPdfBrowser,
  findBrowserExecutable,
  generatePdfReport,
  getPdfBrowserStats,
  renderReportHtml,
  rewriteTrustedFileImageUris,
} from '../src/generators/pdf.js';
import { generateWordReport } from '../src/generators/word.js';
import { IssueMediaResult, resizeToJpeg } from '../src/redmine/media.js';
import { buildReportDataset } from '../src/redmine/normalizer.js';
import { ProcessedImage, RedmineIssue, RedmineMetadata, ReportOptions, ReportTemplateLayout } from '../src/redmine/types.js';

let tmpDir = '';
let wordTplPath = '';

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'redmine-gen-test-'));
  wordTplPath = path.join(tmpDir, 'report-template.docx');
  await generateDefaultWordTemplate(wordTplPath);
});

afterAll(async () => {
  await closeSharedPdfBrowser();
  if (tmpDir) {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

async function makeProcessedImg(id: number, slotKey: string, fieldLabel: string): Promise<ProcessedImage> {
  const raw = await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 27, g: 54, b: 93 } },
  })
    .jpeg()
    .toBuffer();

  const [thumb, medium] = await Promise.all([
    resizeToJpeg(raw, 360, 270, 80),
    resizeToJpeg(raw, 1200, 900, 82),
  ]);

  return {
    attachmentId: id,
    filename: `photo-${id}.jpg`,
    fieldLabel,
    slotKey,
    thumb,
    medium,
  };
}

describe('Excel / Word / PDF generators (Universal Dynamic Slots)', () => {
  it('renders non-empty valid XLSX, DOCX, and PDF reports with dynamic custom breakdowns and media slots', async () => {
    const metadata: RedmineMetadata = {
      user: { id: 6, login: 'engineer01', name: '测试工程师' },
      projects: [{ id: 9, identifier: 'demo-findings', name: '[Demo Findings]' }],
      trackers: [{ id: 7, name: 'Finding' }],
      statuses: [
        { id: 1, name: 'New', is_closed: false },
        { id: 5, name: 'Closed', is_closed: true },
      ],
      priorities: [{ id: 13, name: 'D' }],
      queries: [],
      customFields: [
        { id: 3, name: 'Area', field_format: 'list' },
        { id: 4, name: 'Tag No.', field_format: 'string' },
        { id: 5, name: 'Discipline', field_format: 'list' },
        { id: 9, name: 'Closed picture', field_format: 'attachment' },
        { id: 10, name: 'As-found picture', field_format: 'attachment' },
      ],
    };

    const rawIssues: RedmineIssue[] = [
      {
        id: 17854,
        project: { id: 9, name: '[Demo Findings]' },
        tracker: { id: 7, name: 'Finding' },
        status: { id: 5, name: 'Closed', is_closed: true },
        priority: { id: 13, name: 'D' },
        author: { id: 23, name: '工程师A' },
        assigned_to: { id: 61, name: '施工单位-张工' },
        subject: '工艺区三层爬梯位置做标识',
        description: '现场标识不清，已整改完成。',
        start_date: '2026-11-24',
        due_date: '2026-11-25',
        created_on: '2026-11-24T08:00:00Z',
        updated_on: '2026-11-24T10:00:00Z',
        closed_on: '2026-11-24T10:00:00Z',
        custom_fields: [
          { id: 3, name: 'Area', value: 'C610' },
          { id: 4, name: 'Tag No.', value: 'TAG-101' },
          { id: 5, name: 'Discipline', value: 'PP' },
          { id: 10, name: 'As-found picture', value: '12342' },
          { id: 9, name: 'Closed picture', value: '12343' },
        ],
        journals: [
          {
            id: 1,
            user: { id: 1, name: '复查员B' },
            created_on: '2026-11-24T08:04:45Z',
            notes: '已复查确认整改闭环。',
            details: [{ property: 'attr', name: 'status_id', old_value: '1', new_value: '5' }],
          },
        ],
      },
      {
        id: 17855,
        project: { id: 9, name: '[Demo Findings]' },
        tracker: { id: 7, name: 'Finding' },
        status: { id: 1, name: 'New', is_closed: false },
        priority: { id: 13, name: 'D' },
        author: { id: 23, name: '工程师A' },
        subject: '成品仓库散水未施工完成',
        created_on: '2026-11-25T08:00:00Z',
        updated_on: '2026-11-25T08:00:00Z',
        custom_fields: [
          { id: 3, name: 'Area', value: 'C605' },
          { id: 5, name: 'Discipline', value: 'CV' },
        ],
      },
    ];

    const asFoundImg = await makeProcessedImg(12342, 'cf_10', 'As-found picture');
    const closedImg = await makeProcessedImg(12343, 'cf_9', 'Closed picture');
    const otherImg = await makeProcessedImg(12344, '__attachments', 'Attachments');

    const mediaMap = new Map<number, IssueMediaResult>();
    mediaMap.set(17854, {
      customImagesByKey: {
        cf_10: [asFoundImg],
        cf_9: [closedImg],
      },
      otherAttachmentImages: [otherImg],
      nonImageAttachments: [
        { id: 999, filename: 'checklist.pdf', filesize: 12345, filesizeLabel: '12.1 KB', contentUrl: 'https://example.com/checklist.pdf' },
      ],
    });

    const options: ReportOptions = {
      titleZh: '示例工程检查报告',
      titleEn: 'Demo Engineering Report',
      subtitle: 'Test Subtitle',
      groupBy: 'cf_3',
      splitByGroup: false,
      includeJournals: true,
      formats: ['xlsx', 'docx', 'pdf'],
      columns: [
        { key: 'id', labelZh: '编号', labelEn: 'ID', width: 10 },
        { key: 'status', labelZh: '状态', labelEn: 'Status', width: 14 },
        { key: 'cf_3', labelZh: 'Area', labelEn: 'Area', width: 16 },
        { key: 'cf_4', labelZh: 'Tag No.', labelEn: 'Tag No.', width: 16 },
        { key: 'subject', labelZh: '主题', labelEn: 'Subject', width: 32 },
      ],
    };

    const dataset = buildReportDataset(rawIssues, mediaMap, metadata, options, 'https://redmine.example.com');

    const xlsxBuf = await generateExcelReport(dataset);
    expect(xlsxBuf.subarray(0, 2).toString()).toBe('PK');
    expect(xlsxBuf.length).toBeGreaterThan(5000);

    const docxBuf = await generateWordReport(dataset, wordTplPath);
    expect(docxBuf.subarray(0, 2).toString()).toBe('PK');
    expect(docxBuf.includes(Buffer.from('word/media/'))).toBe(true);
    expect(docxBuf.length).toBeGreaterThan(10000);

    // Structural XML verification: ensure row loops expand vertically (never horizontally) and leave 0 unrendered commands
    const docxZip = await JSZip.loadAsync(docxBuf);
    const docXml = await docxZip.file('word/document.xml')!.async('string');
    expect(docXml).not.toContain('{{');
    expect(docXml).not.toContain('}}');

    const toPlain = (xml: string) => xml.replace(/<[^>]+>/g, '').replace(/\s+/g, '');
    const tables = docXml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/g) ?? [];
    const issueMetaTable = tables.find((t) => toPlain(t).includes('#17854'));
    expect(issueMetaTable).toBeDefined();
    const issueRows = issueMetaTable!.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) ?? [];
    // Title row (1 tc spanning 4) + 4 standard rows + 2 custom field pair rows (Area/Tag No. + Discipline/-) = 7 rows
    expect(issueRows.length).toBe(7);
    for (let rIdx = 1; rIdx < issueRows.length; rIdx++) {
      const cells = issueRows[rIdx].match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) ?? [];
      expect(cells.length).toBe(4);
    }
    const cfPairRow1Cells = (issueRows[5].match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) ?? []).map(toPlain);
    expect(cfPairRow1Cells).toEqual(['Area', 'C610', 'TagNo.', 'TAG-101']);
    const cfPairRow2Cells = (issueRows[6].match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) ?? []).map(toPlain);
    expect(cfPairRow2Cells).toEqual(['Discipline', 'PP', '', '']);

    if (findBrowserExecutable()) {
      // Verify file:// disk-backed medium images render and embed as real JPEG XObjects in PDF
      const fileImgPath1 = path.join(tmpDir, 'file-backed-asfound.jpg');
      const fileImgPath2 = path.join(tmpDir, 'file-backed-closed.jpg');
      const savedClosedBuf = closedImg.medium.buffer;
      await fs.writeFile(fileImgPath1, asFoundImg.medium.buffer);
      await fs.writeFile(fileImgPath2, savedClosedBuf);
      asFoundImg.medium.dataUri = pathToFileURL(fileImgPath1).href;
      asFoundImg.medium.buffer = Buffer.alloc(0);
      closedImg.medium.dataUri = pathToFileURL(fileImgPath2).href;
      closedImg.medium.buffer = Buffer.alloc(0);

      // Verify arbitrary untrusted file:// URI is never rewritten into loopback asset allowlist
      const untrustedCheck = rewriteTrustedFileImageUris(
        `<img src="${asFoundImg.medium.dataUri}" /><img src="file:///etc/hosts" />`,
        new Map([[asFoundImg.medium.dataUri, fileImgPath1]]),
        '/r-test/img/'
      );
      expect(untrustedCheck.html).toContain('/r-test/img/0.jpg');
      expect(untrustedCheck.html).toContain('file:///etc/hosts');
      expect(untrustedCheck.routeToAsset.size).toBe(1);

      const pdfBuf = await generatePdfReport(dataset, { orientation: 'portrait' });
      expect(pdfBuf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdfBuf.length).toBeGreaterThan(15000);
      const pdfLatin1 = pdfBuf.toString('latin1');
      const embeddedImageCount = (pdfLatin1.match(/\/Subtype\s*\/Image\b/g) ?? []).length;
      expect(embeddedImageCount).toBeGreaterThanOrEqual(3);
      expect(pdfLatin1).toContain('/DCTDecode');

      // Restore medium buffer for subsequent Word designer test while keeping file:// URI for PDF
      closedImg.medium.buffer = savedClosedBuf;
    }

    // Designer TemplateLayout rendering (HTML + native Word + Landscape PDF)
    const customLayout: ReportTemplateLayout = {
      version: 1,
      name: 'Designer Unit Test Layout',
      page: {
        orientation: 'landscape',
        showCover: true,
        showCoverSignature: false,
        showSummary: true,
        cardPageMode: 'one-per-page',
        accentColor: '#0f766e',
      },
      cardHeader: { show: true, showBadges: true },
      cardRows: [
        {
          id: 'r1',
          blocks: [
            { id: 'b1', kind: 'field', fieldKey: 'cf_3', label: '自定义区域标签', colSpan: 4 },
            { id: 'b2', kind: 'field', fieldKey: 'cf_4', label: '位号 Tag', colSpan: 4 },
            { id: 'b3', kind: 'text', label: '静态备注', staticText: '现场重点复查项', colSpan: 4, bold: true },
          ],
        },
        {
          id: 'r2',
          blocks: [
            { id: 'b4', kind: 'image', fieldKey: 'cf_10', label: '自定义整改前图', colSpan: 6, imageHeightPx: 210 },
            { id: 'b5', kind: 'image', fieldKey: 'cf_9', label: '自定义整改后图', colSpan: 6, imageHeightPx: 210 },
          ],
        },
        {
          id: 'r3',
          blocks: [
            { id: 'b6', kind: 'journals', label: '历史记录', colSpan: 12 },
          ],
        },
        {
          id: 'r4',
          blocks: [
            { id: 'b7', kind: 'signature', label: '工程师现场签字确认', colSpan: 12 },
          ],
        },
      ],
    };

    const designerDataset = buildReportDataset(
      rawIssues,
      mediaMap,
      metadata,
      { ...options, templateLayout: customLayout },
      'https://redmine.example.com'
    );

    const designerHtml = await renderReportHtml(designerDataset);
    expect(designerHtml).toContain('自定义区域标签');
    expect(designerHtml).toContain('现场重点复查项');
    expect(designerHtml).toContain('工程师现场签字确认');
    expect(designerHtml).toContain('designer-card-break');
    expect(designerHtml).toContain('grid-column: span 4');

    const designerDocxBuf = await generateWordReport(designerDataset);
    expect(designerDocxBuf.subarray(0, 2).toString()).toBe('PK');
    expect(designerDocxBuf.includes(Buffer.from('word/media/'))).toBe(true);
    expect(designerDocxBuf.length).toBeGreaterThan(10000);

    // Custom Cover Signatures (Default HTML/Word + Designer HTML/Word)
    const sigDataset = buildReportDataset(
      rawIssues,
      mediaMap,
      metadata,
      {
        ...options,
        subtitleField: 'cf_3',
        filterSummary: 'cf_3=C610 | cf_5=PP',
        coverSignatures: ['施工单位', '总承包商', '业主单位'],
        coverSignAutoFillFirst: false,
      },
      'https://redmine.example.com'
    );
    const sigDefaultHtml = await renderReportHtml(sigDataset);
    expect(sigDefaultHtml).toContain('<th>施工单位</th>');
    expect(sigDefaultHtml).toContain('<th>总承包商</th>');
    expect(sigDefaultHtml).toContain('<th>业主单位</th>');
    expect(sigDefaultHtml).toContain('<p class="cover-subtitle">Area：C605 / C610</p>');
    expect(sigDefaultHtml).toContain('<th>筛选条件 / Filter</th><td>Area：C610 | Discipline：PP</td>');
    expect(sigDefaultHtml).not.toContain('姓名/Name: 测试工程师');

    const sigDefaultDocx = await generateWordReport(sigDataset, wordTplPath);
    expect(sigDefaultDocx.subarray(0, 2).toString()).toBe('PK');
    expect(sigDefaultDocx.length).toBeGreaterThan(10000);

    const sigDesignerDataset = buildReportDataset(
      rawIssues,
      mediaMap,
      metadata,
      {
        ...options,
        templateLayout: {
          ...customLayout,
          page: { ...customLayout.page, showCoverSignature: true },
        },
        coverSignatures: ['施工单位', '总承包商', '业主单位'],
        coverSignAutoFillFirst: false,
      },
      'https://redmine.example.com'
    );
    const sigDesignerHtml = await renderReportHtml(sigDesignerDataset);
    expect(sigDesignerHtml).toContain('<th>施工单位</th>');
    expect(sigDesignerHtml).toContain('<th>总承包商</th>');
    expect(sigDesignerHtml).toContain('<th>业主单位</th>');

    const sigDesignerDocx = await generateWordReport(sigDesignerDataset);
    expect(sigDesignerDocx.subarray(0, 2).toString()).toBe('PK');
    expect(sigDesignerDocx.length).toBeGreaterThan(10000);

    if (findBrowserExecutable()) {
      const designerPdfBuf = await generatePdfReport(designerDataset);
      expect(designerPdfBuf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(designerPdfBuf.length).toBeGreaterThan(15000);
    }
  }, 60_000);

  it('renders sancha-siding 17-column grouped Excel report with merged headers, YYYY/MM/DD dates, embedded photos, and journal fallback', async () => {
    const metadata: RedmineMetadata = {
      user: { id: 6, login: 'engineer01', name: '工程师A' },
      projects: [{ id: 1, identifier: 'demo-punch', name: 'Punch (demo)' }],
      trackers: [{ id: 1, name: 'FWD Punch' }],
      statuses: [
        { id: 1, name: 'New', is_closed: false },
        { id: 3, name: 'Completed', is_closed: false },
        { id: 5, name: 'Closed', is_closed: true },
      ],
      priorities: [
        { id: 3, name: 'C' },
        { id: 4, name: 'B' },
      ],
      queries: [],
      customFields: [
        { id: 6, name: 'Unit', field_format: 'list' },
        { id: 7, name: 'As-found picture', field_format: 'attachment' },
        { id: 8, name: 'Closed picture', field_format: 'attachment' },
        { id: 9, name: 'Discipline', field_format: 'list' },
        { id: 10, name: 'Contractor', field_format: 'list' },
      ],
    };

    const rawIssues: RedmineIssue[] = [
      {
        id: 901,
        project: { id: 1, name: 'Punch (demo)' },
        tracker: { id: 1, name: 'FWD Punch' },
        status: { id: 5, name: 'Closed', is_closed: true },
        priority: { id: 3, name: 'C' },
        author: { id: 10, name: '工程师A' },
        subject: '前后双门未安装门禁设备',
        description: '增设门禁装置',
        start_date: '2026-10-10',
        due_date: '2026-10-30',
        created_on: '2026-10-10T01:00:00Z',
        updated_on: '2026-10-19T08:00:00Z',
        closed_on: '2026-10-19T08:00:00Z',
        custom_fields: [
          { id: 6, name: 'Unit', value: '201区域MCC' },
          { id: 9, name: 'Discipline', value: 'EL' },
          { id: 10, name: 'Contractor', value: '承包商A' },
          { id: 7, name: 'As-found picture', value: '2001' },
        ],
        journals: [
          {
            id: 11,
            user: { id: 10, name: '工程师A' },
            created_on: '2026-10-19T08:00:00Z',
            notes: '<p>没有门禁设计，该条关闭</p><br>',
          },
        ],
      },
      {
        id: 902,
        project: { id: 1, name: 'Punch (demo)' },
        tracker: { id: 1, name: 'FWD Punch' },
        status: { id: 3, name: 'Completed', is_closed: false },
        priority: { id: 4, name: 'B' },
        author: { id: 10, name: '工程师A' },
        subject: '前后双门无档鼠板',
        description: '增设档鼠板',
        start_date: '2026-10-10',
        due_date: '2026-10-20',
        created_on: '2026-10-10T02:00:00Z',
        updated_on: '2026-10-26T09:00:00Z',
        closed_on: null,
        custom_fields: [
          { id: 6, name: 'Unit', value: '102区域MCC' },
          { id: 9, name: 'Discipline', value: 'EL' },
          { id: 10, name: 'Contractor', value: '承包商B' },
          { id: 7, name: 'As-found picture', value: '2002' },
          { id: 8, name: 'Closed picture', value: '2003' },
        ],
      },
      {
        id: 903,
        project: { id: 1, name: 'Punch (demo)' },
        tracker: { id: 1, name: 'FWD Punch' },
        status: { id: 1, name: 'New', is_closed: false },
        priority: { id: 4, name: 'B' },
        author: { id: 10, name: '工程师A' },
        subject: '配电柜接地标识缺失',
        description: '补充接地铜牌标识',
        start_date: '2026-10-12',
        due_date: '2026-10-28',
        created_on: '2026-10-12T02:00:00Z',
        updated_on: '2026-10-12T02:00:00Z',
        custom_fields: [
          { id: 6, name: 'Unit', value: '101区域变电站' },
          { id: 9, name: 'Discipline', value: 'EL' },
          { id: 10, name: 'Contractor', value: '承包商C' },
        ],
      },
      {
        id: 904,
        project: { id: 1, name: 'Punch (demo)' },
        tracker: { id: 1, name: 'FWD Punch' },
        status: { id: 5, name: 'Closed', is_closed: true },
        priority: { id: 4, name: 'B' },
        author: { id: 10, name: '工程师B' },
        subject: 'AH45、AH48进线电缆接头拧压',
        description: '',
        start_date: '2026-10-12',
        due_date: '2026-10-20',
        created_on: '2026-10-12T03:00:00Z',
        updated_on: '2026-10-19T10:00:00Z',
        closed_on: '2026-10-19T10:00:00Z',
        custom_fields: [
          { id: 6, name: 'Unit', value: '101区域变电站' },
          { id: 9, name: 'Discipline', value: 'EL' },
          { id: 10, name: 'Contractor', value: '承包商B' },
          { id: 7, name: 'As-found picture', value: '2004' },
        ],
        journals: [
          {
            id: 12,
            user: { id: 10, name: '工程师B' },
            created_on: '2026-10-19T10:00:00Z',
            notes: '<img style="width: 1440px;" src="clipboard-202610181443-9jhuq.jpg"><br><img style="width: 1440px;" src="clipboard-202610181443-xsqhn.jpg"><br>',
          },
        ],
      },
    ];

    const img1 = await makeProcessedImg(2001, 'cf_7', 'As-found picture');
    const img2 = await makeProcessedImg(2002, 'cf_7', 'As-found picture');
    const img3 = await makeProcessedImg(2003, 'cf_8', 'Closed picture');
    const img4 = await makeProcessedImg(2004, 'cf_7', 'As-found picture');
    const pasted1 = { ...(await makeProcessedImg(2005, '__attachments', 'Attachments')), filename: 'clipboard-202610181443-9jhuq.jpg' };
    const pasted2 = { ...(await makeProcessedImg(2006, '__attachments', 'Attachments')), filename: 'clipboard-202610181443-xsqhn.jpg' };

    const mediaMap = new Map<number, IssueMediaResult>();
    mediaMap.set(901, { customImagesByKey: { cf_7: [img1] }, otherAttachmentImages: [], nonImageAttachments: [] });
    mediaMap.set(902, {
      customImagesByKey: { cf_7: [img2], cf_8: [img3] },
      otherAttachmentImages: [],
      nonImageAttachments: [],
    });
    mediaMap.set(904, {
      customImagesByKey: { cf_7: [img4] },
      otherAttachmentImages: [pasted1, pasted2],
      nonImageAttachments: [],
    });

    const titleZh = '示例工程项目“三查四定”问题汇总表';
    const options: ReportOptions = {
      titleZh,
      titleEn: 'MCC Three-Check Four-Fix Summary',
      groupBy: 'none',
      splitByGroup: false,
      includeJournals: true,
      formats: ['xlsx'],
      excelTemplate: 'sancha-siding',
      columns: [{ key: 'id', labelZh: '编号', labelEn: 'ID' }],
    };

    const dataset = buildReportDataset(rawIssues, mediaMap, metadata, options, 'https://redmine-site2.example.com/project');
    const buf = await generateExcelReport(dataset);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);

    expect(wb.worksheets.length).toBe(1);
    const sheet = wb.worksheets[0];
    expect(sheet.name).toBe('问题汇总');
    expect(sheet.getCell('A1').value).toBe(titleZh);

    expect(String(sheet.getCell('A2').value)).toContain('单位工程名称：');
    expect(String(sheet.getCell('A2').value)).toContain('101/102/201');
    expect(sheet.getCell('E2').value).toBe('缺失内容');
    expect(sheet.getCell('G2').value).toBe('整改发起');
    expect(sheet.getCell('J2').value).toBe('整改要求');
    expect(sheet.getCell('L2').value).toBe('整改闭环');
    expect(sheet.getCell('O2').value).toBe('责任确认（签字）');

    const row3Headers = Array.from({ length: 17 }, (_, idx) => sheet.getRow(3).getCell(idx + 1).value);
    expect(row3Headers).toEqual([
      '序号',
      '单元号',
      '提出专业',
      '检查日期',
      '需整改项目',
      '缺失照片',
      '提出人',
      '整改方案',
      '等级',
      '计划完成日期',
      '责任整改单位',
      '整改完成图片',
      '整改时间',
      '结案标注（已完成/未完成）',
      '施工单位',
      '总承包商',
      '业主单位',
    ]);

    // Row 4 (issue 901): Closed, journal fallback text, YYYY/MM/DD dates
    expect(sheet.getCell('A4').value).toBe(1);
    expect(sheet.getCell('B4').value).toBe('201区域MCC');
    expect(sheet.getCell('C4').value).toBe('EL');
    expect(sheet.getCell('D4').value).toBe('2026/10/10');
    expect(sheet.getCell('E4').value).toBe('前后双门未安装门禁设备');
    expect(sheet.getCell('G4').value).toBe('工程师A');
    expect(sheet.getCell('H4').value).toBe('增设门禁装置');
    expect(sheet.getCell('I4').value).toBe('C');
    expect(sheet.getCell('J4').value).toBe('2026/10/30');
    expect(sheet.getCell('K4').value).toBe('承包商A');
    expect(sheet.getCell('L4').value).toBe('没有门禁设计，该条关闭');
    expect(sheet.getCell('M4').value).toBe('2026/10/19');
    expect(sheet.getCell('N4').value).toBe('已完成');
    expect(sheet.getCell('O4').value).toBe('');
    expect(sheet.getCell('P4').value).toBe('');
    expect(sheet.getCell('Q4').value).toBe('');

    // Row 5 (issue 902): Completed, updated_on fallback for 整改时间, embedded Closed image
    expect(sheet.getCell('A5').value).toBe(2);
    expect(sheet.getCell('L5').value).toBe('');
    expect(sheet.getCell('M5').value).toBe('2026/10/26');
    expect(sheet.getCell('N5').value).toBe('已完成');

    // Row 6 (issue 903): New, open closure status, blank closure date
    expect(sheet.getCell('A6').value).toBe(3);
    expect(sheet.getCell('M6').value).toBe('');
    expect(sheet.getCell('N6').value).toBe('未完成');

    // Row 7 (issue 904): Closed, two pasted clipboard <img> tags in journal notes resolved to embedded photos (no raw HTML)
    expect(sheet.getCell('A7').value).toBe(4);
    expect(sheet.getCell('L7').value).toBe('');
    expect(sheet.getCell('N7').value).toBe('已完成');
    expect(sheet.getRow(7).height).toBeGreaterThan(102);

    // 1 (901 F) + 2 (902 F,L) + 3 (904 F + 2x L) = 6 embedded images
    expect(sheet.getImages().length).toBe(6);
    expect(sheet.pageSetup.orientation).toBe('landscape');
    expect(sheet.pageSetup.fitToWidth).toBe(1);

    // Verify explicit unitProjectName override
    const overrideDataset = buildReportDataset(
      rawIssues,
      mediaMap,
      metadata,
      { ...options, unitProjectName: '自定义单元A/B' },
      'https://redmine-site2.example.com/project'
    );
    const overrideBuf = await generateExcelReport(overrideDataset);
    const overrideWb = new ExcelJS.Workbook();
    await overrideWb.xlsx.load(overrideBuf as unknown as ExcelJS.Buffer);
    expect(String(overrideWb.worksheets[0].getCell('A2').value)).toContain('自定义单元A/B');
  }, 30_000);
});
