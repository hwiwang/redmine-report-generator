import fs from 'node:fs/promises';
import path from 'node:path';
import { Command } from 'commander';
import dotenv from 'dotenv';
import { getConnectionById, getDefaultConnection } from '../config/connections.js';
import { getPresetById } from '../config/presets.js';
import { loadReportProfiles } from '../config/profiles.js';
import { closeSharedPdfBrowser } from '../generators/pdf.js';
import { runReportPipeline } from '../generators/pipeline.js';
import { RedmineClient } from '../redmine/client.js';
import { ProfileColumnConfig, RedmineAuth, ReportFilter, ReportFormat, ReportOptions } from '../redmine/types.js';

dotenv.config();

function parseCsvIds(val?: string): number[] | undefined {
  if (!val) return undefined;
  const nums = val
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  return nums.length > 0 ? nums : undefined;
}

function parseCustomFilters(items: string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of items) {
    const idx = item.indexOf('=');
    if (idx <= 0) continue;
    const key = item.slice(0, idx).trim();
    const val = item.slice(idx + 1).trim();
    if (key && val) {
      out[key.startsWith('cf_') ? key : `cf_${key}`] = val;
    }
  }
  return out;
}

function buildAutoColumns(customFields: Array<{ id: number; name: string; field_format: string }>): ProfileColumnConfig[] {
  const cols: ProfileColumnConfig[] = [
    { key: 'id', labelZh: '编号', labelEn: 'ID', width: 10 },
    { key: 'project', labelZh: '项目', labelEn: 'Project', width: 18 },
    { key: 'tracker', labelZh: '类型', labelEn: 'Tracker', width: 15 },
    { key: 'status', labelZh: '状态', labelEn: 'Status', width: 14 },
    { key: 'priority', labelZh: '等级', labelEn: 'Priority', width: 11 },
  ];
  for (const cf of customFields) {
    if (cf.field_format === 'attachment') continue;
    cols.push({ key: `cf_${cf.id}`, labelZh: cf.name, labelEn: cf.name, width: 16 });
  }
  cols.push(
    { key: 'subject', labelZh: '主题', labelEn: 'Subject', width: 36 },
    { key: 'description', labelZh: '描述', labelEn: 'Description', width: 32 },
    { key: 'assignedTo', labelZh: '责任人', labelEn: 'Assignee', width: 14 },
    { key: 'startDate', labelZh: '开始日期', labelEn: 'Start Date', width: 13 },
    { key: 'dueDate', labelZh: '到期日期', labelEn: 'Due Date', width: 13 }
  );
  return cols;
}

async function main() {
  const program = new Command();
  program
    .name('redmine-report')
    .description('Universal Redmine engineering report generator (Excel, Word, PDF)')
    .option('--connection <id>', 'Saved Redmine connection ID from data/connections.json')
    .option('--url <url>', 'Redmine base URL (overrides connection & env)')
    .option('--api-key <key>', 'Redmine API Key')
    .option('--username <user>', 'Redmine username for Basic Auth')
    .option('--password <pass>', 'Redmine password for Basic Auth')
    .option('--preset <id>', 'Saved Report Preset ID from data/presets.json')
    .option('--profile <id>', 'Built-in legacy profile ID (punch-list, hse-finding, general)')
    .option('--project <idOrSlug>', 'Redmine project ID or identifier')
    .option('--query-id <id>', 'Redmine saved query ID')
    .option('--tracker <ids>', 'Comma-separated tracker IDs')
    .option('--status <status>', 'Status filter: open, closed, *, or numeric status ID', '*')
    .option('--priority <ids>', 'Comma-separated priority IDs')
    .option('--issue-ids <ids>', 'Comma-separated explicit issue IDs')
    .option('--cf <id=value...>', 'Custom field filter (repeatable, e.g. --cf 6=Area-100)', [])
    .option('--from <YYYY-MM-DD>', 'Created date start')
    .option('--to <YYYY-MM-DD>', 'Created date end')
    .option('--group-by <field>', 'Group by field: none, project, tracker, status, priority, or cf_<id>')
    .option('--split', 'Split output into separate files per group', false)
    .option('--include-journals', 'Include issue journals/history notes', false)
    .option('--formats <list>', 'Comma-separated formats: xlsx,docx,pdf', 'xlsx,docx,pdf')
    .option('--excel-template <id>', 'Excel template ID (default, sancha-siding, ...)')
    .option('--unit-project <text>', 'Override Row 2 单位工程名称 for grouped Excel templates')
    .option('--cover-signatures <list>', 'Comma-separated 3 cover signature column headers (e.g. 施工单位,总承包商,业主单位)')
    .option('--no-cover-sign-autofill', 'Leave first cover signature box blank instead of auto-filling preparedBy/date')
    .option('--orientation <mode>', 'PDF orientation: portrait or landscape', 'portrait')
    .option('--title <text>', 'Override Chinese report title')
    .option('--title-en <text>', 'Override English report title')
    .option('--subtitle <text>', 'Override report subtitle')
    .option('--subtitle-field <field>', 'Bind cover subtitle dynamically to a field (e.g. cf_6 for Unit, cf_4 for Sub Sys No.)')
    .option('--limit <n>', 'Limit maximum number of issues fetched')
    .option('--out <dir>', 'Output directory', process.env.OUTPUT_DIR || 'output')
    .option('--config <jsonPath>', 'Load filter & options from JSON file');

  program.parse(process.argv);
  const opts = program.opts();

  const preset = opts.preset ? await getPresetById(opts.preset) : null;
  if (opts.preset && !preset) {
    throw new Error(`Preset '${opts.preset}' not found in data/presets.json.`);
  }

  const targetConnId = opts.connection || preset?.connectionId;
  const conn = targetConnId ? await getConnectionById(targetConnId) : await getDefaultConnection();

  const redmineUrl = (opts.url || conn?.url || process.env.REDMINE_URL || '').trim().replace(/\/+$/, '');
  if (!redmineUrl) {
    throw new Error('Redmine URL is missing. Provide --url, REDMINE_URL in .env, or data/connections.json.');
  }
  const username = (opts.username || process.env.REDMINE_USERNAME || '').trim();
  const password = opts.password || process.env.REDMINE_PASSWORD || '';
  const apiKey = (opts.apiKey || conn?.apiKey || process.env.REDMINE_API_KEY || '').trim();

  let auth: RedmineAuth;
  if (username && password) {
    auth = { type: 'basic', username, password };
  } else if (apiKey) {
    auth = { type: 'apiKey', apiKey };
  } else {
    throw new Error('Redmine credentials missing. Provide --username/--password, --api-key, .env, or data/connections.json.');
  }

  const profiles = await loadReportProfiles();
  const profile = opts.profile ? profiles.find((p) => p.id === opts.profile) : undefined;

  let filter: ReportFilter = {
    ...(preset?.filter ?? {}),
    projectId: opts.project ?? preset?.projectId ?? preset?.filter?.projectId ?? profile?.defaultProject ?? undefined,
    queryId: opts.queryId ? Number(opts.queryId) : preset?.filter?.queryId,
    trackerIds: parseCsvIds(opts.tracker) ?? preset?.filter?.trackerIds,
    statusId: opts.status !== '*' ? opts.status : preset?.filter?.statusId ?? '*',
    priorityIds: parseCsvIds(opts.priority) ?? preset?.filter?.priorityIds,
    issueIds: parseCsvIds(opts.issueIds) ?? preset?.filter?.issueIds,
    createdFrom: opts.from ?? preset?.filter?.createdFrom,
    createdTo: opts.to ?? preset?.filter?.createdTo,
    customFieldFilters: {
      ...(preset?.filter?.customFieldFilters ?? {}),
      ...parseCustomFilters(opts.cf),
    },
    limit: opts.limit ? Number(opts.limit) : preset?.filter?.limit,
  };

  if (filter.issueIds?.length && !opts.project && !preset?.projectId) {
    filter.projectId = undefined;
  }

  const formats = String(opts.formats)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is ReportFormat => s === 'xlsx' || s === 'docx' || s === 'pdf');

  let columns = preset?.options?.columns ?? profile?.columns;
  if (!columns || columns.length === 0) {
    const client = new RedmineClient(redmineUrl, auth);
    const meta = await client.getMetadata();
    const projectObj = filter.projectId
      ? meta.projects.find((p) => p.identifier === filter.projectId || String(p.id) === filter.projectId)
      : undefined;
    const activeIds = projectObj?.issue_custom_fields ? new Set(projectObj.issue_custom_fields.map((c) => c.id)) : null;
    const scopedCfs = activeIds ? meta.customFields.filter((c) => activeIds.has(c.id)) : meta.customFields;
    columns = buildAutoColumns(scopedCfs);
  }

  const defaultTitle = conn?.projectTitle ? `${conn.projectTitle} 工程报告` : '工程问题汇总报告';
  const defaultTitleEn = conn?.projectTitle ? `${conn.projectTitle} Engineering Report` : 'Engineering Issue Report';

  const coverSignatures = opts.coverSignatures
    ? String(opts.coverSignatures)
        .split(',')
        .map((s) => s.trim())
        .slice(0, 3)
    : preset?.options?.coverSignatures;

  let options: ReportOptions = {
    ...(preset?.options ?? {}),
    profileId: profile?.id,
    presetId: preset?.id,
    titleZh: opts.title || preset?.options?.titleZh || profile?.titleZh || defaultTitle,
    titleEn: opts.titleEn || preset?.options?.titleEn || profile?.titleEn || defaultTitleEn,
    subtitle: opts.subtitle || preset?.options?.subtitle || profile?.subtitle || '',
    subtitleField: opts.subtitleField || preset?.options?.subtitleField,
    companyName: conn?.companyName || process.env.COMPANY_NAME || 'Engineering Co.',
    projectTitle: conn?.projectTitle || process.env.PROJECT_TITLE || conn?.name || 'Redmine Project',
    groupBy: opts.groupBy || preset?.options?.groupBy || profile?.defaultGroupBy || 'none',
    splitByGroup: Boolean(opts.split || preset?.options?.splitByGroup),
    includeJournals: Boolean(opts.includeJournals || preset?.options?.includeJournals),
    formats: formats.length > 0 ? formats : (preset?.options?.formats as ReportFormat[]) ?? ['xlsx', 'docx', 'pdf'],
    columns,
    excelTemplate: opts.excelTemplate || preset?.options?.excelTemplate,
    unitProjectName: opts.unitProject || preset?.options?.unitProjectName,
    coverSignatures,
    coverSignAutoFillFirst:
      opts.coverSignAutofill === false ? false : preset?.options?.coverSignAutoFillFirst ?? true,
    orientation: opts.orientation === 'landscape' ? 'landscape' : preset?.options?.orientation ?? 'portrait',
    filterSummary: buildFilterSummary(filter),
  };

  if (opts.config) {
    const cfgRaw = await fs.readFile(path.resolve(process.cwd(), opts.config), 'utf8');
    const cfg = JSON.parse(cfgRaw) as { filter?: Partial<ReportFilter>; options?: Partial<ReportOptions> };
    if (cfg.filter) filter = { ...filter, ...cfg.filter };
    if (cfg.options) options = { ...options, ...cfg.options };
  }

  const cacheDir = path.resolve(process.cwd(), process.env.CACHE_DIR || '.cache');
  const outputDir = path.resolve(process.cwd(), opts.out);

  let result;
  try {
    result = await runReportPipeline(
      { redmineUrl, auth, cacheDir, outputDir },
      filter,
      options,
      (ev) => {
        console.log(`[${String(ev.percent).padStart(3, ' ')}%] [${ev.stage}] ${ev.message}`);
      }
    );
  } finally {
    await closeSharedPdfBrowser();
  }

  console.log('\n=== Generated Files ===');
  for (const f of result.files) {
    console.log(`- ${f.filePath} (${(f.sizeBytes / 1024).toFixed(1)} KB)`);
  }
  if (result.zipFile) {
    console.log(`- ZIP Bundle: ${result.zipFile.filePath} (${(result.zipFile.sizeBytes / 1024).toFixed(1)} KB)`);
  }
}

function buildFilterSummary(filter: ReportFilter): string {
  const parts: string[] = [];
  if (filter.queryId) parts.push(`预设查询：#${filter.queryId}`);
  if (filter.issueIds?.length) parts.push(`编号：${filter.issueIds.join(',')}`);
  if (filter.customFieldFilters) {
    for (const [k, v] of Object.entries(filter.customFieldFilters)) {
      if (v) parts.push(`${k}=${v}`);
    }
  }
  if (filter.createdFrom || filter.createdTo) {
    parts.push(`创建日期：${filter.createdFrom || '*'} ~ ${filter.createdTo || '*'}`);
  }
  return parts.join(' | ');
}

main().catch((err) => {
  console.error('CLI Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
