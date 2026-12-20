import type { ExcelTemplateLayout } from '../config/excel-templates.js';

export interface IdName {
  id: number;
  name: string;
}

export interface RedmineProject {
  id: number;
  identifier: string;
  name: string;
  description?: string;
  trackers?: IdName[];
  issue_custom_fields?: IdName[];
}

export interface RedmineTracker {
  id: number;
  name: string;
  default_status?: IdName;
  enabled_standard_fields?: string[];
}

export interface RedmineStatus {
  id: number;
  name: string;
  is_closed: boolean;
}

export interface RedminePriority {
  id: number;
  name: string;
  is_default?: boolean;
  active?: boolean;
}

export interface RedmineQuery {
  id: number;
  name: string;
  is_public: boolean;
  project_id: number | null;
}

export interface RedmineCustomFieldPossibleValue {
  value: string;
  label: string;
}

export interface RedmineCustomFieldDef {
  id: number;
  name: string;
  description?: string;
  customized_type?: string;
  field_format: string;
  multiple?: boolean;
  is_filter?: boolean;
  visible?: boolean;
  possible_values?: RedmineCustomFieldPossibleValue[];
  trackers?: IdName[];
}

export interface RedmineAttachment {
  id: number;
  filename: string;
  filesize: number;
  content_type?: string;
  description?: string | null;
  content_url: string;
  thumbnail_url?: string;
  author?: IdName;
  created_on?: string;
}

export interface RedmineJournalDetail {
  property: string;
  name: string;
  old_value?: string | null;
  new_value?: string | null;
}

export interface RedmineJournal {
  id: number;
  user?: IdName;
  notes?: string | null;
  created_on: string;
  private_notes?: boolean;
  details?: RedmineJournalDetail[];
}

export interface RedmineIssueCustomFieldValue {
  id: number;
  name: string;
  value: string | string[] | null;
}

export interface RedmineIssue {
  id: number;
  project: IdName;
  tracker: IdName;
  status: IdName & { is_closed?: boolean };
  priority: IdName;
  author: IdName;
  assigned_to?: IdName;
  category?: IdName;
  fixed_version?: IdName;
  subject: string;
  description?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  done_ratio?: number;
  created_on: string;
  updated_on: string;
  closed_on?: string | null;
  custom_fields?: RedmineIssueCustomFieldValue[];
  attachments?: RedmineAttachment[];
  journals?: RedmineJournal[];
}

export type RedmineAuth =
  | { type: 'apiKey'; apiKey: string }
  | { type: 'basic'; username: string; password: string };

export interface RedmineMembership {
  id: number;
  project: IdName;
  roles: IdName[];
}

export interface RedmineUser {
  id: number;
  login: string;
  firstname?: string;
  lastname?: string;
  name?: string;
  mail?: string;
  admin?: boolean;
  api_key?: string;
  memberships?: RedmineMembership[];
}

export interface ManagerAuthContext {
  user: RedmineUser;
  isAdmin: boolean;
  allowedRoleNames: string[];
  allowedProjectIds: number[];
  allowedProjectIdentifiers: string[];
  allowedProjects: RedmineProject[];
  actualRoleNames: string[];
}

export interface RedmineMetadata {
  user: RedmineUser | null;
  projects: RedmineProject[];
  trackers: RedmineTracker[];
  statuses: RedmineStatus[];
  priorities: RedminePriority[];
  queries: RedmineQuery[];
  customFields: RedmineCustomFieldDef[];
  authContext?: {
    isAdmin: boolean;
    allowedRoleNames: string[];
    managerProjects: Array<{ id: number; identifier: string; name: string }>;
  };
}

export interface ReportFilter {
  projectId?: string;
  queryId?: number;
  trackerIds?: number[];
  statusId?: string;
  priorityIds?: number[];
  issueIds?: number[];
  createdFrom?: string;
  createdTo?: string;
  updatedFrom?: string;
  updatedTo?: string;
  customFieldFilters?: Record<string, string>;
  rawQueryParams?: Array<[string, string]>;
  limit?: number;
  offset?: number;
}

export interface ProfileColumnConfig {
  key: string;
  labelZh: string;
  labelEn: string;
  width?: number;
}

export interface MediaSlotOption {
  key: string; // e.g. 'cf_7', 'cf_10', or '__attachments'
  label: string;
}

export interface StatDimensionOption {
  key: string; // e.g. 'cf_9', 'cf_10', 'tracker'
  label: string;
}

export interface ReportProfile {
  id: string;
  name: string;
  description: string;
  defaultProject?: string;
  titleZh: string;
  titleEn: string;
  subtitle: string;
  defaultGroupBy: string;
  columns: ProfileColumnConfig[];
}

export type ReportFormat = 'xlsx' | 'docx' | 'pdf';

export type TemplateBlockKind = 'field' | 'image' | 'journals' | 'nonImageFiles' | 'text' | 'signature';

export interface TemplateBlock {
  id: string;
  kind: TemplateBlockKind;
  fieldKey?: string;
  label?: string;
  showLabel?: boolean;
  colSpan: number; // 1..12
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

export interface ReportTemplatePageConfig {
  orientation: 'portrait' | 'landscape';
  showCover: boolean;
  showCoverSignature: boolean;
  showSummary: boolean;
  cardPageMode: 'flow' | 'one-per-page';
  accentColor: string;
}

export interface ReportTemplateLayout {
  version: 1;
  name?: string;
  page: ReportTemplatePageConfig;
  cardHeader: {
    show: boolean;
    showBadges: boolean;
  };
  cardRows: TemplateRow[];
}

export interface ReportOptions {
  profileId?: string;
  presetId?: string;
  titleZh: string;
  titleEn: string;
  subtitle?: string;
  subtitleField?: string;
  companyName?: string;
  projectTitle?: string;
  preparedBy?: string;
  groupBy: string;
  splitByGroup: boolean;
  includeJournals: boolean;
  formats: ReportFormat[];
  columns: ProfileColumnConfig[];
  mediaSlots?: MediaSlotOption[];
  statDimensions?: StatDimensionOption[];
  templateLayout?: ReportTemplateLayout;
  excelTemplate?: string;
  unitProjectName?: string;
  coverSignatures?: string[];
  coverSignAutoFillFirst?: boolean;
  orientation?: 'portrait' | 'landscape';
  filterSummary?: string;
  singleIssueMode?: boolean;
  customExcelLayout?: ExcelTemplateLayout;
  customHtmlTemplate?: string;
  customCss?: string;
}

export interface ProcessedImageVariant {
  buffer: Buffer;
  width: number;
  height: number;
  dataUri: string;
}

export interface ProcessedImage {
  attachmentId: number;
  filename: string;
  fieldLabel: string;
  slotKey: string;
  thumb: ProcessedImageVariant;
  medium: ProcessedImageVariant;
  contentUrl?: string;
  error?: string;
}

export interface NormalizedMediaSlot {
  key: string;
  label: string;
  images: ProcessedImage[];
  primary: ProcessedImage | null;
  hasImage: boolean;
  extraCount: number;
}

export interface MediaSlotPair {
  left: NormalizedMediaSlot;
  right?: NormalizedMediaSlot;
}

export interface NonImageAttachment {
  id: number;
  filename: string;
  filesize: number;
  filesizeLabel: string;
  contentUrl: string;
}

export interface NormalizedJournalEntry {
  id: number;
  user: string;
  createdOn: string;
  notes: string;
  changesSummary: string;
}

export interface CustomFieldDisplayItem {
  id: number;
  key: string;
  name: string;
  value: string;
}

export interface NormalizedIssue {
  id: number;
  url: string;
  project: string;
  projectId: number;
  tracker: string;
  trackerId: number;
  status: string;
  statusId: number;
  isClosed: boolean;
  priority: string;
  priorityId: number;
  subject: string;
  description: string;
  author: string;
  assignedTo: string;
  startDate: string;
  dueDate: string;
  createdOn: string;
  updatedOn: string;
  closedOn: string;
  doneRatio: number;
  customFieldsMap: Record<string, string>;
  customFieldsList: CustomFieldDisplayItem[];
  customImagesByKey: Record<string, ProcessedImage[]>;
  mediaSlots: NormalizedMediaSlot[];
  slotPairs: MediaSlotPair[];
  hasAnyMediaSlots: boolean;
  otherAttachmentImages: ProcessedImage[];
  allAttachmentImages?: ProcessedImage[];
  hasOtherImages: boolean;
  nonImageAttachments: NonImageAttachment[];
  hasNonImageAttachments: boolean;
  journals: NormalizedJournalEntry[];
  hasJournals: boolean;
  latestNotes: string;
}

export interface StatBucket {
  name: string;
  total: number;
  open: number;
  completed: number;
  closed: number;
  closureRate: string;
}

export interface CustomBreakdownStat {
  key: string;
  title: string;
  label: string;
  buckets: StatBucket[];
}

export interface ReportStats {
  total: number;
  openCount: number;
  inProgressCount: number;
  completedCount: number;
  closedCount: number;
  closureRate: string;
  byStatus: StatBucket[];
  byPriority: StatBucket[];
  byGroup: StatBucket[];
  customBreakdowns: CustomBreakdownStat[];
}

export interface ReportGroup {
  key: string;
  name: string;
  total: number;
  openCount: number;
  closedCount: number;
  closureRate: string;
  items: NormalizedIssue[];
}

export interface ReportDataset {
  redmineUrl: string;
  reportTitle: string;
  titleZh: string;
  titleEn: string;
  subtitle: string;
  subtitleField?: string;
  subtitleFieldLabel?: string;
  companyName: string;
  projectTitle: string;
  preparedBy: string;
  generatedAt: string;
  generatedDate: string;
  filterSummary: string;
  groupByLabel: string;
  includeJournals: boolean;
  columns: ProfileColumnConfig[];
  mediaSlotDefs: MediaSlotOption[];
  templateLayout?: ReportTemplateLayout;
  excelTemplate?: string;
  unitProjectName?: string;
  coverSignatures: [string, string, string];
  coverSig1: string;
  coverSig2: string;
  coverSig3: string;
  coverSignAutoFillFirst: boolean;
  stats: ReportStats;
  groups: ReportGroup[];
  issues: NormalizedIssue[];
  singleIssueMode?: boolean;
  customExcelLayout?: ExcelTemplateLayout;
  customHtmlTemplate?: string;
  customCss?: string;
}

export interface ProgressEvent {
  stage: 'queued' | 'fetching' | 'journals' | 'media' | 'normalizing' | 'rendering' | 'packaging' | 'done' | 'error';
  percent: number;
  message: string;
}
