import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { listExcelTemplates } from '../config/excel-templates.js';
import { loadReportProfiles } from '../config/profiles.js';
import { validateRedmineTargetUrl } from '../config/security.js';
import { renderReportHtml } from '../generators/pdf.js';
import { FormatFailure, GeneratedFileEntry, runReportPipeline } from '../generators/pipeline.js';
import {
  collectIssueAttachmentIds,
  fetchAuthorizedIssues,
  HttpError,
  isProjectAllowed,
  verifyManagerAccess,
} from '../redmine/auth.js';
import { RedmineClient } from '../redmine/client.js';
import { MediaService } from '../redmine/media.js';
import { buildReportDataset, normalizeIssue } from '../redmine/normalizer.js';
import {
  ManagerAuthContext,
  ProgressEvent,
  RedmineAuth,
  ReportDataset,
  ReportFilter,
  ReportOptions,
} from '../redmine/types.js';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  parseCookies,
  SESSION_COOKIE_NAME,
  SessionStore,
  UserSession,
} from './session.js';

const filterSchema = z.object({
  projectId: z.string().optional(),
  queryId: z.number().int().positive().optional(),
  trackerIds: z.array(z.number().int().positive()).optional(),
  statusId: z.string().optional(),
  priorityIds: z.array(z.number().int().positive()).optional(),
  issueIds: z.array(z.number().int().positive()).optional(),
  createdFrom: z.string().optional(),
  createdTo: z.string().optional(),
  updatedFrom: z.string().optional(),
  updatedTo: z.string().optional(),
  customFieldFilters: z.record(z.string()).optional(),
  limit: z.number().int().positive().max(5000).optional(),
});

const columnSchema = z.object({
  key: z.string(),
  labelZh: z.string(),
  labelEn: z.string(),
  width: z.number().optional(),
});

const keyLabelSchema = z.object({
  key: z.string(),
  label: z.string(),
});

const templateBlockSchema = z.object({
  id: z.string(),
  kind: z.enum(['field', 'image', 'journals', 'nonImageFiles', 'text', 'signature']),
  fieldKey: z.string().optional(),
  label: z.string().optional(),
  showLabel: z.boolean().optional(),
  colSpan: z.number().int().min(1).max(12),
  align: z.enum(['left', 'center', 'right']).optional(),
  fontSize: z.enum(['sm', 'md', 'lg']).optional(),
  bold: z.boolean().optional(),
  bgColor: z.string().optional(),
  imageHeightPx: z.number().int().min(40).max(600).optional(),
  staticText: z.string().optional(),
});

const templateRowSchema = z.object({
  id: z.string(),
  blocks: z.array(templateBlockSchema),
});

const templateLayoutSchema = z.object({
  version: z.literal(1),
  name: z.string().optional(),
  page: z.object({
    orientation: z.enum(['portrait', 'landscape']).default('portrait'),
    showCover: z.boolean().default(true),
    showCoverSignature: z.boolean().default(true),
    showSummary: z.boolean().default(true),
    cardPageMode: z.enum(['flow', 'one-per-page']).default('flow'),
    accentColor: z.string().default('#1b365d'),
  }),
  cardHeader: z.object({
    show: z.boolean().default(true),
    showBadges: z.boolean().default(true),
  }),
  cardRows: z.array(templateRowSchema),
});

const optionsSchema = z.object({
  profileId: z.string().optional(),
  presetId: z.string().optional(),
  titleZh: z.string().min(1).default('工程报告'),
  titleEn: z.string().min(1).default('Engineering Report'),
  subtitle: z.string().optional(),
  subtitleField: z.string().optional(),
  companyName: z.string().optional(),
  projectTitle: z.string().optional(),
  preparedBy: z.string().optional(),
  groupBy: z.string().default('none'),
  splitByGroup: z.boolean().default(false),
  includeJournals: z.boolean().default(false),
  formats: z.array(z.enum(['xlsx', 'docx', 'pdf'])).min(1),
  columns: z.array(columnSchema).min(1),
  mediaSlots: z.array(keyLabelSchema).optional(),
  statDimensions: z.array(keyLabelSchema).optional(),
  templateLayout: templateLayoutSchema.optional(),
  excelTemplate: z.string().optional(),
  unitProjectName: z.string().optional(),
  coverSignatures: z.array(z.string()).max(3).optional(),
  coverSignAutoFillFirst: z.boolean().optional(),
  orientation: z.enum(['portrait', 'landscape']).optional(),
  filterSummary: z.string().optional(),
});

const generateRequestSchema = z.object({
  filter: filterSchema,
  options: optionsSchema,
});

const authRequestSchema = z.object({
  url: z.string().min(1),
  authType: z.enum(['basic', 'apiKey']).default('basic'),
  username: z.string().optional(),
  password: z.string().optional(),
  apiKey: z.string().optional(),
  companyName: z.string().optional(),
  projectTitle: z.string().optional(),
});

interface ReportJob {
  id: string;
  ownerSessionId: string | null;
  jobToken: string;
  status: 'running' | 'done' | 'error';
  createdAt: string;
  createdAtMs: number;
  outputDir: string;
  events: ProgressEvent[];
  files: GeneratedFileEntry[];
  zipFile?: GeneratedFileEntry;
  warnings?: FormatFailure[];
  totalIssues?: number;
  error?: string;
  listeners: Set<(ev: ProgressEvent) => void>;
}

interface AuthorizedContext {
  session: UserSession | null;
  redmineUrl: string;
  auth: RedmineAuth;
  authContext: ManagerAuthContext;
  companyName?: string;
  projectTitle?: string;
  isHeaderAuth: boolean;
}

export interface ServerConfig {
  defaultRedmineUrl: string;
  defaultApiKey: string;
  cacheDir: string;
  outputDir: string;
  companyName: string;
  projectTitle: string;
}

const JOB_TTL_MS = 2 * 3600 * 1000;

function buildRedmineAuthFromBody(parsed: z.infer<typeof authRequestSchema>): RedmineAuth {
  if (parsed.authType === 'basic') {
    const username = (parsed.username || '').trim();
    const password = parsed.password || '';
    if (!username || !password) {
      throw new HttpError(400, '请输入 Redmine 用户名和密码。');
    }
    return { type: 'basic', username, password };
  }
  const apiKey = (parsed.apiKey || '').trim();
  if (!apiKey) {
    throw new HttpError(400, '请输入 Redmine API Key。');
  }
  return { type: 'apiKey', apiKey };
}

function serializeSessionSummary(session: {
  redmineUrl: string;
  auth: RedmineAuth;
  companyName?: string;
  projectTitle?: string;
  authContext: ManagerAuthContext;
}) {
  return {
    redmineUrl: session.redmineUrl,
    authType: session.auth.type,
    username: session.auth.type === 'basic' ? session.auth.username : session.authContext.user.login,
    companyName: session.companyName,
    projectTitle: session.projectTitle,
    user: {
      id: session.authContext.user.id,
      login: session.authContext.user.login,
      name: session.authContext.user.name,
      firstname: session.authContext.user.firstname,
      lastname: session.authContext.user.lastname,
      admin: session.authContext.isAdmin,
    },
    isAdmin: session.authContext.isAdmin,
    allowedRoleNames: session.authContext.allowedRoleNames,
    managerProjects: session.authContext.allowedProjects.map((p) => ({
      id: p.id,
      identifier: p.identifier,
      name: p.name,
    })),
  };
}

export function createApiRouter(config: ServerConfig): Router {
  const router = Router();
  const sessionStore = new SessionStore();
  const jobs = new Map<string, ReportJob>();

  const jobSweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [id, job] of jobs.entries()) {
      if (job.status !== 'running' && now - job.createdAtMs > JOB_TTL_MS) {
        jobs.delete(id);
        void fs.rm(job.outputDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }, 15 * 60 * 1000);
  jobSweepTimer.unref();

  function getSessionFromCookie(req: Request): UserSession | null {
    const cookies = parseCookies(req.header('cookie'));
    return sessionStore.get(cookies[SESSION_COOKIE_NAME]);
  }

  async function resolveAuthorizedContext(req: Request): Promise<AuthorizedContext> {
    const session = getSessionFromCookie(req);
    if (session) {
      return {
        session,
        redmineUrl: session.redmineUrl,
        auth: session.auth,
        authContext: session.authContext,
        companyName: session.companyName,
        projectTitle: session.projectTitle,
        isHeaderAuth: false,
      };
    }

    // Header forwarding path for Redmine Ruby plugin / authorized sidecar integration
    const headerUrl = req.header('X-Redmine-URL')?.trim();
    const headerKey = req.header('X-Redmine-API-Key')?.trim();
    const headerUser = req.header('X-Redmine-Username')?.trim();
    const headerPass = req.header('X-Redmine-Password');

    if (headerUrl && (headerKey || (headerUser && headerPass))) {
      const redmineUrl = validateRedmineTargetUrl(headerUrl);
      const auth: RedmineAuth = headerKey
        ? { type: 'apiKey', apiKey: headerKey }
        : { type: 'basic', username: headerUser!, password: headerPass! };
      const client = new RedmineClient(redmineUrl, auth);
      const authContext = await verifyManagerAccess(client);
      return {
        session: null,
        redmineUrl,
        auth,
        authContext,
        companyName: req.header('X-Company-Name')?.trim() || config.companyName,
        projectTitle: req.header('X-Project-Title')?.trim() || config.projectTitle,
        isHeaderAuth: true,
      };
    }

    throw new HttpError(401, '未登录或会话已过期，请先配置并登录 Redmine 服务器。');
  }

  function authorizeJobAccess(req: Request, job: ReportJob): void {
    const session = getSessionFromCookie(req);
    if (session && job.ownerSessionId && session.id === job.ownerSessionId) {
      return;
    }
    const reqToken =
      req.header('X-Job-Token')?.trim() ||
      (typeof req.query.token === 'string' ? req.query.token.trim() : '');
    if (reqToken && job.jobToken && reqToken === job.jobToken) {
      return;
    }
    if (!session && !reqToken) {
      throw new HttpError(401, '未授权访问导出任务，请先登录。');
    }
    throw new HttpError(403, '无权访问他人创建的导出任务。');
  }

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  // === Auth & Session ===
  router.get('/auth/status', (req: Request, res: Response) => {
    const session = getSessionFromCookie(req);
    if (!session) {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      session: serializeSessionSummary(session),
    });
  });

  router.post('/auth/test', async (req: Request, res: Response) => {
    try {
      const parsed = authRequestSchema.parse(req.body);
      const redmineUrl = validateRedmineTargetUrl(parsed.url);
      const auth = buildRedmineAuthFromBody(parsed);
      const client = new RedmineClient(redmineUrl, auth);
      const [authContext, meta] = await Promise.all([
        verifyManagerAccess(client),
        client.getMetadata(),
      ]);

      res.json({
        ok: true,
        user: {
          id: authContext.user.id,
          login: authContext.user.login,
          name: authContext.user.name,
          admin: authContext.isAdmin,
        },
        isAdmin: authContext.isAdmin,
        allowedRoleNames: authContext.allowedRoleNames,
        managerProjects: authContext.allowedProjects.map((p) => ({
          id: p.id,
          identifier: p.identifier,
          name: p.name,
        })),
        projectsCount: authContext.allowedProjects.length,
        customFieldsCount: meta.customFields.length,
      });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 400;
      const message = err instanceof Error ? err.message : String(err);
      res.status(status).json({ ok: false, error: message });
    }
  });

  router.post('/auth/login', async (req: Request, res: Response, next) => {
    try {
      const parsed = authRequestSchema.parse(req.body);
      const redmineUrl = validateRedmineTargetUrl(parsed.url);
      const auth = buildRedmineAuthFromBody(parsed);
      const client = new RedmineClient(redmineUrl, auth);
      const authContext = await verifyManagerAccess(client);

      // Replace any previous session cookie cleanly
      const oldSession = getSessionFromCookie(req);
      if (oldSession) {
        sessionStore.delete(oldSession.id);
      }

      const session = sessionStore.create({
        redmineUrl,
        auth,
        companyName: parsed.companyName?.trim() || config.companyName,
        projectTitle: parsed.projectTitle?.trim() || config.projectTitle,
        authContext,
      });

      res.setHeader(
        'Set-Cookie',
        buildSessionCookie(req, session.id, Math.floor(sessionStore.ttlMs / 1000))
      );
      res.json({
        ok: true,
        session: serializeSessionSummary(session),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/logout', (req: Request, res: Response) => {
    const cookies = parseCookies(req.header('cookie'));
    sessionStore.delete(cookies[SESSION_COOKIE_NAME]);
    res.setHeader('Set-Cookie', buildClearSessionCookie(req));
    res.json({ ok: true });
  });

  // === Read-only Built-in Profiles & Templates (Authenticated) ===
  router.get('/profiles', async (req: Request, res: Response, next) => {
    try {
      await resolveAuthorizedContext(req);
      const profiles = await loadReportProfiles();
      res.json({ profiles });
    } catch (err) {
      next(err);
    }
  });

  router.get('/excel-templates', async (req: Request, res: Response, next) => {
    try {
      await resolveAuthorizedContext(req);
      const templates = await listExcelTemplates();
      res.json({ templates });
    } catch (err) {
      next(err);
    }
  });

  // === Metadata & Media ===
  router.get('/metadata', async (req: Request, res: Response, next) => {
    try {
      const ctx = await resolveAuthorizedContext(req);
      const client = new RedmineClient(ctx.redmineUrl, ctx.auth);
      const metadata = await client.getMetadata();
      const allowedIdSet = new Set(ctx.authContext.allowedProjectIds);

      const scopedProjects = ctx.authContext.isAdmin
        ? metadata.projects
        : metadata.projects.filter((p) => allowedIdSet.has(p.id));
      const scopedQueries = ctx.authContext.isAdmin
        ? metadata.queries
        : metadata.queries.filter((q) => q.project_id === null || allowedIdSet.has(q.project_id));

      res.json({
        ...metadata,
        projects: scopedProjects,
        queries: scopedQueries,
        authContext: {
          isAdmin: ctx.authContext.isAdmin,
          allowedRoleNames: ctx.authContext.allowedRoleNames,
          managerProjects: ctx.authContext.allowedProjects.map((p) => ({
            id: p.id,
            identifier: p.identifier,
            name: p.name,
          })),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/media/:attachmentId', async (req: Request, res: Response, next) => {
    try {
      const ctx = await resolveAuthorizedContext(req);
      const attachmentId = Number(req.params.attachmentId);
      if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
        res.status(400).json({ error: 'Invalid attachmentId' });
        return;
      }

      if (
        !ctx.authContext.isAdmin &&
        ctx.session &&
        !ctx.session.authorizedAttachmentIds.has(attachmentId)
      ) {
        throw new HttpError(403, '无权访问该附件图片：请先在已授权项目中加载对应记录。');
      }

      const variant = req.query.variant === 'thumb' ? 'thumb' : 'medium';
      const client = new RedmineClient(ctx.redmineUrl, ctx.auth);
      const mediaService = new MediaService(client, config.cacheDir);
      const result = await mediaService.getAttachmentVariant(attachmentId, variant);
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(result.buffer);
    } catch (err) {
      next(err);
    }
  });

  // === Preview ===
  router.post('/preview/issues', async (req: Request, res: Response, next) => {
    try {
      const ctx = await resolveAuthorizedContext(req);
      const filter = filterSchema.parse(req.body?.filter ?? {}) as ReportFilter;
      const rawPage = Number(req.body?.page ?? 1);
      const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
      const rawPageSize = req.body?.pageSize;
      const showAll = rawPageSize === 'all';
      const pageSize = showAll
        ? 0
        : Math.min(Math.max(Number.isInteger(Number(rawPageSize)) && Number(rawPageSize) > 0 ? Number(rawPageSize) : 50, 1), 200);

      const client = new RedmineClient(ctx.redmineUrl, ctx.auth);
      const fetchFilter: ReportFilter = showAll
        ? { ...filter, limit: undefined, offset: 0 }
        : { ...filter, limit: pageSize, offset: (page - 1) * pageSize };

      const [metadata, fetched] = await Promise.all([
        client.getMetadata(),
        fetchAuthorizedIssues(client, fetchFilter, ctx.authContext),
      ]);

      if (ctx.session) {
        for (const attId of collectIssueAttachmentIds(fetched.issues, metadata.customFields)) {
          ctx.session.authorizedAttachmentIds.add(attId);
        }
      }

      const previewRows = fetched.issues.map((issue) => {
        const cfMap: Record<string, string> = {};
        const cfDisplay: Array<{ id: number; name: string; value: string }> = [];
        const photoSlots: Array<{ key: string; name: string; count: number }> = [];

        for (const cf of issue.custom_fields ?? []) {
          const rawVal = Array.isArray(cf.value) ? cf.value.filter(Boolean) : [cf.value];
          const valStr = rawVal.map((v) => String(v ?? '').trim()).filter(Boolean).join(', ');
          const def = metadata.customFields.find((d) => d.id === cf.id);
          const isAtt = def ? def.field_format === 'attachment' : /picture|photo|image|附件|照片/i.test(cf.name);
          if (isAtt) {
            const count = rawVal.filter((v) => typeof v === 'string' && /^\d+$/.test(v.trim())).length;
            if (count > 0) {
              photoSlots.push({ key: `cf_${cf.id}`, name: def?.name || cf.name, count });
            }
          } else {
            cfMap[`cf_${cf.id}`] = valStr;
            if (valStr) {
              cfDisplay.push({ id: cf.id, name: def?.name || cf.name, value: valStr });
            }
          }
        }

        const otherAttImages = (issue.attachments ?? []).filter(
          (a) => a.content_type?.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(a.filename)
        ).length;
        if (otherAttImages > 0) {
          photoSlots.push({ key: '__attachments', name: 'Attachments', count: otherAttImages });
        }

        return {
          id: issue.id,
          project: issue.project?.name ?? '',
          tracker: issue.tracker?.name ?? '',
          status: issue.status?.name ?? '',
          priority: issue.priority?.name ?? '',
          subject: issue.subject,
          assignedTo: issue.assigned_to?.name ?? '',
          startDate: issue.start_date ?? '',
          dueDate: issue.due_date ?? '',
          customFields: cfMap,
          customFieldsDisplay: cfDisplay,
          photoSlots,
          totalPhotos: photoSlots.reduce((acc, s) => acc + s.count, 0),
        };
      });

      const totalPages = showAll || pageSize === 0 ? 1 : Math.max(1, Math.ceil(fetched.totalCount / pageSize));

      res.json({
        totalMatched: fetched.totalCount,
        previewCount: previewRows.length,
        page: showAll ? 1 : page,
        pageSize: showAll ? 'all' : pageSize,
        totalPages,
        issues: previewRows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/preview/html', async (req: Request, res: Response, next) => {
    try {
      const ctx = await resolveAuthorizedContext(req);
      const parsed = generateRequestSchema.parse(req.body);
      const rawPreviewLimit = req.body?.previewLimit;
      const showAll = rawPreviewLimit === 'all';
      const previewLimit = showAll
        ? Infinity
        : Math.max(1, Number.isInteger(Number(rawPreviewLimit)) && Number(rawPreviewLimit) > 0 ? Number(rawPreviewLimit) : 20);

      const filter: ReportFilter = {
        ...parsed.filter,
        limit: undefined,
        offset: 0,
      };
      const options: ReportOptions = {
        ...parsed.options,
        companyName: parsed.options.companyName || ctx.companyName || config.companyName,
        projectTitle: parsed.options.projectTitle || ctx.projectTitle || config.projectTitle,
        preparedBy: parsed.options.preparedBy || ctx.authContext.user.name || ctx.authContext.user.login,
      };

      const client = new RedmineClient(ctx.redmineUrl, ctx.auth);
      const mediaService = new MediaService(client, config.cacheDir);
      const [metadata, fetched] = await Promise.all([
        client.getMetadata(),
        fetchAuthorizedIssues(client, filter, ctx.authContext),
      ]);

      const allIssues = fetched.issues;
      if (ctx.session) {
        for (const attId of collectIssueAttachmentIds(allIssues, metadata.customFields)) {
          ctx.session.authorizedAttachmentIds.add(attId);
        }
      }

      const lazyMediaMap = mediaService.buildLazyIssuesMedia(allIssues, metadata.customFields, '/api/media', '');
      const fullDataset = buildReportDataset(allIssues, lazyMediaMap, metadata, options, ctx.redmineUrl);

      const shownCount = Number.isFinite(previewLimit) ? Math.min(allIssues.length, previewLimit) : allIssues.length;

      let slicedGroups = fullDataset.groups;
      if (shownCount < allIssues.length) {
        let remaining = shownCount;
        slicedGroups = [];
        for (const group of fullDataset.groups) {
          if (remaining <= 0) break;
          const take = group.items.slice(0, remaining);
          if (take.length > 0) {
            slicedGroups.push({
              ...group,
              items: take,
            });
            remaining -= take.length;
          }
        }
      }

      const needsJournals =
        options.includeJournals ||
        Boolean(options.templateLayout?.cardRows.some((r) => r.blocks.some((b) => b.kind === 'journals')));

      if (needsJournals && shownCount > 0) {
        const displayedIds = new Set(slicedGroups.flatMap((g) => g.items.map((item) => item.id)));
        const rawToEnrich = allIssues.filter((i) => displayedIds.has(i.id));
        const enriched = await client.enrichWithJournals(rawToEnrich, 4);
        const enrichedMap = new Map(
          enriched.map((raw) => [
            raw.id,
            normalizeIssue(raw, lazyMediaMap.get(raw.id), metadata, ctx.redmineUrl, fullDataset.mediaSlotDefs),
          ])
        );
        slicedGroups = slicedGroups.map((g) => ({
          ...g,
          items: g.items.map((item) => enrichedMap.get(item.id) ?? item),
        }));
      }

      const previewDataset: ReportDataset = {
        ...fullDataset,
        groups: slicedGroups,
      };

      const previewBanner =
        shownCount < allIssues.length
          ? `排版预览模式：封面与统计汇总已按全部 ${allIssues.length} 条筛选结果计算；下方明细卡片当前展示前 ${shownCount} 条以保障浏览速度（点击「生成并导出报告」将导出全部 ${allIssues.length} 条）。`
          : `排版预览模式：当前已加载全部 ${allIssues.length} 条记录（图片采用按实例隔离缓存）。`;

      const html = await renderReportHtml(previewDataset, undefined, undefined, { previewBanner });
      res.setHeader('X-Preview-Total', String(allIssues.length));
      res.setHeader('X-Preview-Shown', String(shownCount));
      res.type('text/html; charset=utf-8').send(html);
    } catch (err) {
      next(err);
    }
  });

  // === Report Generation ===
  router.post('/reports/generate', async (req: Request, res: Response, next) => {
    try {
      const ctx = await resolveAuthorizedContext(req);
      const parsed = generateRequestSchema.parse(req.body);

      if (
        !ctx.authContext.isAdmin &&
        parsed.filter.projectId &&
        !isProjectAllowed(parsed.filter.projectId, ctx.authContext)
      ) {
        throw new HttpError(403, '无权导出该项目：您仅可查看和导出担任 Manager 角色的项目。');
      }

      const jobId = crypto.randomUUID().slice(0, 12);
      const jobToken = crypto.randomBytes(24).toString('hex');
      const jobOutputDir = path.join(config.outputDir, `job-${jobId}`);
      await fs.mkdir(jobOutputDir, { recursive: true });

      const job: ReportJob = {
        id: jobId,
        ownerSessionId: ctx.session?.id ?? null,
        jobToken,
        status: 'running',
        createdAt: new Date().toISOString(),
        createdAtMs: Date.now(),
        outputDir: jobOutputDir,
        events: [],
        files: [],
        listeners: new Set(),
      };
      jobs.set(jobId, job);

      const emit = (ev: ProgressEvent) => {
        job.events.push(ev);
        for (const listener of job.listeners) {
          listener(ev);
        }
      };

      const options: ReportOptions = {
        ...parsed.options,
        companyName: parsed.options.companyName || ctx.companyName || config.companyName,
        projectTitle: parsed.options.projectTitle || ctx.projectTitle || config.projectTitle,
        preparedBy: parsed.options.preparedBy || ctx.authContext.user.name || ctx.authContext.user.login,
      };

      console.log(
        `[job ${jobId}] Started (formats=${options.formats.join(',')}, project=${parsed.filter.projectId || 'all'})`
      );
      let pendingDoneEvent: ProgressEvent | null = null;
      void runReportPipeline(
        {
          redmineUrl: ctx.redmineUrl,
          auth: ctx.auth,
          authContext: ctx.authContext,
          cacheDir: config.cacheDir,
          outputDir: jobOutputDir,
        },
        parsed.filter as ReportFilter,
        options,
        (ev) => {
          if (ev.stage === 'done') {
            pendingDoneEvent = ev;
            return;
          }
          emit(ev);
        }
      )
        .then((result) => {
          job.status = 'done';
          job.files = result.files;
          job.zipFile = result.zipFile;
          job.warnings = result.warnings ?? [];
          job.totalIssues = result.totalIssues;
          console.log(
            `[job ${jobId}] Done in ${Date.now() - job.createdAtMs}ms (issues=${result.totalIssues}, files=${result.files.length}, warnings=${job.warnings.length})`
          );
          emit(
            pendingDoneEvent ?? {
              stage: 'done',
              percent: 100,
              message: `报告生成完成！共 ${result.totalIssues} 条记录，输出 ${result.files.length} 个文件。`,
            }
          );
        })
        .catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          console.error(`[job ${jobId}] Failed after ${Date.now() - job.createdAtMs}ms:`, err);
          job.status = 'error';
          job.error = message;
          emit({ stage: 'error', percent: 100, message });
        });

      res.status(202).json({
        jobId,
        ...(ctx.isHeaderAuth ? { jobToken } : {}),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/reports/jobs/:jobId', (req: Request, res: Response, next) => {
    try {
      const job = jobs.get(String(req.params.jobId));
      if (!job) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }
      authorizeJobAccess(req, job);

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        id: job.id,
        status: job.status,
        createdAt: job.createdAt,
        totalIssues: job.totalIssues,
        error: job.error,
        warnings: job.warnings ?? [],
        files: job.files.map((f) => ({
          filename: f.filename,
          format: f.format,
          sizeBytes: f.sizeBytes,
          downloadUrl: `/api/reports/jobs/${job.id}/download/${encodeURIComponent(f.filename)}`,
        })),
        zipFile: job.zipFile
          ? {
              filename: job.zipFile.filename,
              format: job.zipFile.format,
              sizeBytes: job.zipFile.sizeBytes,
              downloadUrl: `/api/reports/jobs/${job.id}/download/${encodeURIComponent(job.zipFile.filename)}`,
            }
          : null,
        events: job.events,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/reports/jobs/:jobId/events', (req: Request, res: Response, next) => {
    try {
      const job = jobs.get(String(req.params.jobId));
      if (!job) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }
      authorizeJobAccess(req, job);

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      res.write(': connected\n\n');

      for (const ev of job.events) {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      }

      if (job.status !== 'running') {
        res.end();
        return;
      }

      let cleaned = false;
      const keepAliveTimer = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      }, 10_000);
      keepAliveTimer.unref?.();

      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(keepAliveTimer);
        job.listeners.delete(listener);
      };

      const listener = (ev: ProgressEvent) => {
        if (res.writableEnded) {
          cleanup();
          return;
        }
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
        if (ev.stage === 'done' || ev.stage === 'error') {
          cleanup();
          res.end();
        }
      };

      job.listeners.add(listener);
      req.on('close', cleanup);
      res.on('close', cleanup);
    } catch (err) {
      next(err);
    }
  });

  router.get('/reports/jobs/:jobId/download/:filename', (req: Request, res: Response, next) => {
    try {
      const job = jobs.get(String(req.params.jobId));
      if (!job) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }
      authorizeJobAccess(req, job);

      const safeName = path.basename(String(req.params.filename));
      const match =
        job.files.find((f) => f.filename === safeName) ||
        (job.zipFile?.filename === safeName ? job.zipFile : undefined);

      if (!match) {
        res.status(404).json({ error: 'File not found in job' });
        return;
      }
      res.download(match.filePath, match.filename);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
