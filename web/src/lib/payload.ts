import {
  DEFAULT_COVER_SIGNATURES,
  type ColumnConfig,
  type CustomFieldDef,
  type FilterFormState,
  type KeyLabelItem,
  type NamedId,
  type RedmineMetadata,
  type ReportFilter,
  type ReportOptions,
  type TemplateLayout,
  type WorkbenchOptionsState,
} from './types';

export function getScopedTrackers(
  metadata: RedmineMetadata | null,
  projectSlug: string
): NamedId[] {
  if (!metadata) return [];
  const proj = projectSlug
    ? metadata.projects.find((p) => p.identifier === projectSlug || String(p.id) === projectSlug)
    : null;
  return proj && Array.isArray(proj.trackers) && proj.trackers.length > 0
    ? proj.trackers
    : metadata.trackers;
}

export function getScopedCustomFields(
  metadata: RedmineMetadata | null,
  projectSlug: string,
  trackerIdRaw: string,
  showAllFields: boolean
): CustomFieldDef[] {
  if (!metadata) return [];
  if (showAllFields) {
    return metadata.customFields;
  }
  const trackerId = trackerIdRaw ? Number(trackerIdRaw) : null;
  const proj = projectSlug
    ? metadata.projects.find((p) => p.identifier === projectSlug || String(p.id) === projectSlug)
    : null;

  let fields = metadata.customFields;
  if (proj && Array.isArray(proj.issue_custom_fields)) {
    const allowedIds = new Set(proj.issue_custom_fields.map((c) => c.id));
    fields = fields.filter((cf) => allowedIds.has(cf.id));
  }
  if (trackerId) {
    fields = fields.filter(
      (cf) => !cf.trackers || cf.trackers.length === 0 || cf.trackers.some((t) => t.id === trackerId)
    );
  }
  return fields;
}

export function buildAutoColumns(
  nonAttCfs: CustomFieldDef[],
  projectSlug: string
): ColumnConfig[] {
  return [
    { key: 'id', labelZh: '编号', labelEn: 'ID', width: 10, enabled: true },
    { key: 'project', labelZh: '项目', labelEn: 'Project', width: 16, enabled: !projectSlug },
    { key: 'tracker', labelZh: '类型', labelEn: 'Tracker', width: 15, enabled: true },
    { key: 'status', labelZh: '状态', labelEn: 'Status', width: 14, enabled: true },
    { key: 'priority', labelZh: '等级', labelEn: 'Priority', width: 10, enabled: true },
    ...nonAttCfs.map((cf) => ({
      key: `cf_${cf.id}`,
      labelZh: cf.name,
      labelEn: cf.name,
      width: 16,
      enabled: true,
    })),
    { key: 'subject', labelZh: '主题', labelEn: 'Subject', width: 36, enabled: true },
    { key: 'description', labelZh: '详细说明', labelEn: 'Description', width: 32, enabled: true },
    { key: 'assignedTo', labelZh: '责任人', labelEn: 'Assignee', width: 14, enabled: true },
    { key: 'startDate', labelZh: '开始日期', labelEn: 'Start Date', width: 13, enabled: true },
    { key: 'dueDate', labelZh: '到期日期', labelEn: 'Due Date', width: 13, enabled: true },
  ];
}

export function parseIssueIds(raw: string): number[] | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = trimmed
    .split(/[,\s，]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  return parsed.length > 0 ? parsed : undefined;
}

export interface CollectPayloadInput {
  metadata: RedmineMetadata | null;
  scopedCustomFields: CustomFieldDef[];
  filters: FilterFormState;
  options: WorkbenchOptionsState;
  activePresetId: string;
  columns: ColumnConfig[];
  selectedMediaSlots: KeyLabelItem[];
  selectedStatDims: KeyLabelItem[];
  designerEnabled: boolean;
  designerLayout: TemplateLayout;
  overrideIssueIds?: number[];
}

export function collectReportPayload(input: CollectPayloadInput): {
  filter: ReportFilter;
  options: ReportOptions;
} {
  const {
    metadata,
    scopedCustomFields,
    filters,
    options: opt,
    activePresetId,
    columns,
    selectedMediaSlots,
    selectedStatDims,
    designerEnabled,
    designerLayout,
    overrideIssueIds,
  } = input;

  const cfNameMap = new Map<string, string>();
  scopedCustomFields.forEach((cf) => cfNameMap.set(`cf_${cf.id}`, cf.name));

  const cleanedCustomFilters: Record<string, string> = {};
  Object.entries(filters.customFieldFilters).forEach(([k, v]) => {
    const val = v.trim();
    if (val) cleanedCustomFilters[k] = val;
  });

  const issueIds =
    overrideIssueIds && overrideIssueIds.length > 0
      ? overrideIssueIds
      : parseIssueIds(filters.issueIdsRaw);

  const filter: ReportFilter = {
    projectId: filters.projectId || undefined,
    queryId: filters.queryId ? Number(filters.queryId) : undefined,
    statusId: filters.statusId || '*',
    trackerIds: filters.trackerId ? [Number(filters.trackerId)] : undefined,
    priorityIds: filters.priorityId ? [Number(filters.priorityId)] : undefined,
    issueIds,
    createdFrom: filters.createdFrom || undefined,
    createdTo: filters.createdTo || undefined,
    customFieldFilters:
      Object.keys(cleanedCustomFilters).length > 0 ? cleanedCustomFilters : undefined,
  };

  const summaryParts: string[] = [];
  if (filter.queryId) {
    const q = metadata?.queries.find((x) => x.id === filter.queryId);
    summaryParts.push(`预设查询：${q ? `#${q.id} ${q.name}` : filter.queryId}`);
  }
  if (filter.trackerIds?.[0]) {
    const t = metadata?.trackers.find((x) => x.id === filter.trackerIds![0]);
    summaryParts.push(`类型：${t?.name || filter.trackerIds[0]}`);
  }
  if (filter.priorityIds?.[0]) {
    const p = metadata?.priorities.find((x) => x.id === filter.priorityIds![0]);
    summaryParts.push(`等级：${p?.name || filter.priorityIds[0]}`);
  }
  if (filter.issueIds && filter.issueIds.length > 0) {
    summaryParts.push(`编号：${filter.issueIds.join(',')}`);
  }
  Object.entries(cleanedCustomFilters).forEach(([k, v]) => {
    summaryParts.push(`${cfNameMap.get(k) || k}：${v}`);
  });
  if (filter.createdFrom || filter.createdTo) {
    summaryParts.push(`创建日期：${filter.createdFrom || '*'} ~ ${filter.createdTo || '*'}`);
  }

  const enabledColumns = columns
    .filter((c) => c.enabled)
    .map(({ key, labelZh, labelEn, width }) => ({ key, labelZh, labelEn, width }));

  const finalOptions: ReportOptions = {
    presetId: activePresetId !== '__auto__' ? activePresetId : undefined,
    titleZh: opt.titleZh.trim() || '工程问题报告',
    titleEn: opt.titleEn.trim() || 'Engineering Report',
    subtitle: opt.subtitle.trim(),
    subtitleField: opt.subtitleField || undefined,
    groupBy: opt.groupBy || 'none',
    splitByGroup: opt.splitByGroup,
    includeJournals: opt.includeJournals,
    formats: opt.formats.length > 0 ? opt.formats : ['xlsx'],
    columns:
      enabledColumns.length > 0
        ? enabledColumns
        : [
            { key: 'id', labelZh: '编号', labelEn: 'ID' },
            { key: 'subject', labelZh: '主题', labelEn: 'Subject' },
          ],
    mediaSlots: selectedMediaSlots.length > 0 ? selectedMediaSlots : undefined,
    statDimensions: selectedStatDims,
    templateLayout: designerEnabled
      ? (JSON.parse(JSON.stringify(designerLayout)) as TemplateLayout)
      : undefined,
    excelTemplate: opt.excelTemplate || 'default',
    unitProjectName: opt.unitProjectName.trim() || undefined,
    coverSignatures: [
      opt.coverSignatures[0]?.trim() || DEFAULT_COVER_SIGNATURES[0],
      opt.coverSignatures[1]?.trim() || DEFAULT_COVER_SIGNATURES[1],
      opt.coverSignatures[2]?.trim() || DEFAULT_COVER_SIGNATURES[2],
    ],
    coverSignAutoFillFirst: opt.coverSignAutoFillFirst,
    filterSummary: summaryParts.join(' | '),
  };

  return { filter, options: finalOptions };
}
