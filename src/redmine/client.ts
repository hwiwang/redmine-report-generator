import { assertSafeResolvedHost, validateBasicHttpUrl } from '../config/security.js';
import { HttpError } from './auth.js';
import {
  RedmineAttachment,
  RedmineAuth,
  RedmineCustomFieldDef,
  RedmineIssue,
  RedmineMetadata,
  RedminePriority,
  RedmineProject,
  RedmineQuery,
  RedmineStatus,
  RedmineTracker,
  RedmineUser,
  ReportFilter,
} from './types.js';

export interface FetchIssuesProgress {
  fetched: number;
  total: number;
}

export interface RedmineClientOptions {
  /** Per-request JSON API timeout in ms (default: REDMINE_FETCH_TIMEOUT_MS or 20000) */
  timeoutMs?: number;
  /** Per-request binary download timeout in ms (default: REDMINE_DOWNLOAD_TIMEOUT_MS or 60000) */
  downloadTimeoutMs?: number;
  /** Max retries for transient network / 429 / 5xx errors (default: REDMINE_FETCH_MAX_RETRIES or 2) */
  maxRetries?: number;
  /** Base backoff delay in ms (default: 300) */
  retryBaseDelayMs?: number;
  /** Skip ALLOWED_REDMINE_HOSTS / BLOCK_PRIVATE_NETWORKS checks (for authorized plugin secret channel) */
  skipHostAllowlist?: boolean;
}

const RETRYABLE_HTTP_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const REDIRECT_HTTP_STATUS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;
const ISSUE_ID_BATCH_SIZE = 80;

const ALLOWED_RAW_QUERY_KEYS = new Set([
  'set_filter',
  'sort',
  'group_by',
  'query_id',
  'status_id',
  'tracker_id',
  'priority_id',
  'assigned_to_id',
  'author_id',
  'category_id',
  'fixed_version_id',
  'subproject_id',
  'subject',
  'description',
  'created_on',
  'updated_on',
  'start_date',
  'due_date',
  'closed_on',
  'f[]',
  'c[]',
]);

export function isAllowedRawQueryParamKey(key: string): boolean {
  const k = key.trim();
  if (!k) return false;
  if (ALLOWED_RAW_QUERY_KEYS.has(k)) return true;
  if (/^op\[[a-zA-Z0-9_.-]+\]$/.test(k)) return true;
  if (/^v\[[a-zA-Z0-9_.-]+\]\[\]$/.test(k)) return true;
  if (/^cf_\d+$/.test(k)) return true;
  return false;
}

function isSameOriginUrl(urlA: string, urlB: string): boolean {
  try {
    return new URL(urlA).origin === new URL(urlB).origin;
  } catch {
    return false;
  }
}

function stripSensitiveAuthHeaders(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  const entries =
    headers instanceof Headers
      ? Array.from(headers.entries())
      : Array.isArray(headers)
        ? headers
        : Object.entries(headers);
  for (const [k, v] of entries) {
    const lower = k.toLowerCase();
    if (lower === 'authorization' || lower === 'x-redmine-api-key' || lower === 'cookie') {
      continue;
    }
    out[k] = v;
  }
  return out;
}

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 10_000);
  }
  const dateMs = Date.parse(headerVal);
  if (!Number.isNaN(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), 10_000);
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class RedmineClient {
  public readonly baseUrl: string;
  public readonly authType: 'apiKey' | 'basic';
  private readonly auth: RedmineAuth;
  private readonly timeoutMs: number;
  private readonly downloadTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly skipHostAllowlist: boolean;

  constructor(baseUrl: string, auth: RedmineAuth | string, options?: RedmineClientOptions) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    if (typeof auth === 'string') {
      this.auth = { type: 'apiKey', apiKey: auth.trim() };
    } else if (auth.type === 'basic') {
      this.auth = {
        type: 'basic',
        username: auth.username,
        password: auth.password,
      };
    } else {
      this.auth = { type: 'apiKey', apiKey: auth.apiKey.trim() };
    }
    this.authType = this.auth.type;
    this.timeoutMs = options?.timeoutMs ?? parsePositiveIntEnv(process.env.REDMINE_FETCH_TIMEOUT_MS, 20_000);
    this.downloadTimeoutMs =
      options?.downloadTimeoutMs ?? parsePositiveIntEnv(process.env.REDMINE_DOWNLOAD_TIMEOUT_MS, 60_000);
    this.maxRetries = options?.maxRetries ?? parsePositiveIntEnv(process.env.REDMINE_FETCH_MAX_RETRIES, 2);
    this.retryBaseDelayMs = options?.retryBaseDelayMs ?? 300;
    this.skipHostAllowlist = Boolean(options?.skipHostAllowlist);
  }

  private get authHeaders(): Record<string, string> {
    if (this.auth.type === 'basic') {
      const encoded = Buffer.from(`${this.auth.username}:${this.auth.password}`, 'utf8').toString('base64');
      return { Authorization: `Basic ${encoded}` };
    }
    return { 'X-Redmine-API-Key': this.auth.apiKey };
  }

  private get headers(): Record<string, string> {
    return {
      ...this.authHeaders,
      Accept: 'application/json',
    };
  }

  private async fetchWithRetry(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<globalThis.Response> {
    let lastError: unknown;
    const totalAttempts = this.maxRetries + 1;

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      let currentUrl = url;
      let currentHeaders: HeadersInit | undefined = init.headers;
      let shouldRetryAttempt = false;

      try {
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), timeoutMs);
          timer.unref?.();

          let res: globalThis.Response;
          try {
            res = await fetch(currentUrl, {
              ...init,
              headers: currentHeaders,
              redirect: 'manual',
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timer);
          }

          if (REDIRECT_HTTP_STATUS.has(res.status)) {
            const location = res.headers.get('location');
            await res.arrayBuffer().catch(() => {});
            if (!location) {
              return res;
            }
            if (hop >= MAX_REDIRECTS) {
              throw new HttpError(502, `Redmine 重定向次数过多（超过 ${MAX_REDIRECTS} 次）：${currentUrl}`);
            }
            const nextUrl = new URL(location, currentUrl).toString();
            if (this.skipHostAllowlist) {
              validateBasicHttpUrl(nextUrl);
            } else {
              await assertSafeResolvedHost(nextUrl);
            }
            if (!isSameOriginUrl(currentUrl, nextUrl)) {
              currentHeaders = stripSensitiveAuthHeaders(currentHeaders);
            }
            currentUrl = nextUrl;
            continue;
          }

          if (RETRYABLE_HTTP_STATUS.has(res.status) && attempt < totalAttempts - 1) {
            // Drain body to allow underlying socket reuse
            await res.arrayBuffer().catch(() => {});
            const retryAfter = parseRetryAfterMs(res.headers.get('retry-after'));
            const backoff =
              retryAfter ??
              this.retryBaseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
            await sleep(backoff);
            shouldRetryAttempt = true;
            break;
          }

          return res;
        }

        if (shouldRetryAttempt) {
          continue;
        }
      } catch (err) {
        // Never retry SSRF/security or explicit HTTP policy rejections
        if (err instanceof HttpError) {
          throw err;
        }
        const isTimeout = err instanceof Error && err.name === 'AbortError';
        lastError = isTimeout
          ? new Error(`Redmine 请求超时 (${timeoutMs}ms): ${currentUrl}`)
          : err;

        if (attempt < totalAttempts - 1) {
          const backoff =
            this.retryBaseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
          await sleep(backoff);
          continue;
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private async requestJson<T>(path: string, allowForbidden = false): Promise<{ status: number; data: T | null }> {
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const res = await this.fetchWithRetry(url, { headers: this.headers }, this.timeoutMs);
    if (res.status === 401) {
      throw new HttpError(
        401,
        'Redmine 认证失败 (HTTP 401)：请检查用户名/密码或 API Key 是否正确，以及 Redmine 是否已启用 REST API。'
      );
    }
    if (allowForbidden && res.status === 403) {
      return { status: 403, data: null };
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Redmine API ${res.status} (${url}): ${body.slice(0, 300)}`);
    }
    const data = (await res.json()) as T;
    return { status: res.status, data };
  }

  public async getCurrentUserWithMemberships(): Promise<RedmineUser> {
    const { data } = await this.requestJson<{ user: RedmineUser }>('/users/current.json?include=memberships');
    if (!data?.user) {
      throw new HttpError(401, '无法识别当前登录的 Redmine 用户信息，请确认凭据有效。');
    }
    return data.user;
  }

  public async fetchAllProjects(): Promise<RedmineProject[]> {
    const allProjects: RedmineProject[] = [];
    let offset = 0;
    const limit = 100;
    const maxCap = 2000;

    while (allProjects.length < maxCap) {
      const { data } = await this.requestJson<{
        projects: RedmineProject[];
        total_count?: number;
        offset?: number;
        limit?: number;
      }>(`/projects.json?limit=${limit}&offset=${offset}&include=trackers,issue_custom_fields`);
      if (!data?.projects || data.projects.length === 0) break;
      allProjects.push(...data.projects);
      const total = data.total_count ?? allProjects.length;
      offset += data.projects.length;
      if (offset >= total || data.projects.length < limit) break;
    }

    return allProjects;
  }

  public async getMetadata(): Promise<RedmineMetadata> {
    const [userRes, projects, trackerRes, statusRes, priorityRes, queryRes, cfRes] = await Promise.all([
      this.requestJson<{ user: RedmineUser }>('/users/current.json?include=memberships', true),
      this.fetchAllProjects(),
      this.requestJson<{ trackers: RedmineTracker[] }>('/trackers.json'),
      this.requestJson<{ issue_statuses: RedmineStatus[] }>('/issue_statuses.json'),
      this.requestJson<{ issue_priorities: RedminePriority[] }>('/enumerations/issue_priorities.json'),
      this.requestJson<{ queries: RedmineQuery[] }>('/queries.json?limit=100', true),
      this.requestJson<{ custom_fields: RedmineCustomFieldDef[] }>('/custom_fields.json', true),
    ]);

    let customFields = cfRes.data?.custom_fields ?? [];
    if (customFields.length === 0) {
      customFields = await this.inferCustomFieldsFromIssues();
    }

    return {
      user: userRes.data?.user ?? null,
      projects,
      trackers: trackerRes.data?.trackers ?? [],
      statuses: statusRes.data?.issue_statuses ?? [],
      priorities: priorityRes.data?.issue_priorities ?? [],
      queries: queryRes.data?.queries ?? [],
      customFields: customFields.filter((cf) => !cf.customized_type || cf.customized_type === 'issue'),
    };
  }

  private async inferCustomFieldsFromIssues(): Promise<RedmineCustomFieldDef[]> {
    const res = await this.requestJson<{ issues: RedmineIssue[] }>('/issues.json?limit=25&status_id=*');
    const byId = new Map<number, RedmineCustomFieldDef>();
    for (const issue of res.data?.issues ?? []) {
      for (const cf of issue.custom_fields ?? []) {
        if (!byId.has(cf.id)) {
          const looksLikePicture = /picture|photo|image|附件|照片/i.test(cf.name);
          byId.set(cf.id, {
            id: cf.id,
            name: cf.name,
            field_format: looksLikePicture ? 'attachment' : 'string',
            visible: true,
          });
        }
      }
    }
    return Array.from(byId.values());
  }

  public buildIssuesPath(filter: ReportFilter, offset: number, pageLimit: number): string {
    const params = new URLSearchParams();
    params.set('limit', String(pageLimit));
    params.set('offset', String(offset));
    params.set('include', 'attachments');

    const hasExplicitIssueIds = Boolean(filter.issueIds && filter.issueIds.length > 0);
    const allowedRawParams =
      !hasExplicitIssueIds && filter.rawQueryParams?.length
        ? filter.rawQueryParams.filter(([k]) => isAllowedRawQueryParamKey(k))
        : [];
    const hasRawStatusOrSetFilter = allowedRawParams.some(([k]) => {
      const trimmed = k.trim();
      return trimmed === 'set_filter' || trimmed === 'status_id' || trimmed === 'query_id';
    });

    if (hasExplicitIssueIds && filter.issueIds) {
      params.set('issue_id', filter.issueIds.join(','));
      params.set('status_id', '*');
    } else if (filter.statusId && filter.statusId.trim() !== '') {
      params.set('status_id', filter.statusId.trim());
    } else if (!filter.queryId && !hasRawStatusOrSetFilter) {
      params.set('status_id', '*');
    }

    if (filter.queryId) {
      params.set('query_id', String(filter.queryId));
    }

    if (allowedRawParams.length > 0) {
      for (const [rawKey, rawVal] of allowedRawParams) {
        params.append(rawKey.trim(), rawVal);
      }
    }

    if (filter.trackerIds && filter.trackerIds.length > 0) {
      params.set('tracker_id', filter.trackerIds.length === 1 ? String(filter.trackerIds[0]) : filter.trackerIds.join('|'));
    }

    if (filter.priorityIds && filter.priorityIds.length > 0) {
      params.set('priority_id', filter.priorityIds.length === 1 ? String(filter.priorityIds[0]) : filter.priorityIds.join('|'));
    }

    const createdRange = formatDateRange(filter.createdFrom, filter.createdTo);
    if (createdRange) {
      params.set('created_on', createdRange);
    }

    const updatedRange = formatDateRange(filter.updatedFrom, filter.updatedTo);
    if (updatedRange) {
      params.set('updated_on', updatedRange);
    }

    if (filter.customFieldFilters) {
      for (const [rawKey, val] of Object.entries(filter.customFieldFilters)) {
        const trimmed = val?.trim();
        if (!trimmed) continue;
        const paramKey = rawKey.startsWith('cf_') ? rawKey : `cf_${rawKey}`;
        params.set(paramKey, trimmed);
      }
    }

    if (filter.projectId && filter.projectId.trim() !== '') {
      const encodedProj = encodeURIComponent(filter.projectId.trim());
      return `/projects/${encodedProj}/issues.json?${params.toString()}`;
    }

    return `/issues.json?${params.toString()}`;
  }

  public async fetchIssues(
    filter: ReportFilter,
    onProgress?: (progress: FetchIssuesProgress) => void
  ): Promise<{ issues: RedmineIssue[]; totalCount: number }> {
    if (filter.issueIds && filter.issueIds.length > ISSUE_ID_BATCH_SIZE) {
      const orderedUniqueIds: number[] = [];
      const seenIds = new Set<number>();
      for (const id of filter.issueIds) {
        if (Number.isInteger(id) && id > 0 && !seenIds.has(id)) {
          seenIds.add(id);
          orderedUniqueIds.push(id);
        }
      }

      const byId = new Map<number, RedmineIssue>();
      for (let i = 0; i < orderedUniqueIds.length; i += ISSUE_ID_BATCH_SIZE) {
        const batch = orderedUniqueIds.slice(i, i + ISSUE_ID_BATCH_SIZE);
        const batchRes = await this.fetchIssues({
          ...filter,
          issueIds: batch,
          offset: 0,
          limit: undefined,
        });
        for (const issue of batchRes.issues) {
          if (!byId.has(issue.id)) {
            byId.set(issue.id, issue);
          }
        }
        onProgress?.({ fetched: byId.size, total: orderedUniqueIds.length });
      }

      const merged = orderedUniqueIds
        .map((id) => byId.get(id))
        .filter((issue): issue is RedmineIssue => Boolean(issue));
      const totalCount = merged.length;
      const offset = filter.offset && filter.offset > 0 ? filter.offset : 0;
      const sliced =
        filter.limit && filter.limit > 0
          ? merged.slice(offset, offset + filter.limit)
          : offset > 0
            ? merged.slice(offset)
            : merged;

      return { issues: sliced, totalCount };
    }

    const maxIssues = filter.limit && filter.limit > 0 ? filter.limit : Infinity;
    const allIssues: RedmineIssue[] = [];
    let offset = filter.offset && filter.offset > 0 ? filter.offset : 0;
    let totalCount = 0;

    while (allIssues.length < maxIssues) {
      const remaining = Number.isFinite(maxIssues) ? maxIssues - allIssues.length : 100;
      const pageLimit = Math.min(100, Math.max(1, remaining));
      const path = this.buildIssuesPath(filter, offset, pageLimit);
      const { data } = await this.requestJson<{
        issues: RedmineIssue[];
        total_count: number;
        offset: number;
        limit: number;
      }>(path);

      if (!data) break;
      totalCount = data.total_count ?? data.issues.length;
      if (data.issues.length === 0) break;

      allIssues.push(...data.issues);
      onProgress?.({ fetched: allIssues.length, total: totalCount });

      offset += data.issues.length;
      if (offset >= totalCount || allIssues.length >= totalCount) {
        break;
      }
    }

    const sliced = Number.isFinite(maxIssues) ? allIssues.slice(0, maxIssues) : allIssues;
    return { issues: sliced, totalCount: totalCount || sliced.length };
  }

  public async enrichWithJournals(
    issues: RedmineIssue[],
    concurrency = 6,
    onProgress?: (completed: number, total: number) => void
  ): Promise<RedmineIssue[]> {
    if (issues.length === 0) return issues;
    const results: RedmineIssue[] = [...issues];
    let index = 0;
    let completed = 0;

    const worker = async () => {
      while (index < results.length) {
        const current = index++;
        const issue = results[current];
        const { data } = await this.requestJson<{ issue: RedmineIssue }>(
          `/issues/${issue.id}.json?include=attachments,journals`
        );
        if (data?.issue) {
          results[current] = {
            ...issue,
            ...data.issue,
            attachments: data.issue.attachments ?? issue.attachments ?? [],
            journals: data.issue.journals ?? [],
          };
        }
        completed++;
        onProgress?.(completed, results.length);
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, results.length) }, () => worker());
    await Promise.all(workers);
    return results;
  }

  public async getAttachmentMeta(attachmentId: number): Promise<RedmineAttachment> {
    const { data } = await this.requestJson<{ attachment: RedmineAttachment }>(`/attachments/${attachmentId}.json`);
    if (!data?.attachment) {
      throw new Error(`Attachment #${attachmentId} metadata not found`);
    }
    return data.attachment;
  }

  public async downloadBinary(url: string): Promise<Buffer> {
    const resolvedUrl = url.startsWith('http')
      ? url
      : `${this.baseUrl}${url.startsWith('/') ? url : `/${url}`}`;
    const sameOrigin = isSameOriginUrl(this.baseUrl, resolvedUrl);
    if (!sameOrigin) {
      if (this.skipHostAllowlist) {
        validateBasicHttpUrl(resolvedUrl);
      } else {
        await assertSafeResolvedHost(resolvedUrl);
      }
    }
    const res = await this.fetchWithRetry(
      resolvedUrl,
      { headers: sameOrigin ? this.authHeaders : {} },
      this.downloadTimeoutMs
    );
    if (!res.ok) {
      throw new Error(`Failed to download ${resolvedUrl}: HTTP ${res.status}`);
    }
    const arrayBuffer = await res.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }
}

function formatDateRange(from?: string, to?: string): string | null {
  const f = from?.trim();
  const t = to?.trim();
  if (f && t) return `><${f}|${t}`;
  if (f) return `>=${f}`;
  if (t) return `<=${t}`;
  return null;
}
