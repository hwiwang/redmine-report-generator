export const DEFAULT_COVER_SIGNATURES = [
  '编制 / Prepared By',
  '审核 / Reviewed By',
  '批准 / Approved By',
] as const;

export const THREE_PARTY_COVER_SIGNATURES = ['施工单位', '总承包商', '业主单位'] as const;

export const STORAGE_KEYS = {
  connections: 'rrs_connections_v2',
  sessionSecrets: 'rrs_session_secrets_v1',
  presets: 'rrs_presets_v1',
} as const;

export type AuthType = 'basic' | 'apiKey';
export type ReportFormat = 'xlsx' | 'docx' | 'pdf';
export type PageSizeOption = 50 | 100 | 'all';
export type LayoutLimitOption = 20 | 50 | 'all';

export interface RedmineConnection {
  id: string;
  name: string;
  url: string;
  authType: AuthType;
  username: string;
  password: string;
  apiKey: string;
  companyName: string;
  projectTitle: string;
  isDefault: boolean;
  sessionOnly: boolean;
}

export interface AuthPayload {
  url: string;
  authType: AuthType;
  username?: string;
  password?: string;
  apiKey?: string;
  companyName?: string;
  projectTitle?: string;
}

export interface SessionSummary {
  redmineUrl: string;
  isAdmin?: boolean;
  user?: {
    id?: number;
    login?: string;
    name?: string;
    admin?: boolean;
  };
  allowedProjectIds?: number[];
  companyName?: string;
  projectTitle?: string;
}

export interface AuthTestResult {
  ok: boolean;
  isAdmin?: boolean;
  projectsCount?: number;
  customFieldsCount?: number;
  user?: {
    login?: string;
    name?: string;
  };
}

export interface CustomFieldDef {
  id: number;
  name: string;
  field_format: string;
  possible_values?: Array<{ value: string; label?: string }>;
  trackers?: Array<{ id: number; name?: string }>;
}

export interface ProjectDef {
  id: number;
  name: string;
  identifier: string;
  trackers?: Array<{ id: number; name: string }>;
  issue_custom_fields?: Array<{ id: number; name?: string }>;
}

export interface NamedId {
  id: number;
  name: string;
}

export interface RedmineMetadata {
  user?: {
    id?: number;
    login?: string;
    name?: string;
    admin?: boolean;
  };
  authContext?: {
    isAdmin?: boolean;
  };
  projects: ProjectDef[];
  trackers: NamedId[];
  statuses: NamedId[];
  priorities: NamedId[];
  queries: NamedId[];
  customFields: CustomFieldDef[];
}

export interface PreviewIssue {
  id: number;
  project: string;
  tracker: string;
  status: string;
  priority: string;
  subject: string;
  assignedTo?: string;
  startDate?: string;
  dueDate?: string;
  customFields?: Record<string, string>;
  customFieldsDisplay?: Array<{ name: string; value: string }>;
  photoSlots?: Array<{ key: string; name: string; count: number }>;
  totalPhotos: number;
}

export interface PreviewIssuesResponse {
  page: number;
  totalPages: number;
  totalMatched: number;
  previewCount: number;
  issues: PreviewIssue[];
}

export interface ExcelTemplateInfo {
  id: string;
  name: string;
  description?: string;
  supportsUnitProject?: boolean;
  defaultTitleZh?: string;
}

export interface ColumnConfig {
  key: string;
  labelZh: string;
  labelEn: string;
  width?: number;
  enabled: boolean;
}

export interface KeyLabelItem {
  key: string;
  label: string;
}

export type TemplateBlockKind =
  | 'field'
  | 'image'
  | 'journals'
  | 'nonImageFiles'
  | 'text'
  | 'signature';

export interface TemplateBlock {
  id: string;
  kind: TemplateBlockKind;
  fieldKey?: string;
  label?: string;
  showLabel?: boolean;
  colSpan: number;
  align?: 'left' | 'center' | 'right';
  fontSize?: 'sm' | 'md' | 'lg';
  bold?: boolean;
  bgColor?: string;
  imageHeightPx?: number;
  staticText?: string;
}

export interface TemplateRow {
  id: string;
  blocks: TemplateBlock[];
}

export interface TemplateLayout {
  version: 1;
  name?: string;
  page: {
    orientation: 'portrait' | 'landscape';
    showCover: boolean;
    showCoverSignature: boolean;
    showSummary: boolean;
    cardPageMode: 'flow' | 'one-per-page';
    accentColor: string;
  };
  cardHeader: {
    show: boolean;
    showBadges: boolean;
  };
  cardRows: TemplateRow[];
}

export interface ReportFilter {
  projectId?: string;
  queryId?: number;
  statusId?: string;
  trackerIds?: number[];
  priorityIds?: number[];
  issueIds?: number[];
  createdFrom?: string;
  createdTo?: string;
  customFieldFilters?: Record<string, string>;
}

export interface ReportOptions {
  presetId?: string;
  titleZh: string;
  titleEn: string;
  subtitle?: string;
  subtitleField?: string;
  groupBy: string;
  splitByGroup: boolean;
  includeJournals: boolean;
  formats: ReportFormat[];
  columns: Array<{ key: string; labelZh: string; labelEn: string; width?: number }>;
  mediaSlots?: KeyLabelItem[];
  statDimensions: KeyLabelItem[];
  templateLayout?: TemplateLayout;
  excelTemplate: string;
  unitProjectName?: string;
  coverSignatures: [string, string, string];
  coverSignAutoFillFirst: boolean;
  filterSummary?: string;
}

export interface BuiltinProfile {
  id: string;
  name: string;
  defaultProject?: string;
  titleZh?: string;
  titleEn?: string;
  subtitle?: string;
  defaultGroupBy?: string;
  columns?: Array<{ key: string; labelZh: string; labelEn: string; width?: number }>;
}

export interface LocalPreset {
  id: string;
  name: string;
  redmineUrl?: string;
  projectId?: string;
  filter?: ReportFilter;
  options?: Partial<ReportOptions>;
  updatedAt?: string;
}

export interface ProgressEvent {
  stage: string;
  message?: string;
  percent?: number;
}

export interface GeneratedFileEntry {
  format: string;
  filename: string;
  sizeBytes: number;
  downloadUrl: string;
}

export interface ReportJobResponse {
  jobId?: string;
  status: 'queued' | 'running' | 'done' | 'error';
  queuePosition?: number;
  events?: ProgressEvent[];
  files?: GeneratedFileEntry[];
  zipFile?: GeneratedFileEntry;
  warnings?: Array<{ format?: string; filename?: string; error?: string }>;
  error?: string;
}

export interface FilterFormState {
  projectId: string;
  queryId: string;
  statusId: string;
  trackerId: string;
  priorityId: string;
  issueIdsRaw: string;
  createdFrom: string;
  createdTo: string;
  customFieldFilters: Record<string, string>;
}

export interface WorkbenchOptionsState {
  titleZh: string;
  titleEn: string;
  subtitle: string;
  subtitleField: string;
  groupBy: string;
  splitByGroup: boolean;
  includeJournals: boolean;
  formats: ReportFormat[];
  excelTemplate: string;
  unitProjectName: string;
  coverSignatures: [string, string, string];
  coverSignAutoFillFirst: boolean;
}
