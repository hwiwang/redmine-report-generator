import fs from 'node:fs/promises';
import path from 'node:path';
import { readAssetText } from '../config/runtime-paths.js';
import { getIssueFieldValue, resolveLayoutBlockImages } from '../redmine/normalizer.js';
import {
  NormalizedIssue,
  ReportDataset,
  ReportTemplateLayout,
  StatBucket,
  TemplateBlock,
} from '../redmine/types.js';

const DEFAULT_CSS_PATH = path.resolve(process.cwd(), 'templates', 'pdf', 'report.css');
let cachedDefaultLayoutCss: string | null = null;

async function loadDefaultLayoutCss(): Promise<string> {
  if (cachedDefaultLayoutCss !== null) return cachedDefaultLayoutCss;
  cachedDefaultLayoutCss = await readAssetText('templates/pdf/report.css');
  return cachedDefaultLayoutCss;
}

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toCssSlug(val: string): string {
  return val.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-');
}

function sanitizeHexColor(hex?: string, fallback = '#1b365d'): string {
  if (!hex) return fallback;
  return /^#[0-9a-fA-F]{6}$/.test(hex.trim()) ? hex.trim() : fallback;
}

function renderStatTable(title: string, firstCol: string, buckets: StatBucket[]): string {
  const rows = buckets
    .map(
      (b) => `<tr>
        <td>${escapeHtml(b.name)}</td>
        <td class="num">${b.total}</td>
        <td class="num">${b.open}</td>
        <td class="num">${b.completed}</td>
        <td class="num">${b.closed}</td>
        <td class="num">${escapeHtml(b.closureRate)}</td>
      </tr>`
    )
    .join('');

  return `
    <h3 class="sub-heading">${escapeHtml(title)}</h3>
    <table class="data-table">
      <thead>
        <tr>
          <th>${escapeHtml(firstCol)}</th>
          <th class="num">总数 / Total</th>
          <th class="num">未关闭 / Open</th>
          <th class="num">待验证 / Completed</th>
          <th class="num">已关闭 / Closed</th>
          <th class="num">关闭率 / Rate</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function renderBlockHtml(issue: NormalizedIssue, block: TemplateBlock): string {
  const span = Math.min(12, Math.max(1, Math.round(block.colSpan || 12)));
  const align = block.align || 'left';
  const fontSize = block.fontSize === 'lg' ? '13px' : block.fontSize === 'sm' ? '9.5px' : '10.5px';
  const fontWeight = block.bold ? '700' : '400';
  const bg = block.bgColor && /^#[0-9a-fA-F]{6}$/.test(block.bgColor) ? block.bgColor : '#ffffff';
  const cellStyle = `grid-column: span ${span}; text-align: ${align}; font-size: ${fontSize}; background: ${bg};`;

  if (block.kind === 'field') {
    const rawVal = getIssueFieldValue(issue, block.fieldKey || '');
    const displayVal = rawVal.trim() ? escapeHtml(rawVal) : '<span class="muted-dash">-</span>';
    const labelHtml =
      block.showLabel !== false && block.label
        ? `<div class="d-cell-label">${escapeHtml(block.label)}</div>`
        : '';
    return `<div class="d-cell" style="${cellStyle}">
      ${labelHtml}
      <div class="d-cell-value" style="font-weight:${fontWeight};">${displayVal}</div>
    </div>`;
  }

  if (block.kind === 'image') {
    const imgs = resolveLayoutBlockImages(issue, block.fieldKey);
    const title = escapeHtml(block.label || block.fieldKey || '图片 / Picture');
    const heightPx = Math.min(480, Math.max(80, block.imageHeightPx || 190));

    if (imgs.length === 0) {
      return `<div class="d-cell d-photo-cell" style="${cellStyle}">
        <div class="photo-slot-title">${title}</div>
        <div class="photo-empty" style="height:${Math.min(heightPx, 130)}px;">暂无照片 / No Photo</div>
      </div>`;
    }

    if (imgs.length === 1) {
      const img = imgs[0];
      return `<div class="d-cell d-photo-cell" style="${cellStyle}">
        <div class="photo-slot-title">${title}</div>
        <div class="photo-frame" style="height:${heightPx}px;">
          <img src="${escapeHtml(img.medium.dataUri)}" alt="${escapeHtml(img.filename)}" decoding="async" />
        </div>
        <div class="photo-caption">${escapeHtml(img.filename)}</div>
      </div>`;
    }

    const items = imgs
      .map(
        (img) => `<div class="other-photo-item">
          <div class="photo-frame-sm" style="height:${Math.max(95, Math.round(heightPx * 0.72))}px;">
            <img src="${escapeHtml(img.medium.dataUri)}" alt="${escapeHtml(img.filename)}" decoding="async" />
          </div>
          <div class="photo-caption">${escapeHtml(img.filename)}</div>
        </div>`
      )
      .join('');

    return `<div class="d-cell d-photo-cell" style="${cellStyle}">
      <div class="photo-slot-title">${title} (${imgs.length})</div>
      <div class="d-multi-photo-grid">${items}</div>
    </div>`;
  }

  if (block.kind === 'journals') {
    const title = escapeHtml(block.label || '历史处理记录 / History & Journals');
    if (!issue.hasJournals) {
      return `<div class="d-cell" style="${cellStyle}">
        <div class="d-cell-label">${title}</div>
        <div class="muted-dash">暂无处理记录 / No Journals</div>
      </div>`;
    }
    const rows = issue.journals
      .map(
        (j) => `<tr>
          <td style="width:125px">${escapeHtml(j.createdOn)}</td>
          <td style="width:85px">${escapeHtml(j.user)}</td>
          <td>
            ${j.changesSummary ? `<div class="journal-changes">${escapeHtml(j.changesSummary)}</div>` : ''}
            ${j.notes ? `<div class="journal-notes">${escapeHtml(j.notes)}</div>` : ''}
          </td>
        </tr>`
      )
      .join('');
    return `<div class="d-cell" style="${cellStyle}">
      <div class="journals-title">${title}</div>
      <table class="journals-table">
        <thead><tr><th>时间 / Time</th><th>人员 / User</th><th>变更与备注 / Details &amp; Notes</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  if (block.kind === 'nonImageFiles') {
    const title = escapeHtml(block.label || '其他非图片附件 / Non-Image Files');
    if (!issue.hasNonImageAttachments) {
      return `<div class="d-cell" style="${cellStyle}">
        <div class="d-cell-label">${title}</div>
        <div class="muted-dash">无 / None</div>
      </div>`;
    }
    const chips = issue.nonImageAttachments
      .map((f) => `<span class="file-chip">${escapeHtml(f.filename)} (${escapeHtml(f.filesizeLabel)})</span>`)
      .join('');
    return `<div class="d-cell" style="${cellStyle}">
      <div class="d-cell-label">${title}</div>
      <div>${chips}</div>
    </div>`;
  }

  if (block.kind === 'text') {
    const labelHtml =
      block.showLabel && block.label ? `<div class="d-cell-label">${escapeHtml(block.label)}</div>` : '';
    return `<div class="d-cell" style="${cellStyle}">
      ${labelHtml}
      <div class="d-cell-value" style="font-weight:${fontWeight};">${escapeHtml(block.staticText || '')}</div>
    </div>`;
  }

  if (block.kind === 'signature') {
    const title = escapeHtml(block.label || '验收签字 / Sign-Off');
    return `<div class="d-cell d-sign-box" style="${cellStyle}">
      <div class="d-cell-label">${title}</div>
      <div class="d-sign-grid">
        <div>检查人 / Inspector: ______________<br/>日期 / Date: ______________</div>
        <div>复核人 / Reviewer: ______________<br/>日期 / Date: ______________</div>
        <div>批准 / Approved By: ______________<br/>日期 / Date: ______________</div>
      </div>
    </div>`;
  }

  return '';
}

export async function renderLayoutHtml(
  dataset: ReportDataset,
  layout: ReportTemplateLayout,
  extraContext?: { previewBanner?: string },
  cssPath = DEFAULT_CSS_PATH
): Promise<string> {
  const baseCss =
    cssPath === DEFAULT_CSS_PATH
      ? await loadDefaultLayoutCss()
      : await fs.readFile(cssPath, 'utf8');
  const accent = sanitizeHexColor(layout.page.accentColor);
  const isLandscape = layout.page.orientation === 'landscape';

  const landscapeOverride = isLandscape
    ? `
    .cover-page { min-height: 172mm; padding: 6px 6px; }
    .cover-hero { margin: 14px 0 12px; padding: 16px 20px; }
    .cover-kpi-grid { margin: 10px 0 12px; }
    .sign-cell { height: 54px; padding: 10px 12px; }
    `
    : '';

  const designerCss = `
    @page { size: A4 ${isLandscape ? 'landscape' : 'portrait'}; margin: 15mm 11mm 15mm 11mm; }
    ${landscapeOverride}
    :root { --designer-accent: ${accent}; }
    .brand-badge, .data-table th, .sign-table th, .group-header { background: var(--designer-accent) !important; border-color: var(--designer-accent) !important; }
    .section-heading { color: var(--designer-accent) !important; border-bottom-color: var(--designer-accent) !important; }
    .cover-top-bar { border-bottom-color: var(--designer-accent) !important; }
    .cover-hero { border-left-color: var(--designer-accent) !important; }
    .designer-grid-row { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 6px; margin-bottom: 6px; break-inside: avoid; page-break-inside: avoid; }
    .designer-grid-row:last-child { margin-bottom: 0; }
    .d-cell { border: 1px solid #cbd5e1; border-radius: 4px; padding: 5px 8px; overflow-wrap: break-word; min-width: 0; }
    .d-cell-label { font-size: 9px; font-weight: 700; color: #475569; margin-bottom: 2px; text-transform: none; }
    .d-cell-value { white-space: pre-wrap; color: #0f172a; line-height: 1.4; }
    .d-photo-cell { padding: 0; overflow: hidden; }
    .d-multi-photo-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 6px; padding: 6px; }
    .d-sign-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; font-size: 9.5px; line-height: 1.9; color: #334155; padding-top: 4px; }
    .muted-dash { color: #94a3b8; }
    .designer-card-break { page-break-before: always; break-before: page; }
  `;

  const bannerHtml = extraContext?.previewBanner
    ? `<div class="preview-notice-banner">${escapeHtml(extraContext.previewBanner)}</div>`
    : '';

  const coverHtml = layout.page.showCover
    ? `<section class="cover-page">
        <div class="cover-top-bar">
          <div class="brand-badge">${escapeHtml(dataset.companyName)}</div>
          <div class="project-tag">${escapeHtml(dataset.projectTitle)}</div>
        </div>
        <div class="cover-hero">
          <div class="cover-kicker">ENGINEERING INSPECTION &amp; CLOSURE REPORT</div>
          <h1 class="cover-title-zh">${escapeHtml(dataset.titleZh)}</h1>
          <h2 class="cover-title-en">${escapeHtml(dataset.titleEn)}</h2>
          ${dataset.subtitle ? `<p class="cover-subtitle">${escapeHtml(dataset.subtitle)}</p>` : ''}
        </div>
        <div class="cover-kpi-grid">
          <div class="kpi-box"><div class="kpi-label">总项数 / Total</div><div class="kpi-value">${dataset.stats.total}</div></div>
          <div class="kpi-box kpi-open"><div class="kpi-label">未关闭 / Open</div><div class="kpi-value">${dataset.stats.openCount}</div></div>
          <div class="kpi-box kpi-completed"><div class="kpi-label">待验证 / Completed</div><div class="kpi-value">${dataset.stats.completedCount}</div></div>
          <div class="kpi-box kpi-closed"><div class="kpi-label">已关闭 / Closed</div><div class="kpi-value">${dataset.stats.closedCount}</div></div>
          <div class="kpi-box kpi-rate"><div class="kpi-label">关闭率 / Closure</div><div class="kpi-value">${escapeHtml(dataset.stats.closureRate)}</div></div>
        </div>
        <table class="cover-meta-table">
          <tbody>
            <tr><th>项目名称 / Project</th><td>${escapeHtml(dataset.projectTitle)}</td><th>生成日期 / Date</th><td>${escapeHtml(dataset.generatedAt)}</td></tr>
            <tr><th>数据来源 / Source</th><td>${escapeHtml(dataset.redmineUrl)}</td><th>编制人 / Prepared By</th><td>${escapeHtml(dataset.preparedBy)}</td></tr>
            <tr><th>分组维度 / Grouped By</th><td>${escapeHtml(dataset.groupByLabel)}</td><th>筛选条件 / Filter</th><td>${escapeHtml(dataset.filterSummary)}</td></tr>
          </tbody>
        </table>
        ${
          layout.page.showCoverSignature
            ? `<table class="sign-table">
                <thead><tr><th>${escapeHtml(dataset.coverSig1)}</th><th>${escapeHtml(dataset.coverSig2)}</th><th>${escapeHtml(dataset.coverSig3)}</th></tr></thead>
                <tbody><tr>
                  <td class="sign-cell">${
                    dataset.coverSignAutoFillFirst
                      ? `姓名/Name: ${escapeHtml(dataset.preparedBy)}<br/>日期/Date: ${escapeHtml(dataset.generatedDate)}`
                      : '姓名/Name: ______________<br/>日期/Date: ______________'
                  }</td>
                  <td class="sign-cell">姓名/Name: ______________<br/>日期/Date: ______________</td>
                  <td class="sign-cell">姓名/Name: ______________<br/>日期/Date: ______________</td>
                </tr></tbody>
              </table>`
            : '<div></div>'
        }
      </section>`
    : '';

  const summaryHtml = layout.page.showSummary
    ? `<section class="summary-page ${layout.page.showCover ? 'page-break' : ''}">
        <h2 class="section-heading">1. 统计汇总 / Executive Summary</h2>
        <div class="summary-two-col">
          <div>${renderStatTable('按状态统计 / By Status', '状态 / Status', dataset.stats.byStatus)}</div>
          <div>${renderStatTable('按等级统计 / By Priority', '等级 / Priority', dataset.stats.byPriority)}</div>
        </div>
        ${renderStatTable(`按分组统计 / Breakdown (${dataset.groupByLabel})`, '分组名称 / Group', dataset.stats.byGroup)}
        ${dataset.stats.customBreakdowns.map((bd) => renderStatTable(bd.title, bd.label, bd.buckets)).join('')}
      </section>`
    : '';

  let sectionNum = layout.page.showSummary ? 2 : 1;
  let globalCardIndex = 0;
  const needsInitialBreak = layout.page.showCover || layout.page.showSummary;

  const groupsHtml = dataset.groups
    .map((group) => {
      const groupHeaderHtml = `<div class="group-header">
        <div class="group-title">${escapeHtml(group.name)}</div>
        <div class="group-meta">共 ${group.total} 项 · 未关闭 ${group.openCount} · 已关闭 ${group.closedCount} · 关闭率 ${escapeHtml(group.closureRate)}</div>
      </div>`;

      const cardsHtml = group.items
        .map((item) => {
          const isBreak = layout.page.cardPageMode === 'one-per-page' && globalCardIndex > 0;
          globalCardIndex++;

          const headerHtml = layout.cardHeader.show
            ? `<div class="issue-card-header">
                <div class="issue-id-subject">
                  <span class="issue-id">#${item.id}</span>
                  <span class="issue-subject">${escapeHtml(item.subject)}</span>
                </div>
                ${
                  layout.cardHeader.showBadges
                    ? `<div class="issue-badges">
                        <span class="badge badge-tracker">${escapeHtml(item.tracker)}</span>
                        <span class="badge badge-priority priority-${toCssSlug(item.priority)}">${escapeHtml(item.priority)}</span>
                        <span class="badge badge-status status-${toCssSlug(item.status)}">${escapeHtml(item.status)}</span>
                      </div>`
                    : ''
                }
              </div>`
            : '';

          const rowsHtml = layout.cardRows
            .filter((row) => row.blocks.length > 0)
            .map(
              (row) => `<div class="designer-grid-row">
                ${row.blocks.map((b) => renderBlockHtml(item, b)).join('')}
              </div>`
            )
            .join('');

          return `<article class="issue-card ${isBreak ? 'designer-card-break' : ''}">
            ${headerHtml}
            ${rowsHtml}
          </article>`;
        })
        .join('');

      return `${groupHeaderHtml}${cardsHtml}`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(dataset.titleZh)} / ${escapeHtml(dataset.titleEn)}</title>
  <style>${baseCss}\n${designerCss}</style>
</head>
<body${isLandscape ? ' class="orientation-landscape"' : ''}>
  ${bannerHtml}
  ${coverHtml}
  ${summaryHtml}
  <section class="details-page ${needsInitialBreak ? 'page-break' : ''}">
    <h2 class="section-heading">${sectionNum}. 问题明细与图文记录 / Issue Details &amp; Photos</h2>
    ${groupsHtml}
  </section>
</body>
</html>`;
}
