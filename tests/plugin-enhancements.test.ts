import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ExcelTemplateLayout } from '../src/config/excel-templates.js';
import { isPluginClientIpAllowed, normalizeClientIp } from '../src/config/security.js';
import { generateExcelReport } from '../src/generators/excel.js';
import { renderReportHtml } from '../src/generators/pdf.js';
import { runReportPipeline } from '../src/generators/pipeline.js';
import { generateWordReport } from '../src/generators/word.js';
import { isAllowedRawQueryParamKey, RedmineClient } from '../src/redmine/client.js';
import { IssueMediaResult, resizeToJpeg } from '../src/redmine/media.js';
import { buildReportDataset } from '../src/redmine/normalizer.js';
import { ProcessedImage, RedmineIssue, RedmineMetadata, ReportOptions } from '../src/redmine/types.js';
import { createApp } from '../src/server/index.js';

const mockMetadata: RedmineMetadata = {
  user: { id: 1, login: 'reporter1', name: 'Site Reporter' },
  projects: [{ id: 1, identifier: 'proj-alpha', name: 'Alpha Plant' }],
  trackers: [{ id: 4, name: 'Punch' }],
  statuses: [
    { id: 1, name: 'New', is_closed: false },
    { id: 5, name: 'Closed', is_closed: true },
  ],
  priorities: [{ id: 2, name: 'Normal' }],
  queries: [],
  customFields: [
    { id: 4, name: 'Sub Sys No.', field_format: 'string' },
    { id: 6, name: 'Unit', field_format: 'string' },
    { id: 7, name: 'As-found picture', field_format: 'attachment' },
    { id: 8, name: 'Closed picture', field_format: 'attachment' },
  ],
};

function makeSampleIssue(overrides?: Partial<RedmineIssue>): RedmineIssue {
  return {
    id: 201,
    project: { id: 1, name: 'Alpha Plant' },
    tracker: { id: 4, name: 'Punch' },
    status: { id: 1, name: 'New', is_closed: false },
    priority: { id: 2, name: 'Normal' },
    author: { id: 10, name: 'Inspector Zhang' },
    assigned_to: { id: 11, name: 'Engineer Li' },
    subject: 'Valve flange bolt missing',
    description: 'Two bolts missing on North line flange.',
    start_date: '2026-12-01',
    due_date: '2026-12-10',
    created_on: '2026-12-01T08:00:00Z',
    updated_on: '2026-12-05T10:00:00Z',
    closed_on: null,
    custom_fields: [
      { id: 4, name: 'Sub Sys No.', value: 'SYS-01' },
      { id: 6, name: 'Unit', value: 'U-100' },
      { id: 7, name: 'As-found picture', value: '9001' },
    ],
    attachments: [
      {
        id: 9001,
        filename: 'before.jpg',
        filesize: 1024,
        content_type: 'image/jpeg',
        content_url: 'http://127.0.0.1/attachments/9001/before.jpg',
      },
    ],
    journals: [
      {
        id: 1,
        user: { id: 11, name: 'Engineer Li' },
        notes: 'Bolts ordered and scheduled for tomorrow.',
        created_on: '2026-12-04T09:00:00Z',
      },
    ],
    ...overrides,
  };
}

async function makeProcessedImg(id: number, slotKey: string, fieldLabel: string): Promise<ProcessedImage> {
  const raw = await sharp({
    create: { width: 400, height: 300, channels: 3, background: { r: 27, g: 54, b: 93 } },
  })
    .jpeg()
    .toBuffer();
  const [thumb, medium] = await Promise.all([
    resizeToJpeg(raw, 200, 150, 80),
    resizeToJpeg(raw, 800, 600, 82),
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

describe('Plugin Enhancements: Trusted Secret Auth, Raw Query Pass-Through, Single-Issue & Custom Templates', () => {
  let mockRedmineServer: http.Server;
  let mockRedmineUrl = '';
  let appServer: http.Server;
  let appBaseUrl = '';
  let tmpDir = '';

  const requestedIssuePaths: string[] = [];
  const requestedJournalIds: number[] = [];

  const savedEnv = {
    ALLOW_HEADER_AUTH: process.env.ALLOW_HEADER_AUTH,
    PLUGIN_SHARED_SECRET: process.env.PLUGIN_SHARED_SECRET,
    PLUGIN_TRUST_REDMINE_PERMISSIONS: process.env.PLUGIN_TRUST_REDMINE_PERMISSIONS,
    PLUGIN_ALLOWED_IPS: process.env.PLUGIN_ALLOWED_IPS,
    AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX,
    ALLOWED_REDMINE_HOSTS: process.env.ALLOWED_REDMINE_HOSTS,
    BLOCK_PRIVATE_NETWORKS: process.env.BLOCK_PRIVATE_NETWORKS,
  };

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'redmine-plugin-enh-'));

    // Generate 100 mock issues to test >80 issueIds batching
    const allIssues: RedmineIssue[] = Array.from({ length: 100 }, (_, i) =>
      makeSampleIssue({
        id: 500 + i,
        subject: `Batch Issue ${500 + i}`,
        project: { id: 1, name: 'Alpha Plant' },
        custom_fields: [
          { id: 4, name: 'Sub Sys No.', value: 'SYS-01' },
          { id: 6, name: 'Unit', value: 'U-100' },
        ],
        attachments: [],
      })
    );
    // Add one invisible-to-reporter project issue
    allIssues.push(
      makeSampleIssue({
        id: 999,
        subject: 'Secret Beta Issue',
        project: { id: 2, name: 'Beta Plant' },
        attachments: [],
      })
    );

    mockRedmineServer = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const apiKey = req.headers['x-redmine-api-key'];
      const isReporter = apiKey === 'reporter-key';
      const isAdmin = apiKey === 'admin-key';

      res.setHeader('Content-Type', 'application/json');

      if (!isReporter && !isAdmin) {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }

      if (reqUrl.pathname === '/users/current.json') {
        res.end(
          JSON.stringify({
            user: isAdmin
              ? { id: 1, login: 'admin', name: 'Admin User', admin: true, memberships: [] }
              : {
                  id: 2,
                  login: 'reporter1',
                  name: 'Plain Reporter',
                  admin: false,
                  memberships: [
                    { id: 1, project: { id: 1, name: 'Alpha Plant' }, roles: [{ id: 5, name: 'Reporter' }] },
                  ],
                },
          })
        );
        return;
      }

      if (reqUrl.pathname === '/projects.json') {
        const projects = isAdmin
          ? [
              { id: 1, identifier: 'proj-alpha', name: 'Alpha Plant' },
              { id: 2, identifier: 'proj-beta', name: 'Beta Plant' },
            ]
          : [{ id: 1, identifier: 'proj-alpha', name: 'Alpha Plant' }];
        res.end(JSON.stringify({ projects, total_count: projects.length, offset: 0, limit: 100 }));
        return;
      }

      if (reqUrl.pathname === '/trackers.json') {
        res.end(JSON.stringify({ trackers: mockMetadata.trackers }));
        return;
      }
      if (reqUrl.pathname === '/issue_statuses.json') {
        res.end(JSON.stringify({ issue_statuses: mockMetadata.statuses }));
        return;
      }
      if (reqUrl.pathname === '/enumerations/issue_priorities.json') {
        res.end(JSON.stringify({ issue_priorities: mockMetadata.priorities }));
        return;
      }
      if (reqUrl.pathname === '/queries.json') {
        res.end(JSON.stringify({ queries: [] }));
        return;
      }
      if (reqUrl.pathname === '/custom_fields.json') {
        res.end(JSON.stringify({ custom_fields: mockMetadata.customFields }));
        return;
      }

      const singleIssueMatch = reqUrl.pathname.match(/^\/issues\/(\d+)\.json$/);
      if (singleIssueMatch) {
        const id = Number(singleIssueMatch[1]);
        requestedJournalIds.push(id);
        const found = allIssues.find((i) => i.id === id);
        if (!found) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: 'Not found' }));
          return;
        }
        res.end(JSON.stringify({ issue: found }));
        return;
      }

      if (reqUrl.pathname === '/issues.json' || reqUrl.pathname.endsWith('/issues.json')) {
        requestedIssuePaths.push(reqUrl.pathname + reqUrl.search);
        const issueIdParam = reqUrl.searchParams.get('issue_id');
        let matched = allIssues.filter((i) => (isAdmin ? true : i.project.id === 1));
        if (reqUrl.pathname.startsWith('/projects/proj-beta/')) {
          matched = matched.filter((i) => i.project.id === 2);
        } else if (reqUrl.pathname.startsWith('/projects/proj-alpha/')) {
          matched = matched.filter((i) => i.project.id === 1);
        }
        if (issueIdParam) {
          const wanted = new Set(issueIdParam.split(',').map((s) => Number(s.trim())));
          matched = matched.filter((i) => wanted.has(i.id));
        }
        const offset = Number(reqUrl.searchParams.get('offset') || 0);
        const limit = Number(reqUrl.searchParams.get('limit') || 100);
        const page = matched.slice(offset, offset + limit);
        res.end(JSON.stringify({ issues: page, total_count: matched.length, offset, limit }));
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'Not found' }));
    });

    await new Promise<void>((resolve) => mockRedmineServer.listen(0, '127.0.0.1', resolve));
    const rAddr = mockRedmineServer.address() as AddressInfo;
    mockRedmineUrl = `http://127.0.0.1:${rAddr.port}`;

    process.env.ALLOW_HEADER_AUTH = 'true';
    process.env.PLUGIN_SHARED_SECRET = 'super-plugin-secret-123';
    process.env.PLUGIN_TRUST_REDMINE_PERMISSIONS = 'true';
    process.env.ALLOWED_REDMINE_HOSTS = `127.0.0.1:${rAddr.port}`;
    process.env.BLOCK_PRIVATE_NETWORKS = 'false';

    const app = createApp();
    await new Promise<void>((resolve) => {
      appServer = app.listen(0, '127.0.0.1', () => resolve());
    });
    const aAddr = appServer.address() as AddressInfo;
    appBaseUrl = `http://127.0.0.1:${aAddr.port}`;
  });

  afterEach(() => {
    process.env.ALLOW_HEADER_AUTH = 'true';
    process.env.PLUGIN_SHARED_SECRET = 'super-plugin-secret-123';
    process.env.PLUGIN_TRUST_REDMINE_PERMISSIONS = 'true';
    delete process.env.PLUGIN_ALLOWED_IPS;
    delete process.env.AUTH_RATE_LIMIT_MAX;
    requestedIssuePaths.length = 0;
    requestedJournalIds.length = 0;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => appServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockRedmineServer.close(() => resolve()));
    process.env.ALLOW_HEADER_AUTH = savedEnv.ALLOW_HEADER_AUTH;
    process.env.PLUGIN_SHARED_SECRET = savedEnv.PLUGIN_SHARED_SECRET;
    process.env.PLUGIN_TRUST_REDMINE_PERMISSIONS = savedEnv.PLUGIN_TRUST_REDMINE_PERMISSIONS;
    process.env.PLUGIN_ALLOWED_IPS = savedEnv.PLUGIN_ALLOWED_IPS;
    process.env.AUTH_RATE_LIMIT_MAX = savedEnv.AUTH_RATE_LIMIT_MAX;
    process.env.ALLOWED_REDMINE_HOSTS = savedEnv.ALLOWED_REDMINE_HOSTS;
    process.env.BLOCK_PRIVATE_NETWORKS = savedEnv.BLOCK_PRIVATE_NETWORKS;
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('allows non-Manager user via verified X-Plugin-Secret while isolating to visible projects', async () => {
    const profRes = await fetch(`${appBaseUrl}/api/profiles`, {
      headers: {
        'X-Redmine-URL': mockRedmineUrl,
        'X-Redmine-API-Key': 'reporter-key',
        'X-Plugin-Secret': 'super-plugin-secret-123',
      },
    });
    expect(profRes.status).toBe(200);
    const profData = (await profRes.json()) as { profiles: Array<{ id: string }> };
    expect(profData.profiles.length).toBeGreaterThan(0);

    // Invisible project should still be rejected (403)
    const denyProjRes = await fetch(`${appBaseUrl}/api/reports/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Redmine-URL': mockRedmineUrl,
        'X-Redmine-API-Key': 'reporter-key',
        'X-Plugin-Secret': 'super-plugin-secret-123',
      },
      body: JSON.stringify({
        filter: { projectId: 'proj-beta' },
        options: { profileId: 'general', formats: ['xlsx'], groupBy: 'none', splitByGroup: false, includeJournals: false },
      }),
    });
    expect(denyProjRes.status).toBe(403);
    // Also check that cookie-based web login still rejects non-Manager Reporter
    const webLoginRes = await fetch(`${appBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: mockRedmineUrl, authType: 'apiKey', apiKey: 'reporter-key' }),
    });
    expect(webLoginRes.status).toBe(403);
  });

  it('blocks non-Manager when X-Plugin-Secret is invalid, missing, or PLUGIN_TRUST_REDMINE_PERMISSIONS=false', async () => {
    // Wrong secret
    const badRes = await fetch(`${appBaseUrl}/api/profiles`, {
      headers: {
        'X-Redmine-URL': mockRedmineUrl,
        'X-Redmine-API-Key': 'reporter-key',
        'X-Plugin-Secret': 'wrong-secret',
      },
    });
    expect(badRes.status).toBe(403);

    // Secret removed -> falls back to Manager RBAC
    process.env.PLUGIN_SHARED_SECRET = '';
    const noSecretRes = await fetch(`${appBaseUrl}/api/profiles`, {
      headers: {
        'X-Redmine-URL': mockRedmineUrl,
        'X-Redmine-API-Key': 'reporter-key',
      },
    });
    expect(noSecretRes.status).toBe(403);

    // Explicit trust opt-out -> falls back to Manager RBAC even with valid secret
    process.env.PLUGIN_SHARED_SECRET = 'super-plugin-secret-123';
    process.env.PLUGIN_TRUST_REDMINE_PERMISSIONS = 'false';
    const optOutRes = await fetch(`${appBaseUrl}/api/profiles`, {
      headers: {
        'X-Redmine-URL': mockRedmineUrl,
        'X-Redmine-API-Key': 'reporter-key',
        'X-Plugin-Secret': 'super-plugin-secret-123',
      },
    });
    expect(optOutRes.status).toBe(403);
  });

  it('resolves columns automatically from profileId when omitted in POST /api/reports/generate', async () => {
    const genRes = await fetch(`${appBaseUrl}/api/reports/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Redmine-URL': mockRedmineUrl,
        'X-Redmine-API-Key': 'reporter-key',
        'X-Plugin-Secret': 'super-plugin-secret-123',
      },
      body: JSON.stringify({
        filter: { projectId: 'proj-alpha', issueIds: [500, 501] },
        options: {
          profileId: 'punch-list',
          titleZh: '无硬编码列测试',
          titleEn: 'Dynamic Columns Test',
          groupBy: 'none',
          splitByGroup: false,
          includeJournals: false,
          formats: ['xlsx'],
          excelTemplate: 'default',
        },
      }),
    });
    expect(genRes.status).toBe(202);
    const { jobId, jobToken } = (await genRes.json()) as { jobId: string; jobToken: string };

    let status = 'queued';
    let payload: Record<string, unknown> = {};
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const stRes = await fetch(`${appBaseUrl}/api/reports/jobs/${jobId}`, {
        headers: { 'X-Job-Token': jobToken },
      });
      payload = (await stRes.json()) as Record<string, unknown>;
      status = String(payload.status);
      if (status === 'done' || status === 'error') break;
    }
    expect(status).toBe('done');
    expect(payload.totalIssues).toBe(2);
  });

  it('passes allowlisted rawQueryParams cleanly and strips disallowed parameters', () => {
    expect(isAllowedRawQueryParamKey('set_filter')).toBe(true);
    expect(isAllowedRawQueryParamKey('f[]')).toBe(true);
    expect(isAllowedRawQueryParamKey('op[cf_4]')).toBe(true);
    expect(isAllowedRawQueryParamKey('v[cf_4][]')).toBe(true);
    expect(isAllowedRawQueryParamKey('sort')).toBe(true);
    expect(isAllowedRawQueryParamKey('key')).toBe(false);
    expect(isAllowedRawQueryParamKey('limit')).toBe(false);
    expect(isAllowedRawQueryParamKey('offset')).toBe(false);
    expect(isAllowedRawQueryParamKey('include')).toBe(false);
    expect(isAllowedRawQueryParamKey('format')).toBe(false);

    const client = new RedmineClient(mockRedmineUrl, 'admin-key');
    const urlStr = client.buildIssuesPath(
      {
        projectId: 'proj-alpha',
        rawQueryParams: [
          ['set_filter', '1'],
          ['sort', 'id:desc'],
          ['f[]', 'cf_4'],
          ['op[cf_4]', '='],
          ['v[cf_4][]', 'SYS-01'],
          ['f[]', 'status_id'],
          ['op[status_id]', 'c'],
          ['key', 'evil-override'],
          ['limit', '99999'],
          ['offset', '50'],
          ['include', 'evil'],
          ['format', 'csv'],
        ],
      },
      0,
      100
    );

    const parsed = new URL(urlStr, 'http://127.0.0.1');
    expect(parsed.pathname).toBe('/projects/proj-alpha/issues.json');
    expect(parsed.searchParams.get('set_filter')).toBe('1');
    expect(parsed.searchParams.get('sort')).toBe('id:desc');
    expect(parsed.searchParams.getAll('f[]')).toEqual(['cf_4', 'status_id']);
    expect(parsed.searchParams.get('op[cf_4]')).toBe('=');
    expect(parsed.searchParams.getAll('v[cf_4][]')).toEqual(['SYS-01']);
    expect(parsed.searchParams.get('status_id')).toBeNull(); // not overwritten with '*'
    expect(parsed.searchParams.get('key')).toBeNull();
    expect(parsed.searchParams.get('limit')).toBe('100');
    expect(parsed.searchParams.get('offset')).toBe('0');
    expect(parsed.searchParams.get('include')).toBe('attachments');
    expect(parsed.searchParams.get('format')).toBeNull();
  });

  it('batches issueIds > 80 and preserves requested order', async () => {
    const client = new RedmineClient(mockRedmineUrl, 'admin-key');
    const ids = Array.from({ length: 95 }, (_, i) => 594 - i); // descending order 594..500
    const res = await client.fetchIssues({ projectId: 'proj-alpha', issueIds: ids });

    expect(requestedIssuePaths.length).toBe(2); // 80 + 15
    expect(res.totalCount).toBe(95);
    expect(res.issues.map((i) => i.id)).toEqual(ids);
  });

  it('renders singleIssueMode HTML and Word without cover or summary pages', async () => {
    const issue = makeSampleIssue();
    const img = await makeProcessedImg(9001, 'cf_7', 'As-found picture');
    const mediaMap = new Map<number, IssueMediaResult>([
      [
        issue.id,
        {
          customImagesByKey: { cf_7: [img] },
          otherAttachmentImages: [],
          nonImageAttachments: [],
        },
      ],
    ]);

    const options: ReportOptions = {
      titleZh: '单条问题卡片测试',
      titleEn: 'Single Issue Card Test',
      groupBy: 'none',
      splitByGroup: false,
      includeJournals: true,
      formats: ['pdf', 'docx'],
      singleIssueMode: true,
      columns: [{ key: 'id', labelZh: '编号', labelEn: 'ID' }],
    };
    const dataset = buildReportDataset([issue], mediaMap, mockMetadata, options, mockRedmineUrl);

    const html = await renderReportHtml(dataset);
    expect(html).not.toContain('class="cover-page"');
    expect(html).not.toContain('class="summary-page');
    expect(html).toContain('class="issue-card"');
    expect(html).toContain('Valve flange bolt missing');
    expect(html).toContain('Bolts ordered and scheduled');

    const docxBuf = await generateWordReport(dataset);
    const zip = await JSZip.loadAsync(docxBuf);
    const docXml = await zip.file('word/document.xml')!.async('string');
    expect(docXml).toContain('Valve flange bolt missing');
    expect(docXml).toContain('U-100');
    expect(docXml).not.toContain('Executive Summary');
  });

  it('renders in-memory customExcelLayout and auto-fetches journals when requiresJournals=true', async () => {
    const customLayout: ExcelTemplateLayout = {
      id: 'mem-test',
      name: '内存自定义分组表',
      sheetName: '测试明细',
      defaultTitleZh: '自定义汇总表',
      requiresJournals: true,
      fontFamily: '宋体',
      imageCell: { maxWidthPx: 140, maxHeightPx: 100, rowHeightPt: 90 },
      groupHeaders: [
        { startCol: 1, endCol: 2, kind: 'label', label: '基础信息', align: 'center' },
        { startCol: 3, endCol: 4, kind: 'label', label: '内容与备注', align: 'center' },
      ],
      columns: [
        { header: '序号', width: 8, align: 'center', source: { kind: 'index' } },
        { header: '编号', width: 10, align: 'center', source: { kind: 'field', fieldKey: 'id' } },
        { header: '主题', width: 32, align: 'left', source: { kind: 'field', fieldKey: 'subject' } },
        { header: '最新备注', width: 36, align: 'left', source: { kind: 'field', fieldKey: 'latestNotes' } },
      ],
    };

    const outDir = path.join(tmpDir, 'custom-xlsx');
    await fs.mkdir(outDir, { recursive: true });
    const result = await runReportPipeline(
      {
        redmineUrl: mockRedmineUrl,
        auth: { type: 'apiKey', apiKey: 'admin-key' },
        cacheDir: path.join(tmpDir, 'cache'),
        outputDir: outDir,
      },
      { projectId: 'proj-alpha', issueIds: [500] },
      {
        titleZh: '内存布局测试',
        titleEn: 'In-memory Layout Test',
        groupBy: 'none',
        splitByGroup: false,
        includeJournals: false, // should still fetch journals because customLayout.requiresJournals=true
        formats: ['xlsx'],
        customExcelLayout: customLayout,
        columns: [{ key: 'id', labelZh: '编号', labelEn: 'ID' }],
      }
    );

    expect(requestedJournalIds).toContain(500);
    expect(result.files.length).toBe(1);
    const buf = await fs.readFile(result.files[0].filePath);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet('测试明细');
    expect(ws).toBeDefined();
    expect(ws!.getRow(2).getCell(1).value).toBe('基础信息');
    expect(ws!.getRow(2).getCell(3).value).toBe('内容与备注');

    // Also verify direct generateExcelReport(dataset) with customExcelLayout
    const directBuf = await generateExcelReport(result.dataset);
    expect(directBuf.length).toBeGreaterThan(1000);
  });

  it('renders customHtmlTemplate (fragment & full HTML) with customCss and Handlebars helpers', async () => {
    const issue = makeSampleIssue();
    const img = await makeProcessedImg(9001, 'cf_7', 'As-found picture');
    const mediaMap = new Map<number, IssueMediaResult>([
      [
        issue.id,
        {
          customImagesByKey: { cf_7: [img] },
          otherAttachmentImages: [],
          nonImageAttachments: [],
        },
      ],
    ]);

    const fragmentDataset = buildReportDataset(
      [issue],
      mediaMap,
      mockMetadata,
      {
        titleZh: '自定义HTML片段',
        titleEn: 'Custom HTML Fragment',
        groupBy: 'none',
        splitByGroup: false,
        includeJournals: false,
        formats: ['pdf'],
        singleIssueMode: true,
        customHtmlTemplate:
          '<div class="my-box"><h1>{{issue.subject}}</h1>' +
          '<span class="unit">{{cf issue "Unit"}}</span>' +
          '<span class="idx">{{inc 0}}</span>' +
          '<span class="status">{{#if (eq issue.status "New")}}OPEN{{/if}}</span>' +
          '<span class="empty">{{orDash ""}}</span>' +
          '<img class="pic" src="{{slotImg issue "As-found"}}" /></div>',
        customCss: '.my-box { border: 3px solid #123456; }',
        columns: [{ key: 'id', labelZh: '编号', labelEn: 'ID' }],
      },
      mockRedmineUrl
    );

    const fragHtml = await renderReportHtml(fragmentDataset);
    expect(fragHtml).toContain('<!DOCTYPE html>');
    expect(fragHtml).toContain('.my-box { border: 3px solid #123456; }');
    expect(fragHtml).toContain('<span class="unit">U-100</span>');
    expect(fragHtml).toContain('<span class="idx">1</span>');
    expect(fragHtml).toContain('<span class="status">OPEN</span>');
    expect(fragHtml).toContain('<span class="empty">-</span>');
    expect(fragHtml).toContain('src="data:image/jpeg;base64,');

    const fullDocDataset = {
      ...fragmentDataset,
      customHtmlTemplate: '<html><head><title>Full</title></head><body><p>{{issue.id}}</p></body></html>',
      customCss: 'body { color: #222; }',
    };
    const fullHtml = await renderReportHtml(fullDocDataset);
    expect(fullHtml).toContain('<style>body { color: #222; }</style></head>');
    expect(fullHtml).toContain('<p>201</p>');
  });

  it('matches PLUGIN_ALLOWED_IPS rules for IPv4, IPv4-mapped IPv6, CIDR, and IPv6', () => {
    expect(normalizeClientIp('::ffff:203.0.113.10')).toBe('203.0.113.10');
    expect(normalizeClientIp('[2001:db8::1]')).toBe('2001:db8::1');

    expect(isPluginClientIpAllowed('203.0.113.99', '')).toBe(true);
    expect(isPluginClientIpAllowed('203.0.113.99', '*')).toBe(true);
    expect(isPluginClientIpAllowed('203.0.113.10', '203.0.113.10')).toBe(true);
    expect(isPluginClientIpAllowed('::ffff:203.0.113.10', '203.0.113.10')).toBe(true);
    expect(isPluginClientIpAllowed('203.0.113.42', '203.0.113.0/24')).toBe(true);
    expect(isPluginClientIpAllowed('::ffff:203.0.113.42', '203.0.113.0/24')).toBe(true);
    expect(isPluginClientIpAllowed('198.51.100.5', '203.0.113.0/24')).toBe(false);
    expect(isPluginClientIpAllowed('2001:db8::123', '2001:db8::/32')).toBe(true);
    expect(isPluginClientIpAllowed('2001:db9::1', '2001:db8::/32')).toBe(false);
    expect(isPluginClientIpAllowed('not-an-ip', '203.0.113.0/24')).toBe(false);
  });

  it('restricts only plugin header auth via PLUGIN_ALLOWED_IPS while keeping public PWA login open', async () => {
    process.env.PLUGIN_ALLOWED_IPS = '203.0.113.10';

    const blockedPluginRes = await fetch(`${appBaseUrl}/api/profiles`, {
      headers: {
        'X-Redmine-URL': mockRedmineUrl,
        'X-Redmine-API-Key': 'reporter-key',
        'X-Plugin-Secret': 'super-plugin-secret-123',
      },
    });
    expect(blockedPluginRes.status).toBe(403);

    // Public Web/PWA login from 127.0.0.1 remains unaffected for authorized admin/Manager
    const pwaLoginRes = await fetch(`${appBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: mockRedmineUrl, authType: 'apiKey', apiKey: 'admin-key' }),
    });
    expect(pwaLoginRes.status).toBe(200);

    // Allowing 127.0.0.1 permits plugin header auth cleanly
    process.env.PLUGIN_ALLOWED_IPS = '127.0.0.1,203.0.113.10';
    const allowedPluginRes = await fetch(`${appBaseUrl}/api/profiles`, {
      headers: {
        'X-Redmine-URL': mockRedmineUrl,
        'X-Redmine-API-Key': 'reporter-key',
        'X-Plugin-Secret': 'super-plugin-secret-123',
      },
    });
    expect(allowedPluginRes.status).toBe(200);
  });

  it('rate-limits repeated invalid X-Plugin-Secret attempts without throttling valid plugin calls', async () => {
    process.env.AUTH_RATE_LIMIT_MAX = '2';
    const rlApp = createApp();
    let rlServer: http.Server | undefined;
    try {
      await new Promise<void>((resolve) => {
        rlServer = rlApp.listen(0, '127.0.0.1', () => resolve());
      });
      const rlPort = (rlServer!.address() as AddressInfo).port;
      const rlBase = `http://127.0.0.1:${rlPort}`;

      // Valid calls do not consume rate-limit budget
      for (let i = 0; i < 4; i++) {
        const okRes = await fetch(`${rlBase}/api/profiles`, {
          headers: {
            'X-Redmine-URL': mockRedmineUrl,
            'X-Redmine-API-Key': 'reporter-key',
            'X-Plugin-Secret': 'super-plugin-secret-123',
          },
        });
        expect(okRes.status).toBe(200);
      }

      // First 2 wrong secrets return 403; 3rd returns 429 with Retry-After
      const bad1 = await fetch(`${rlBase}/api/profiles`, {
        headers: {
          'X-Redmine-URL': mockRedmineUrl,
          'X-Redmine-API-Key': 'reporter-key',
          'X-Plugin-Secret': 'guess-1',
        },
      });
      expect(bad1.status).toBe(403);

      const bad2 = await fetch(`${rlBase}/api/profiles`, {
        headers: {
          'X-Redmine-URL': mockRedmineUrl,
          'X-Redmine-API-Key': 'reporter-key',
          'X-Plugin-Secret': 'guess-2',
        },
      });
      expect(bad2.status).toBe(403);

      const bad3 = await fetch(`${rlBase}/api/profiles`, {
        headers: {
          'X-Redmine-URL': mockRedmineUrl,
          'X-Redmine-API-Key': 'reporter-key',
          'X-Plugin-Secret': 'guess-3',
        },
      });
      expect(bad3.status).toBe(429);
      expect(bad3.headers.get('retry-after')).toBeTruthy();
    } finally {
      if (rlServer) {
        await new Promise<void>((resolve) => rlServer!.close(() => resolve()));
      }
    }
  });

  it('uses non-interpolating Ruby heredocs for HTML/CSS starter templates', async () => {
    const modelPath = path.resolve(
      process.cwd(),
      'redmine-plugin/redmine_engineering_report/app/models/engineering_report_template.rb'
    );
    const rubySrc = await fs.readFile(modelPath, 'utf8');
    expect(rubySrc).toContain("content: <<~'HTML',");
    expect(rubySrc).toContain("css: <<~'CSS'");
    expect(rubySrc).not.toMatch(/<<~HTML\b/);
    expect(rubySrc).not.toMatch(/<<~CSS\b/);
  });
});
