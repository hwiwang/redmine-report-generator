import fs from 'node:fs/promises';
import path from 'node:path';
import { createReport } from 'docx-templates';
import { readAssetBuffer } from '../config/runtime-paths.js';
import { ProcessedImage, ReportDataset } from '../redmine/types.js';
import { stripHtmlToPlainText } from './excel-utils.js';
import { generateLayoutWordReport, generateSingleIssueWordReport } from './layout-word.js';

const DEFAULT_WORD_TEMPLATE = path.resolve(process.cwd(), 'templates', 'word', 'report-template.docx');
const CM_PER_PX_96DPI = 2.54 / 96;

let cachedDefaultWordTemplate: Buffer | null = null;

async function loadDefaultWordTemplate(): Promise<Buffer> {
  if (cachedDefaultWordTemplate) return cachedDefaultWordTemplate;
  cachedDefaultWordTemplate = await readAssetBuffer('templates/word/report-template.docx');
  return cachedDefaultWordTemplate;
}

function cleanRichText(val: string): string {
  if (!val || !/<[^>]+>/.test(val)) return val;
  return stripHtmlToPlainText(val);
}

export function fitCm(
  srcW: number,
  srcH: number,
  maxWcm: number,
  maxHcm: number
): { width: number; height: number } {
  if (!srcW || !srcH) {
    return { width: maxWcm, height: maxHcm };
  }
  // Never upscale small images beyond their natural 96 DPI physical size
  const ratio = Math.min(maxWcm / srcW, maxHcm / srcH, CM_PER_PX_96DPI);
  return {
    width: Math.max(0.8, Number((srcW * ratio).toFixed(2))),
    height: Math.max(0.8, Number((srcH * ratio).toFixed(2))),
  };
}

function buildImageResult(img: ProcessedImage | null | undefined, maxWcm: number, maxHcm: number) {
  if (!img || !img.medium.buffer || img.medium.buffer.length === 0) {
    return undefined;
  }
  const { width, height } = fitCm(img.medium.width, img.medium.height, maxWcm, maxHcm);
  return {
    width,
    height,
    data: img.medium.buffer,
    extension: '.jpg' as const,
  };
}

export async function generateWordReport(
  dataset: ReportDataset,
  templatePath = DEFAULT_WORD_TEMPLATE
): Promise<Buffer> {
  if (dataset.templateLayout) {
    return generateLayoutWordReport(dataset, dataset.templateLayout);
  }
  if (dataset.singleIssueMode) {
    return generateSingleIssueWordReport(dataset);
  }

  const template =
    templatePath === DEFAULT_WORD_TEMPLATE
      ? await loadDefaultWordTemplate()
      : await fs.readFile(templatePath);

  const enrichedData = {
    ...dataset,
    coverSig1Name: dataset.coverSignAutoFillFirst ? dataset.preparedBy : '_____________',
    coverSig1Date: dataset.coverSignAutoFillFirst ? dataset.generatedDate : '_____________',
    groups: dataset.groups.map((g) => ({
      ...g,
      items: g.items.map((item) => {
        const customFieldsPairs: Array<{
          leftName: string;
          leftValue: string;
          rightName: string;
          rightValue: string;
        }> = [];
        for (let i = 0; i < item.customFieldsList.length; i += 2) {
          const left = item.customFieldsList[i];
          const right = item.customFieldsList[i + 1];
          customFieldsPairs.push({
            leftName: left.name,
            leftValue: left.value.trim() || '-',
            rightName: right ? right.name : '',
            rightValue: right ? right.value.trim() || '-' : '',
          });
        }
        return {
          ...item,
          description: cleanRichText(item.description),
          latestNotes: cleanRichText(item.latestNotes),
          journals: item.journals.map((j) => ({
            ...j,
            notes: cleanRichText(j.notes),
          })),
          customFieldsPairs,
        };
      }),
    })),
  };

  const output = await createReport({
    template,
    data: enrichedData,
    cmdDelimiter: ['{{', '}}'],
    failFast: false,
    noSandbox: true,
    additionalJsContext: {
      renderSideImg: (img: ProcessedImage | null | undefined) => buildImageResult(img, 7.6, 5.8),
      renderWideImg: (img: ProcessedImage | null | undefined) => buildImageResult(img, 14.0, 8.8),
    },
  });

  return Buffer.from(output);
}
