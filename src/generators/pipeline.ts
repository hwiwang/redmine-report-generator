import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import archiver from 'archiver';
import { loadExcelTemplate } from '../config/excel-templates.js';
import { fetchAuthorizedIssues } from '../redmine/auth.js';
import { RedmineClient } from '../redmine/client.js';
import { MediaService } from '../redmine/media.js';
import { buildReportDataset, splitDatasetByGroup } from '../redmine/normalizer.js';
import {
  ManagerAuthContext,
  ProgressEvent,
  RedmineAuth,
  RedmineMetadata,
  ReportDataset,
  ReportFilter,
  ReportOptions,
} from '../redmine/types.js';
import { generateExcelReport } from './excel.js';
import { generatePdfReport } from './pdf.js';
import { generateWordReport } from './word.js';

export interface GeneratedFileEntry {
  filename: string;
  filePath: string;
  format: 'xlsx' | 'docx' | 'pdf' | 'zip';
  sizeBytes: number;
}

export interface FormatFailure {
  format: 'xlsx' | 'docx' | 'pdf';
  filename: string;
  error: string;
}

export interface PipelineResult {
  outputDir: string;
  totalIssues: number;
  files: GeneratedFileEntry[];
  zipFile?: GeneratedFileEntry;
  warnings?: FormatFailure[];
  dataset: ReportDataset;
}

export interface PipelineDeps {
  redmineUrl: string;
  apiKey?: string;
  auth?: RedmineAuth;
  authContext?: ManagerAuthContext;
  /** Optional pre-fetched or session-cached metadata provider to avoid redundant Redmine API calls */
  metadata?: RedmineMetadata;
  getMetadata?: () => Promise<RedmineMetadata>;
  skipHostAllowlist?: boolean;
  cacheDir: string;
  outputDir: string;
}

function releaseDatasetImageBuffers(dataset: ReportDataset, variant: 'thumb' | 'medium'): void {
  const empty = Buffer.alloc(0);
  const clearImg = (img: { thumb: { buffer: Buffer }; medium: { buffer: Buffer } } | null | undefined) => {
    if (img && img[variant].buffer.length > 0) {
      img[variant].buffer = empty;
    }
  };

  for (const issue of dataset.issues) {
    for (const imgs of Object.values(issue.customImagesByKey)) {
      for (const img of imgs) clearImg(img);
    }
    for (const slot of issue.mediaSlots) {
      clearImg(slot.primary);
      for (const img of slot.images) clearImg(img);
    }
    for (const pair of issue.slotPairs) {
      clearImg(pair.left.primary);
      for (const img of pair.left.images) clearImg(img);
      if (pair.right) {
        clearImg(pair.right.primary);
        for (const img of pair.right.images) clearImg(img);
      }
    }
    for (const img of issue.otherAttachmentImages) clearImg(img);
    for (const img of issue.allAttachmentImages ?? []) clearImg(img);
  }
}

async function renderFormatsForDataset(
  dataset: ReportDataset,
  baseName: string,
  outDir: string,
  options: ReportOptions,
  onFormatStart?: (fmt: 'xlsx' | 'docx' | 'pdf', index: number, total: number) => void,
  releaseAfterFormat = true
): Promise<{ files: GeneratedFileEntry[]; failures: FormatFailure[] }> {
  const results: GeneratedFileEntry[] = [];
  const failures: FormatFailure[] = [];
  const total = options.formats.length;

  for (let i = 0; i < total; i++) {
    const fmt = options.formats[i];
    onFormatStart?.(fmt, i, total);
    const filename = `${baseName}.${fmt}`;
    const filePath = path.join(outDir, filename);
    const fmtStart = Date.now();
    try {
      let buffer: Buffer;

      if (fmt === 'xlsx') {
        buffer = await generateExcelReport(dataset);
      } else if (fmt === 'docx') {
        buffer = await generateWordReport(dataset);
      } else {
        buffer = await generatePdfReport(dataset, { orientation: options.orientation });
      }

      await fs.writeFile(filePath, buffer);
      const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
      console.log(
        `[pipeline] Generated ${filename} (${(buffer.length / 1024).toFixed(1)} KB) in ${Date.now() - fmtStart}ms (rss=${rssMb} MB)`
      );
      results.push({
        filename,
        filePath,
        format: fmt,
        sizeBytes: buffer.length,
      });
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
      console.error(
        `[pipeline] Failed to render ${filename} after ${Date.now() - fmtStart}ms (rss=${rssMb} MB):`,
        err
      );
      failures.push({
        format: fmt,
        filename,
        error: errorMsg,
      });
    } finally {
      if (releaseAfterFormat) {
        const remaining = options.formats.slice(i + 1);
        if (fmt === 'xlsx' && !remaining.includes('xlsx')) {
          releaseDatasetImageBuffers(dataset, 'thumb');
        }
        if (fmt === 'docx' && !remaining.includes('docx')) {
          releaseDatasetImageBuffers(dataset, 'medium');
        }
      }
    }
  }

  return { files: results, failures };
}

async function createZipArchive(files: GeneratedFileEntry[], zipPath: string): Promise<GeneratedFileEntry> {
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });

    output.on('close', () => resolve());
    output.on('error', reject);
    archive.on('error', reject);

    archive.pipe(output);
    for (const f of files) {
      archive.file(f.filePath, { name: f.filename });
    }
    archive.finalize();
  });

  const stat = await fs.stat(zipPath);
  return {
    filename: path.basename(zipPath),
    filePath: zipPath,
    format: 'zip',
    sizeBytes: stat.size,
  };
}

export async function runReportPipeline(
  deps: PipelineDeps,
  filter: ReportFilter,
  options: ReportOptions,
  onProgress?: (ev: ProgressEvent) => void
): Promise<PipelineResult> {
  const effectiveAuth: RedmineAuth = deps.auth ?? { type: 'apiKey', apiKey: deps.apiKey ?? '' };
  const client = new RedmineClient(deps.redmineUrl, effectiveAuth, {
    skipHostAllowlist: deps.skipHostAllowlist,
  });
  const mediaService = new MediaService(client, deps.cacheDir);

  onProgress?.({ stage: 'fetching', percent: 5, message: '正在获取 Redmine 元数据与筛选记录...' });
  const progressHandler = (p: { fetched: number; total: number }) => {
    const pct = Math.min(25, 8 + Math.round((p.fetched / Math.max(1, p.total)) * 17));
    onProgress?.({ stage: 'fetching', percent: pct, message: `已拉取 ${p.fetched}/${p.total} 条记录...` });
  };

  const metadataPromise = deps.metadata
    ? Promise.resolve(deps.metadata)
    : deps.getMetadata
      ? deps.getMetadata()
      : client.getMetadata();

  const [metadata, fetched] = await Promise.all([
    metadataPromise,
    deps.authContext
      ? fetchAuthorizedIssues(client, filter, deps.authContext, progressHandler)
      : client.fetchIssues(filter, progressHandler),
  ]);

  let issues = fetched.issues;
  if (issues.length === 0) {
    throw new Error('当前筛选条件下未找到任何 Redmine 记录 / No issues matched the filter.');
  }

  const excelTpl =
    options.formats.includes('xlsx')
      ? options.customExcelLayout
        ? options.customExcelLayout
        : options.excelTemplate && options.excelTemplate !== 'default'
          ? await loadExcelTemplate(options.excelTemplate)
          : null
      : null;

  const needsJournals =
    options.includeJournals ||
    Boolean(options.templateLayout?.cardRows.some((r) => r.blocks.some((b) => b.kind === 'journals'))) ||
    Boolean(excelTpl?.requiresJournals) ||
    Boolean(options.customHtmlTemplate && /\bjournals\b|\blatestNotes\b/i.test(options.customHtmlTemplate));

  if (needsJournals) {
    onProgress?.({ stage: 'journals', percent: 28, message: `正在抓取 ${issues.length} 条记录的历史备注与变更详情...` });
    issues = await client.enrichWithJournals(issues, 6, (done, total) => {
      const pct = 28 + Math.round((done / Math.max(1, total)) * 20);
      onProgress?.({ stage: 'journals', percent: pct, message: `历史备注抓取进度 ${done}/${total}...` });
    });
  }

  const mediaLoadOptions = {
    loadThumbBuffer: options.formats.includes('xlsx'),
    loadMediumBuffer: options.formats.includes('docx'),
  };

  onProgress?.({ stage: 'media', percent: 50, message: '正在解析自定义图片字段与附件并生成压缩缓存...' });
  const mediaMap = await mediaService.processIssuesMedia(
    issues,
    metadata.customFields,
    4,
    (done, total) => {
      const pct = 50 + Math.round((done / Math.max(1, total)) * 24);
      onProgress?.({ stage: 'media', percent: pct, message: `图片处理进度 ${done}/${total}...` });
    },
    mediaLoadOptions
  );

  onProgress?.({ stage: 'normalizing', percent: 76, message: '正在聚合统计数据与构建分组模型...' });
  const dataset = buildReportDataset(issues, mediaMap, metadata, options, deps.redmineUrl);

  await fs.mkdir(deps.outputDir, { recursive: true });
  const dateTag = dataset.generatedDate.replace(/-/g, '');
  const allFiles: GeneratedFileEntry[] = [];
  const allFailures: FormatFailure[] = [];

  if (options.splitByGroup && dataset.groups.length > 1) {
    const chunks = splitDatasetByGroup(dataset, options.groupBy);
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const basePct = 78 + Math.round((i / chunks.length) * 16);
      const spanPct = 16 / chunks.length;
      const baseName = `${dateTag}_${chunk.safeName}_Report`;
      const chunkResult = await renderFormatsForDataset(
        chunk.dataset,
        baseName,
        deps.outputDir,
        options,
        (fmt, idx, total) => {
          const pct = Math.min(94, basePct + Math.round((idx / Math.max(1, total)) * spanPct));
          onProgress?.({
            stage: 'rendering',
            percent: pct,
            message: `正在生成分组报告 (${i + 1}/${chunks.length}): ${chunk.key} · ${fmt.toUpperCase()} (${idx + 1}/${total})`,
          });
        },
        false
      );
      allFiles.push(...chunkResult.files);
      allFailures.push(...chunkResult.failures);
    }
    // Release shared image buffers only after all split groups have finished rendering
    releaseDatasetImageBuffers(dataset, 'thumb');
    releaseDatasetImageBuffers(dataset, 'medium');
  } else {
    const baseName = `${dateTag}_Redmine_Report`;
    const rendered = await renderFormatsForDataset(dataset, baseName, deps.outputDir, options, (fmt, idx, total) => {
      const pct = Math.min(94, 82 + Math.round((idx / Math.max(1, total)) * 12));
      onProgress?.({
        stage: 'rendering',
        percent: pct,
        message: `正在渲染 ${fmt.toUpperCase()} (${idx + 1}/${total})...`,
      });
    });
    allFiles.push(...rendered.files);
    allFailures.push(...rendered.failures);
  }

  if (allFiles.length === 0) {
    const summary = allFailures.map((f) => `${f.format.toUpperCase()}: ${f.error}`).join('；');
    throw new Error(summary || '所有导出格式均生成失败');
  }

  let zipFile: GeneratedFileEntry | undefined;
  if (allFiles.length > 1) {
    onProgress?.({ stage: 'packaging', percent: 96, message: '正在打包多份报告为 ZIP...' });
    const zipPath = path.join(deps.outputDir, `${dateTag}_Redmine_Reports.zip`);
    zipFile = await createZipArchive(allFiles, zipPath);
  }

  const doneMessage =
    allFailures.length > 0
      ? `部分格式生成完成：输出 ${allFiles.length} 个文件；失败: ${allFailures.map((f) => `${f.format.toUpperCase()} (${f.error})`).join('；')}`
      : `报告生成完成！共 ${dataset.issues.length} 条记录，输出 ${allFiles.length} 个文件。`;

  onProgress?.({ stage: 'done', percent: 100, message: doneMessage });

  return {
    outputDir: deps.outputDir,
    totalIssues: dataset.issues.length,
    files: allFiles,
    zipFile,
    warnings: allFailures,
    dataset,
  };
}
