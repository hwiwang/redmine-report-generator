import { IssueMediaResult } from './media.js';
import {
  CustomBreakdownStat,
  CustomFieldDisplayItem,
  MediaSlotOption,
  MediaSlotPair,
  NormalizedIssue,
  NormalizedJournalEntry,
  NormalizedMediaSlot,
  ProcessedImage,
  RedmineCustomFieldDef,
  RedmineIssue,
  RedmineJournal,
  RedmineMetadata,
  ReportDataset,
  ReportGroup,
  ReportOptions,
  ReportStats,
  StatBucket,
  StatDimensionOption,
} from './types.js';

const UNASSIGNED_GROUP = '未分类 / Unassigned';
export const DEFAULT_COVER_SIGNATURES: [string, string, string] = [
  '编制 / Prepared By',
  '审核 / Reviewed By',
  '批准 / Approved By',
];

export function formatDateOnly(isoOrDate?: string | null): string {
  if (!isoOrDate) return '';
  return isoOrDate.slice(0, 10);
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function isAttachmentField(cfId: number, cfName: string, defs: RedmineCustomFieldDef[]): boolean {
  const def = defs.find((d) => d.id === cfId);
  if (def) return def.field_format === 'attachment';
  return /picture|photo|image|附件|照片/i.test(cfName);
}

function formatJournalDetails(journal: RedmineJournal, metadata: RedmineMetadata): string {
  if (!journal.details || journal.details.length === 0) return '';
  const statusMap = new Map(metadata.statuses.map((s) => [String(s.id), s.name]));
  const priorityMap = new Map(metadata.priorities.map((p) => [String(p.id), p.name]));
  const cfMap = new Map(metadata.customFields.map((c) => [String(c.id), c.name]));

  const parts: string[] = [];
  for (const d of journal.details) {
    if (d.property === 'attr') {
      if (d.name === 'status_id') {
        const oldName = statusMap.get(String(d.old_value ?? '')) ?? d.old_value ?? '-';
        const newName = statusMap.get(String(d.new_value ?? '')) ?? d.new_value ?? '-';
        parts.push(`Status: ${oldName} -> ${newName}`);
      } else if (d.name === 'priority_id') {
        const oldName = priorityMap.get(String(d.old_value ?? '')) ?? d.old_value ?? '-';
        const newName = priorityMap.get(String(d.new_value ?? '')) ?? d.new_value ?? '-';
        parts.push(`Priority: ${oldName} -> ${newName}`);
      } else if (d.name === 'done_ratio') {
        parts.push(`Done%: ${d.old_value ?? 0}% -> ${d.new_value ?? 0}%`);
      } else {
        parts.push(`${d.name}: ${d.old_value ?? '-'} -> ${d.new_value ?? '-'}`);
      }
    } else if (d.property === 'cf') {
      const fieldName = cfMap.get(d.name) ?? `cf_${d.name}`;
      parts.push(`${fieldName}: ${d.old_value ?? '-'} -> ${d.new_value ?? '-'}`);
    } else if (d.property === 'attachment') {
      parts.push(`Attachment ${d.new_value ?? d.name}`);
    }
  }
  return parts.join('; ');
}

export function resolveActiveMediaSlots(
  rawIssues: RedmineIssue[],
  mediaMap: Map<number, IssueMediaResult>,
  metadata: RedmineMetadata,
  configuredSlots?: MediaSlotOption[]
): MediaSlotOption[] {
  if (configuredSlots && configuredSlots.length > 0) {
    return configuredSlots;
  }

  const slotLabelMap = new Map<string, string>();
  const presentKeys = new Set<string>();

  for (const cf of metadata.customFields) {
    if (cf.field_format === 'attachment') {
      slotLabelMap.set(`cf_${cf.id}`, cf.name);
    }
  }

  let hasAnyRegularImg = false;
  for (const issue of rawIssues) {
    for (const cf of issue.custom_fields ?? []) {
      if (isAttachmentField(cf.id, cf.name, metadata.customFields)) {
        const key = `cf_${cf.id}`;
        if (!slotLabelMap.has(key)) slotLabelMap.set(key, cf.name);
        presentKeys.add(key);
      }
    }
    const media = mediaMap.get(issue.id);
    if (media) {
      for (const [k, imgs] of Object.entries(media.customImagesByKey)) {
        if (imgs.length > 0) presentKeys.add(k);
      }
      if (media.otherAttachmentImages.length > 0) {
        hasAnyRegularImg = true;
      }
    }
  }

  const discovered: MediaSlotOption[] = [];
  for (const [key, label] of slotLabelMap.entries()) {
    if (presentKeys.has(key)) {
      discovered.push({ key, label });
    }
  }

  // Sort common before/after slots naturally (As-found before Closed when both exist)
  discovered.sort((a, b) => {
    const score = (lbl: string) => {
      if (/as[\s_-]*found|before|整改前/i.test(lbl)) return 0;
      if (/closed|as[\s_-]*left|after|rectif|整改后/i.test(lbl)) return 1;
      return 2;
    };
    return score(a.label) - score(b.label);
  });

  if (hasAnyRegularImg) {
    discovered.push({ key: '__attachments', label: '其他附件图 / Attachments' });
  }

  return discovered;
}

function buildIssueSlots(
  media: IssueMediaResult | undefined,
  slotDefs: MediaSlotOption[]
): {
  mediaSlots: NormalizedMediaSlot[];
  slotPairs: MediaSlotPair[];
  otherAttachmentImages: ProcessedImage[];
} {
  const customImagesByKey = media?.customImagesByKey ?? {};
  const otherAttImgs = media?.otherAttachmentImages ?? [];
  const hasAttachmentsSlot = slotDefs.some((s) => s.key === '__attachments');

  const mediaSlots: NormalizedMediaSlot[] = slotDefs.map((def) => {
    const imgs = def.key === '__attachments' ? otherAttImgs : customImagesByKey[def.key] ?? [];
    return {
      key: def.key,
      label: def.label,
      images: imgs,
      primary: imgs[0] ?? null,
      hasImage: imgs.length > 0,
      extraCount: Math.max(0, imgs.length - 1),
    };
  });

  // Custom slots for side-by-side / grid display on issue card
  const customSlots = mediaSlots.filter((s) => s.key !== '__attachments');
  const anyCustomHasImage = customSlots.some((s) => s.hasImage);
  const visibleCustomSlots = anyCustomHasImage
    ? customSlots.length === 2
      ? customSlots // Keep 2-column comparison layout even when one side has no photo yet
      : customSlots.filter((s) => s.hasImage)
    : [];

  const slotPairs: MediaSlotPair[] = [];
  for (let i = 0; i < visibleCustomSlots.length; i += 2) {
    slotPairs.push({
      left: visibleCustomSlots[i],
      right: visibleCustomSlots[i + 1],
    });
  }

  // If attachments slot is enabled (or not explicitly excluded when configured empty), expose otherAttachmentImages
  const showOtherAtt = slotDefs.length === 0 || hasAttachmentsSlot;
  return {
    mediaSlots,
    slotPairs,
    otherAttachmentImages: showOtherAtt ? otherAttImgs : [],
  };
}

export function normalizeIssue(
  issue: RedmineIssue,
  media: IssueMediaResult | undefined,
  metadata: RedmineMetadata,
  baseUrl: string,
  slotDefs: MediaSlotOption[] = []
): NormalizedIssue {
  const statusObj = metadata.statuses.find((s) => s.id === issue.status?.id);
  const isClosed = Boolean(issue.status?.is_closed ?? statusObj?.is_closed);

  const customFieldsMap: Record<string, string> = {};
  const customFieldsList: CustomFieldDisplayItem[] = [];

  for (const cf of issue.custom_fields ?? []) {
    if (isAttachmentField(cf.id, cf.name, metadata.customFields)) continue;
    const def = metadata.customFields.find((d) => d.id === cf.id);
    const value = Array.isArray(cf.value)
      ? cf.value.filter(Boolean).join(', ')
      : String(cf.value ?? '').trim();
    const key = `cf_${cf.id}`;
    customFieldsMap[key] = value;
    customFieldsList.push({
      id: cf.id,
      key,
      name: def?.name || cf.name,
      value,
    });
  }

  const { mediaSlots, slotPairs, otherAttachmentImages } = buildIssueSlots(media, slotDefs);
  const nonImageAttachments = media?.nonImageAttachments ?? [];

  const journals: NormalizedJournalEntry[] = (issue.journals ?? [])
    .map((j) => ({
      id: j.id,
      user: j.user?.name ?? 'System',
      createdOn: formatDateTime(j.created_on),
      notes: (j.notes ?? '').trim(),
      changesSummary: formatJournalDetails(j, metadata),
    }))
    .filter((j) => j.notes.length > 0 || j.changesSummary.length > 0);

  const noteEntries = journals.filter((j) => j.notes.length > 0);
  const latestNotes =
    noteEntries.length > 0
      ? `[${noteEntries[noteEntries.length - 1].createdOn} ${noteEntries[noteEntries.length - 1].user}] ${noteEntries[noteEntries.length - 1].notes}`
      : '';

  return {
    id: issue.id,
    url: `${baseUrl.replace(/\/+$/, '')}/issues/${issue.id}`,
    project: issue.project?.name ?? '',
    projectId: issue.project?.id ?? 0,
    tracker: issue.tracker?.name ?? '',
    trackerId: issue.tracker?.id ?? 0,
    status: issue.status?.name ?? '',
    statusId: issue.status?.id ?? 0,
    isClosed,
    priority: issue.priority?.name ?? '',
    priorityId: issue.priority?.id ?? 0,
    subject: issue.subject ?? '',
    description: (issue.description ?? '').trim(),
    author: issue.author?.name ?? '',
    assignedTo: issue.assigned_to?.name ?? '',
    startDate: formatDateOnly(issue.start_date),
    dueDate: formatDateOnly(issue.due_date),
    createdOn: formatDateTime(issue.created_on),
    updatedOn: formatDateTime(issue.updated_on),
    closedOn: formatDateTime(issue.closed_on),
    doneRatio: issue.done_ratio ?? 0,
    customFieldsMap,
    customFieldsList,
    customImagesByKey: media?.customImagesByKey ?? {},
    mediaSlots,
    slotPairs,
    hasAnyMediaSlots: slotPairs.length > 0,
    otherAttachmentImages,
    allAttachmentImages: media?.otherAttachmentImages ?? [],
    hasOtherImages: otherAttachmentImages.length > 0,
    nonImageAttachments,
    hasNonImageAttachments: nonImageAttachments.length > 0,
    journals,
    hasJournals: journals.length > 0,
    latestNotes,
  };
}

export function getIssueFieldValue(issue: NormalizedIssue, key: string): string {
  switch (key) {
    case 'id':
      return String(issue.id);
    case 'project':
      return issue.project;
    case 'tracker':
      return issue.tracker;
    case 'status':
      return issue.status;
    case 'priority':
      return issue.priority;
    case 'subject':
      return issue.subject;
    case 'description':
      return issue.description;
    case 'author':
      return issue.author;
    case 'assignedTo':
      return issue.assignedTo;
    case 'startDate':
      return issue.startDate;
    case 'dueDate':
      return issue.dueDate;
    case 'createdOn':
      return issue.createdOn;
    case 'updatedOn':
      return issue.updatedOn;
    case 'closedOn':
      return issue.closedOn;
    case 'doneRatio':
      return `${issue.doneRatio}%`;
    case 'latestNotes':
      return issue.latestNotes;
    default:
      if (key.startsWith('cf_')) {
        return issue.customFieldsMap[key] ?? '';
      }
      return '';
  }
}

export function resolveFieldLabel(key: string, metadata: RedmineMetadata): string {
  if (!key || key === 'none') return '全部记录 / All Issues';
  if (key === 'project') return '项目 / Project';
  if (key === 'tracker') return '跟踪标签 / Tracker';
  if (key === 'status') return '状态 / Status';
  if (key === 'priority') return '优先级 / Priority';
  if (key === 'assignedTo') return '责任人 / Assignee';
  if (key.startsWith('cf_')) {
    const id = Number(key.slice(3));
    const def = metadata.customFields.find((c) => c.id === id);
    return def ? def.name : key;
  }
  return key;
}

export const resolveGroupByLabel = resolveFieldLabel;

function buildBuckets(issues: NormalizedIssue[], selector: (issue: NormalizedIssue) => string): StatBucket[] {
  const map = new Map<string, NormalizedIssue[]>();
  for (const item of issues) {
    const raw = selector(item).trim();
    const key = raw || UNASSIGNED_GROUP;
    const arr = map.get(key);
    if (arr) arr.push(item);
    else map.set(key, [item]);
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => {
      if (a === UNASSIGNED_GROUP) return 1;
      if (b === UNASSIGNED_GROUP) return -1;
      return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' });
    })
    .map(([name, list]) => {
      const total = list.length;
      const closed = list.filter((x) => x.isClosed).length;
      const completed = list.filter((x) => !x.isClosed && /completed/i.test(x.status)).length;
      const open = total - closed;
      const rate = total > 0 ? `${((closed / total) * 100).toFixed(1)}%` : '0.0%';
      return { name, total, open, completed, closed, closureRate: rate };
    });
}

function resolveStatDimensions(
  issues: NormalizedIssue[],
  metadata: RedmineMetadata,
  groupBy: string,
  configured?: StatDimensionOption[]
): StatDimensionOption[] {
  if (configured && configured.length > 0) {
    return configured;
  }

  const auto: StatDimensionOption[] = [];
  for (const cf of metadata.customFields) {
    if (cf.field_format !== 'list' && cf.field_format !== 'enumeration') continue;
    const key = `cf_${cf.id}`;
    if (key === groupBy) continue;
    const hasValue = issues.some((i) => Boolean(i.customFieldsMap[key]?.trim()));
    if (hasValue) {
      auto.push({ key, label: cf.name });
    }
    if (auto.length >= 2) break;
  }
  return auto;
}

export function computeStats(
  issues: NormalizedIssue[],
  groupBy: string,
  metadata?: RedmineMetadata,
  statDimensions?: StatDimensionOption[]
): ReportStats {
  const total = issues.length;
  const closedCount = issues.filter((i) => i.isClosed).length;
  const openCount = total - closedCount;
  const inProgressCount = issues.filter((i) => !i.isClosed && /progress/i.test(i.status)).length;
  const completedCount = issues.filter((i) => !i.isClosed && /completed/i.test(i.status)).length;
  const closureRate = total > 0 ? `${((closedCount / total) * 100).toFixed(1)}%` : '0.0%';

  const dims =
    statDimensions && statDimensions.length > 0
      ? statDimensions
      : metadata
        ? resolveStatDimensions(issues, metadata, groupBy)
        : [];

  const customBreakdowns: CustomBreakdownStat[] = dims
    .map((dim) => {
      const buckets = buildBuckets(issues, (i) => getIssueFieldValue(i, dim.key));
      return {
        key: dim.key,
        title: `按 ${dim.label} 统计 / By ${dim.label}`,
        label: dim.label,
        buckets,
      };
    })
    .filter((bd) => bd.buckets.some((b) => b.name !== UNASSIGNED_GROUP));

  return {
    total,
    openCount,
    inProgressCount,
    completedCount,
    closedCount,
    closureRate,
    byStatus: buildBuckets(issues, (i) => i.status),
    byPriority: buildBuckets(issues, (i) => i.priority),
    byGroup:
      groupBy && groupBy !== 'none'
        ? buildBuckets(issues, (i) => getIssueFieldValue(i, groupBy))
        : buildBuckets(issues, () => '全部记录 / All Issues'),
    customBreakdowns,
  };
}

export function buildGroups(issues: NormalizedIssue[], groupBy: string): ReportGroup[] {
  if (!groupBy || groupBy === 'none') {
    const total = issues.length;
    const closedCount = issues.filter((i) => i.isClosed).length;
    return [
      {
        key: 'all',
        name: '全部记录 / All Issues',
        total,
        openCount: total - closedCount,
        closedCount,
        closureRate: total > 0 ? `${((closedCount / total) * 100).toFixed(1)}%` : '0.0%',
        items: issues,
      },
    ];
  }

  const map = new Map<string, NormalizedIssue[]>();
  for (const item of issues) {
    const raw = getIssueFieldValue(item, groupBy).trim();
    const key = raw || UNASSIGNED_GROUP;
    const arr = map.get(key);
    if (arr) arr.push(item);
    else map.set(key, [item]);
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => {
      if (a === UNASSIGNED_GROUP) return 1;
      if (b === UNASSIGNED_GROUP) return -1;
      return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' });
    })
    .map(([name, items]) => {
      const sortedItems = [...items].sort((a, b) => a.id - b.id);
      const total = sortedItems.length;
      const closedCount = sortedItems.filter((x) => x.isClosed).length;
      return {
        key: name,
        name,
        total,
        openCount: total - closedCount,
        closedCount,
        closureRate: total > 0 ? `${((closedCount / total) * 100).toFixed(1)}%` : '0.0%',
        items: sortedItems,
      };
    });
}

export function formatFieldValuesSummary(
  issues: NormalizedIssue[],
  fieldKey: string,
  label: string,
  maxItems = 5
): string {
  const unique = new Set<string>();
  for (const issue of issues) {
    const val = getIssueFieldValue(issue, fieldKey).trim();
    if (val) unique.add(val);
  }
  if (unique.size === 0) return '';
  const sorted = Array.from(unique).sort((a, b) =>
    a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' })
  );
  if (sorted.length <= maxItems) {
    return `${label}：${sorted.join(' / ')}`;
  }
  return `${label}：${sorted.slice(0, maxItems).join(' / ')} 等 ${sorted.length} 项`;
}

export function humanizeFilterSummary(
  rawSummary: string | undefined,
  metadata?: RedmineMetadata
): string {
  const trimmed = (rawSummary ?? '').trim();
  if (!trimmed) return '';
  if (!metadata) return trimmed;

  const cfMap = new Map(metadata.customFields.map((c) => [`cf_${c.id}`, c.name]));
  return trimmed.replace(/\b(cf_\d+)=/g, (_full, cfKey: string) => {
    const name = cfMap.get(cfKey) || cfKey;
    return `${name}：`;
  });
}

export function buildReportDataset(
  rawIssues: RedmineIssue[],
  mediaMap: Map<number, IssueMediaResult>,
  metadata: RedmineMetadata,
  options: ReportOptions,
  baseUrl: string
): ReportDataset {
  const mediaSlotDefs = resolveActiveMediaSlots(rawIssues, mediaMap, metadata, options.mediaSlots);
  const normalized = rawIssues.map((issue) =>
    normalizeIssue(issue, mediaMap.get(issue.id), metadata, baseUrl, mediaSlotDefs)
  );
  const groupBy = options.groupBy || 'none';
  const groups = buildGroups(normalized, groupBy);
  const stats = computeStats(normalized, groupBy, metadata, options.statDimensions);
  const nowIso = new Date().toISOString();

  const subtitleField = options.subtitleField && options.subtitleField !== 'manual' ? options.subtitleField : undefined;
  const subtitleFieldLabel = subtitleField ? resolveFieldLabel(subtitleField, metadata) : undefined;
  const resolvedDynamicSubtitle =
    subtitleField && subtitleFieldLabel
      ? formatFieldValuesSummary(normalized, subtitleField, subtitleFieldLabel)
      : '';
  const finalSubtitle = subtitleField ? resolvedDynamicSubtitle || options.subtitle || '' : options.subtitle || '';

  const humanizedFilter = humanizeFilterSummary(options.filterSummary, metadata);
  const isDefaultAllFilter =
    !humanizedFilter ||
    humanizedFilter === '全部记录 / All Issues' ||
    humanizedFilter === '全部筛选记录 / All Matched Issues';
  const finalFilterSummary =
    !isDefaultAllFilter
      ? humanizedFilter
      : resolvedDynamicSubtitle || '全部记录 / All Issues';

  const coverSignatures: [string, string, string] = [
    options.coverSignatures?.[0]?.trim() || DEFAULT_COVER_SIGNATURES[0],
    options.coverSignatures?.[1]?.trim() || DEFAULT_COVER_SIGNATURES[1],
    options.coverSignatures?.[2]?.trim() || DEFAULT_COVER_SIGNATURES[2],
  ];

  return {
    redmineUrl: baseUrl.replace(/\/+$/, ''),
    reportTitle: `${options.titleZh} / ${options.titleEn}`,
    titleZh: options.titleZh,
    titleEn: options.titleEn,
    subtitle: finalSubtitle,
    subtitleField,
    subtitleFieldLabel,
    companyName: options.companyName || 'Engineering Co.',
    projectTitle: options.projectTitle || 'Redmine Project',
    preparedBy: options.preparedBy || metadata.user?.name || metadata.user?.login || 'Engineer',
    generatedAt: formatDateTime(nowIso),
    generatedDate: formatDateOnly(nowIso),
    filterSummary: finalFilterSummary,
    groupByLabel: resolveFieldLabel(groupBy, metadata),
    includeJournals: options.includeJournals,
    columns: options.columns,
    mediaSlotDefs,
    templateLayout: options.templateLayout,
    excelTemplate: options.excelTemplate,
    unitProjectName: options.unitProjectName,
    coverSignatures,
    coverSig1: coverSignatures[0],
    coverSig2: coverSignatures[1],
    coverSig3: coverSignatures[2],
    coverSignAutoFillFirst: options.coverSignAutoFillFirst !== false,
    stats,
    groups,
    issues: normalized,
    singleIssueMode: Boolean(options.singleIssueMode),
    customExcelLayout: options.customExcelLayout,
    customHtmlTemplate: options.customHtmlTemplate,
    customCss: options.customCss,
  };
}

export function resolveLayoutBlockImages(issue: NormalizedIssue, fieldKey?: string) {
  if (!fieldKey) return [];
  if (fieldKey === '__attachments') {
    return issue.otherAttachmentImages;
  }
  return issue.customImagesByKey[fieldKey] ?? [];
}

export function sanitizeFilenameSegment(input: string): string {
  return (
    input
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 64) || 'Unassigned'
  );
}

export function splitDatasetByGroup(
  dataset: ReportDataset,
  groupBy: string
): Array<{ key: string; safeName: string; dataset: ReportDataset }> {
  const statDims: StatDimensionOption[] = dataset.stats.customBreakdowns.map((b) => ({
    key: b.key,
    label: b.label,
  }));

  return dataset.groups.map((group) => {
    const stats = computeStats(group.items, groupBy, undefined, statDims);
    let chunkSubtitle = `${dataset.subtitle ? `${dataset.subtitle} | ` : ''}${dataset.groupByLabel}: ${group.name}`;
    if (dataset.subtitleField && dataset.subtitleFieldLabel) {
      const dynamicSub = formatFieldValuesSummary(group.items, dataset.subtitleField, dataset.subtitleFieldLabel);
      if (dynamicSub) {
        chunkSubtitle =
          dataset.subtitleField === groupBy ? dynamicSub : `${dynamicSub} | ${dataset.groupByLabel}: ${group.name}`;
      }
    }
    return {
      key: group.key,
      safeName: sanitizeFilenameSegment(group.name),
      dataset: {
        ...dataset,
        subtitle: chunkSubtitle,
        stats,
        groups: [group],
        issues: group.items,
      },
    };
  });
}
