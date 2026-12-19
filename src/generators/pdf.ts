import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Handlebars from 'handlebars';
import { readAssetText } from '../config/runtime-paths.js';
import { CustomFieldDisplayItem, ReportDataset, ReportOptions } from '../redmine/types.js';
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
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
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
  if (dataset.templateLayout) {
    return renderLayoutHtml(dataset, dataset.templateLayout, extraContext, cssPath);
  }

  registerHelpers();
  const [template, cssSrc] = await Promise.all([
    hbsPath === DEFAULT_HBS_PATH
      ? getDefaultCompiledHbs()
      : fs.readFile(hbsPath, 'utf8').then((src) => Handlebars.compile(src)),
    cssPath === DEFAULT_CSS_PATH ? getDefaultCssSrc() : fs.readFile(cssPath, 'utf8'),
  ]);

  const isLandscape = extraContext?.orientation === 'landscape';
  const orientationCss = isLandscape
    ? `\n@page { size: A4 landscape; margin: 15mm 11mm 15mm 11mm; }
.cover-page { min-height: 172mm; padding: 6px 6px; }
.cover-hero { margin: 14px 0 12px; padding: 16px 20px; }
.cover-kpi-grid { margin: 10px 0 12px; }
.sign-cell { height: 54px; padding: 10px 12px; }`
    : '';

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
  const tmpHtmlPath = path.join(os.tmpdir(), `redmine-report-${crypto.randomUUID()}.html`);
  await fs.writeFile(tmpHtmlPath, html, 'utf8');
  console.log(
    `[pdf] Rendering ${dataset.issues.length} issues (HTML ${(htmlBytes / (1024 * 1024)).toFixed(2)} MB) via ${executablePath}`
  );

  try {
    const pdfUint8 = await withPdfPage(executablePath, async (page) => {
      await page.goto(pathToFileURL(tmpHtmlPath).href, { waitUntil: 'load', timeout: 180_000 });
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
    });
    console.log(`[pdf] Completed ${(pdfUint8.length / (1024 * 1024)).toFixed(2)} MB PDF in ${Date.now() - t0}ms`);
    return Buffer.from(pdfUint8);
  } catch (err) {
    console.error(`[pdf] Failed after ${Date.now() - t0}ms:`, err);
    throw err;
  } finally {
    await fs.rm(tmpHtmlPath, { force: true }).catch(() => {});
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
