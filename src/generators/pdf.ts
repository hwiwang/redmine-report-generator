import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Handlebars from 'handlebars';
import puppeteer from 'puppeteer-core';
import { readAssetText } from '../config/runtime-paths.js';
import { CustomFieldDisplayItem, ReportDataset, ReportOptions } from '../redmine/types.js';
import { renderLayoutHtml } from './layout-html.js';

const DEFAULT_HBS_PATH = path.resolve(process.cwd(), 'templates', 'pdf', 'report.hbs');
const DEFAULT_CSS_PATH = path.resolve(process.cwd(), 'templates', 'pdf', 'report.css');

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
  extraContext?: { previewBanner?: string }
): Promise<string> {
  if (dataset.templateLayout) {
    return renderLayoutHtml(dataset, dataset.templateLayout, extraContext, cssPath);
  }

  registerHelpers();
  const [hbsSrc, cssSrc] = await Promise.all([
    hbsPath === DEFAULT_HBS_PATH ? readAssetText('templates/pdf/report.hbs') : fs.readFile(hbsPath, 'utf8'),
    cssPath === DEFAULT_CSS_PATH ? readAssetText('templates/pdf/report.css') : fs.readFile(cssPath, 'utf8'),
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

  const template = Handlebars.compile(hbsSrc);
  return template({
    ...dataset,
    groups: enrichedGroups,
    inlineCss: cssSrc,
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
  const html = await renderReportHtml(dataset, hbsPath, cssPath);
  const htmlBytes = Buffer.byteLength(html, 'utf8');
  const tmpHtmlPath = path.join(os.tmpdir(), `redmine-report-${crypto.randomUUID()}.html`);
  await fs.writeFile(tmpHtmlPath, html, 'utf8');
  console.log(
    `[pdf] Rendering ${dataset.issues.length} issues (HTML ${(htmlBytes / (1024 * 1024)).toFixed(2)} MB) via ${executablePath}`
  );
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    protocolTimeout: 300_000,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-extensions',
      '--font-render-hinting=none',
      '--allow-file-access-from-files',
    ],
  });

  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(tmpHtmlPath).href, { waitUntil: 'load', timeout: 180_000 });
    const isLandscape = (dataset.templateLayout?.page.orientation ?? options?.orientation) === 'landscape';
    const pdfUint8 = await page.pdf({
      format: 'A4',
      landscape: isLandscape,
      printBackground: true,
      timeout: 180_000,
      displayHeaderFooter: true,
      headerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 12mm;display:flex;justify-content:space-between;font-family:'Microsoft YaHei',sans-serif;">
        <span>${escapeHtml(dataset.companyName)} · ${escapeHtml(dataset.projectTitle)}</span>
        <span>${escapeHtml(dataset.titleEn)}</span>
      </div>`,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#64748b;padding:0 12mm;display:flex;justify-content:space-between;font-family:'Microsoft YaHei',sans-serif;">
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
    console.log(`[pdf] Completed ${(pdfUint8.length / (1024 * 1024)).toFixed(2)} MB PDF in ${Date.now() - t0}ms`);
    return Buffer.from(pdfUint8);
  } catch (err) {
    console.error(`[pdf] Failed after ${Date.now() - t0}ms:`, err);
    throw err;
  } finally {
    await browser.close();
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
