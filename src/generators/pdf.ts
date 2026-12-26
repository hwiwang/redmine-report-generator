import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import Handlebars from 'handlebars';
import { readAssetText } from '../config/runtime-paths.js';
import { CustomFieldDisplayItem, NormalizedIssue, ReportDataset, ReportOptions } from '../redmine/types.js';
import { renderLayoutHtml } from './layout-html.js';
import {
  closeSharedPdfBrowser,
  getPdfBrowserStats,
  withPdfPage,
} from './pdf-browser.js';

export { closeSharedPdfBrowser, getPdfBrowserStats };

const DEFAULT_HBS_PATH = path.resolve(process.cwd(), 'templates', 'pdf', 'report.hbs');
const DEFAULT_CSS_PATH = path.resolve(process.cwd(), 'templates', 'pdf', 'report.css');
const PDF_HEADER_FOOTER_FONT =
  "'Microsoft YaHei','PingFang SC','Noto Sans CJK SC','WenQuanYi Micro Hei',Arial,sans-serif";

let cachedDefaultCompiledHbs: HandlebarsTemplateDelegate | null = null;
let cachedDefaultCssSrc: string | null = null;

async function getDefaultCompiledHbs(): Promise<HandlebarsTemplateDelegate> {
  if (cachedDefaultCompiledHbs) return cachedDefaultCompiledHbs;
  const hbsSrc = await readAssetText('templates/pdf/report.hbs');
  cachedDefaultCompiledHbs = Handlebars.compile(hbsSrc);
  return cachedDefaultCompiledHbs;
}

async function getDefaultCssSrc(): Promise<string> {
  if (cachedDefaultCssSrc !== null) return cachedDefaultCssSrc;
  cachedDefaultCssSrc = await readAssetText('templates/pdf/report.css');
  return cachedDefaultCssSrc;
}

function registerHelpers() {
  if (!Handlebars.helpers.orDash) {
    Handlebars.registerHelper('orDash', (val: unknown) => {
      if (val === null || val === undefined || String(val).trim() === '') return '-';
      return String(val);
    });
  }
  if (!Handlebars.helpers.eq) {
    Handlebars.registerHelper('eq', (a: unknown, b: unknown) => a === b);
  }
  if (!Handlebars.helpers.neq) {
    Handlebars.registerHelper('neq', (a: unknown, b: unknown) => a !== b);
  }
  if (!Handlebars.helpers.gt) {
    Handlebars.registerHelper('gt', (a: unknown, b: unknown) => Number(a) > Number(b));
  }
  if (!Handlebars.helpers.lt) {
    Handlebars.registerHelper('lt', (a: unknown, b: unknown) => Number(a) < Number(b));
  }
  if (!Handlebars.helpers.inc) {
    Handlebars.registerHelper('inc', (n: unknown) => Number(n) + 1);
  }
  if (!Handlebars.helpers.formatDate) {
    Handlebars.registerHelper('formatDate', (val: unknown) => {
      if (val === null || val === undefined) return '';
      const s = String(val).trim();
      return s.length >= 10 ? s.slice(0, 10) : s;
    });
  }
  if (!Handlebars.helpers.cf) {
    Handlebars.registerHelper('cf', (issue: unknown, nameOrKey: unknown) => {
      if (!issue || typeof issue !== 'object') return '';
      const item = issue as Partial<NormalizedIssue>;
      const target = String(nameOrKey ?? '').trim();
      if (!target) return '';
      if (item.customFieldsMap && target in item.customFieldsMap) {
        return item.customFieldsMap[target] ?? '';
      }
      const lower = target.toLowerCase();
      const hit = (item.customFieldsList ?? []).find(
        (f) => f.key === target || f.name.trim().toLowerCase() === lower
      );
      return hit?.value ?? '';
    });
  }
  if (!Handlebars.helpers.slotImg) {
    Handlebars.registerHelper('slotImg', (issue: unknown, slotNameOrKey: unknown) => {
      if (!issue || typeof issue !== 'object') return '';
      const item = issue as Partial<NormalizedIssue>;
      const target = String(slotNameOrKey ?? '').trim();
      if (!target) return '';
      const lower = target.toLowerCase();
      const slot = (item.mediaSlots ?? []).find(
        (s) =>
          s.key === target ||
          s.label.trim().toLowerCase() === lower ||
          s.label.toLowerCase().includes(lower)
      );
      return slot?.primary?.medium?.dataUri ?? '';
    });
  }
}

export function findBrowserExecutable(): string | null {
  const envPath = process.env.CHROME_PATH?.trim();
  if (envPath && existsSync(envPath)) return envPath;

  const localAppData = process.env.LOCALAPPDATA?.trim() || '';
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ...(localAppData ? [path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ...(localAppData ? [path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe')] : []),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function toCssSlug(val: string): string {
  return val.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-');
}

function pairCustomFields(list: CustomFieldDisplayItem[]): Array<{ left: CustomFieldDisplayItem; right?: CustomFieldDisplayItem }> {
  const pairs: Array<{ left: CustomFieldDisplayItem; right?: CustomFieldDisplayItem }> = [];
  for (let i = 0; i < list.length; i += 2) {
    pairs.push({
      left: list[i],
      right: list[i + 1],
    });
  }
  return pairs;
}

export async function renderReportHtml(
  dataset: ReportDataset,
  hbsPath = DEFAULT_HBS_PATH,
  cssPath = DEFAULT_CSS_PATH,
  extraContext?: { previewBanner?: string; orientation?: 'portrait' | 'landscape' }
): Promise<string> {
  registerHelpers();
  const isLandscape = (extraContext?.orientation ?? dataset.templateLayout?.page.orientation) === 'landscape';
  const orientationCss = isLandscape
    ? `\n@page { size: A4 landscape; margin: 15mm 11mm 15mm 11mm; }
.cover-page { min-height: 172mm; padding: 6px 6px; }
.cover-hero { margin: 14px 0 12px; padding: 16px 20px; }
.cover-kpi-grid { margin: 10px 0 12px; }
.sign-cell { height: 54px; padding: 10px 12px; }`
    : '';

  if (dataset.customHtmlTemplate && dataset.customHtmlTemplate.trim() !== '') {
    const cssSrc = cssPath === DEFAULT_CSS_PATH ? await getDefaultCssSrc() : await fs.readFile(cssPath, 'utf8');
    const enrichItem = (item: NormalizedIssue) => ({
      ...item,
      statusClass: toCssSlug(item.status),
      priorityClass: toCssSlug(item.priority),
      customFieldsPairs: pairCustomFields(item.customFieldsList),
    });
    const enrichedGroups = dataset.groups.map((g) => ({
      ...g,
      items: g.items.map(enrichItem),
    }));
    const enrichedIssues = dataset.issues.map(enrichItem);
    const compiled = Handlebars.compile(dataset.customHtmlTemplate);
    const rendered = compiled(
      {
        ...dataset,
        groups: enrichedGroups,
        issues: enrichedIssues,
        issue: enrichedIssues[0] ?? null,
        isLandscape,
        previewBanner: extraContext?.previewBanner,
      },
      {
        allowProtoPropertiesByDefault: false,
        allowProtoMethodsByDefault: false,
      }
    );

    const customCss = dataset.customCss?.trim() ?? '';
    if (/<html[\s>]/i.test(rendered)) {
      if (customCss) {
        const styleTag = `<style>${customCss}</style>`;
        if (/<\/head>/i.test(rendered)) {
          return rendered.replace(/<\/head>/i, `${styleTag}</head>`);
        }
        return `${styleTag}${rendered}`;
      }
      return rendered;
    }

    const bannerHtml = extraContext?.previewBanner
      ? `<div class="preview-notice-banner">${escapeHtml(extraContext.previewBanner)}</div>`
      : '';
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(dataset.titleZh)} / ${escapeHtml(dataset.titleEn)}</title>
  <style>${cssSrc}${orientationCss}${customCss ? `\n${customCss}` : ''}</style>
</head>
<body${isLandscape ? ' class="orientation-landscape"' : ''}>
  ${bannerHtml}
  ${rendered}
</body>
</html>`;
  }

  if (dataset.templateLayout) {
    return renderLayoutHtml(dataset, dataset.templateLayout, extraContext, cssPath);
  }

  const [template, cssSrc] = await Promise.all([
    hbsPath === DEFAULT_HBS_PATH
      ? getDefaultCompiledHbs()
      : fs.readFile(hbsPath, 'utf8').then((src) => Handlebars.compile(src)),
    cssPath === DEFAULT_CSS_PATH ? getDefaultCssSrc() : fs.readFile(cssPath, 'utf8'),
  ]);

  const enrichedGroups = dataset.groups.map((g) => ({
    ...g,
    items: g.items.map((item) => ({
      ...item,
      statusClass: toCssSlug(item.status),
      priorityClass: toCssSlug(item.priority),
      customFieldsPairs: pairCustomFields(item.customFieldsList),
    })),
  }));

  return template({
    ...dataset,
    groups: enrichedGroups,
    inlineCss: `${cssSrc}${orientationCss}`,
    isLandscape,
    previewBanner: extraContext?.previewBanner,
  });
}

async function withEphemeralHtmlUrl<T>(
  html: string,
  fn: (pageUrl: string) => Promise<T>
): Promise<T> {
  const body = Buffer.from(html, 'utf8');
  const tokenPath = `/r-${crypto.randomBytes(24).toString('hex')}.html`;

  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === tokenPath) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        Connection: 'close',
      });
      res.end(body);
      return;
    }
    res.writeHead(404, { Connection: 'close' });
    res.end('Not Found');
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo | null;
  if (!addr || typeof addr.port !== 'number') {
    server.close();
    throw new Error('Failed to bind ephemeral loopback HTTP server for PDF rendering.');
  }
  const pageUrl = `http://127.0.0.1:${addr.port}${tokenPath}`;

  try {
    return await fn(pageUrl);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

export async function generatePdfReport(
  dataset: ReportDataset,
  options?: Pick<ReportOptions, 'orientation'>,
  hbsPath = DEFAULT_HBS_PATH,
  cssPath = DEFAULT_CSS_PATH
): Promise<Buffer> {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error(
      'No Chrome/Edge executable found for PDF rendering. Set CHROME_PATH in .env.'
    );
  }

  const t0 = Date.now();
  const isLandscape = (dataset.templateLayout?.page.orientation ?? options?.orientation) === 'landscape';
  const html = await renderReportHtml(dataset, hbsPath, cssPath, {
    orientation: isLandscape ? 'landscape' : 'portrait',
  });
  const htmlBytes = Buffer.byteLength(html, 'utf8');
  console.log(
    `[pdf] Rendering ${dataset.issues.length} issues (HTML ${(htmlBytes / (1024 * 1024)).toFixed(2)} MB) via ${executablePath}`
  );

  const hasCustomHtml = Boolean(dataset.customHtmlTemplate && dataset.customHtmlTemplate.trim() !== '');

  try {
    const pdfUint8 = await withEphemeralHtmlUrl(html, (pageUrl) =>
      withPdfPage(executablePath, async (page) => {
        if (hasCustomHtml) {
          await page.setJavaScriptEnabled(false);
          await page.setRequestInterception(true);
          page.on('request', (req) => {
            if (req.isInterceptResolutionHandled()) return;
            const reqUrl = req.url();
            if (reqUrl === pageUrl || reqUrl.startsWith('data:')) {
              void req.continue();
            } else {
              void req.abort('blockedbyclient');
            }
          });
        }
        await page.goto(pageUrl, { waitUntil: 'load', timeout: 180_000 });
        return page.pdf({
          format: 'A4',
          landscape: isLandscape,
          printBackground: true,
          timeout: 180_000,
          displayHeaderFooter: true,
          headerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 11mm;display:flex;justify-content:space-between;font-family:${PDF_HEADER_FOOTER_FONT};">
        <span>${escapeHtml(dataset.companyName)} · ${escapeHtml(dataset.projectTitle)}</span>
        <span>${escapeHtml(dataset.titleEn)}</span>
      </div>`,
          footerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 11mm;display:flex;justify-content:space-between;font-family:${PDF_HEADER_FOOTER_FONT};">
        <span>Generated: ${escapeHtml(dataset.generatedDate)}</span>
        <span>Page <span class="pageNumber"></span> / <span class="totalPages"></span></span>
      </div>`,
          margin: {
            top: '15mm',
            bottom: '15mm',
            left: '11mm',
            right: '11mm',
          },
        });
      })
    );
    console.log(`[pdf] Completed ${(pdfUint8.length / (1024 * 1024)).toFixed(2)} MB PDF in ${Date.now() - t0}ms`);
    return Buffer.from(pdfUint8);
  } catch (err) {
    console.error(`[pdf] Failed after ${Date.now() - t0}ms:`, err);
    throw err;
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
