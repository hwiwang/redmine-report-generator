import { FetchIssuesProgress, RedmineClient } from './client.js';
import {
  ManagerAuthContext,
  RedmineCustomFieldDef,
  RedmineIssue,
  RedmineProject,
  ReportFilter,
} from './types.js';

export class HttpError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export function parseAllowedManagerRoles(raw = process.env.ALLOWED_MANAGER_ROLES): string[] {
  const parsed = (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : ['Manager'];
}

export async function verifyManagerAccess(
  client: RedmineClient,
  allowedRoles = parseAllowedManagerRoles()
): Promise<ManagerAuthContext> {
  const [user, allProjects] = await Promise.all([
    client.getCurrentUserWithMemberships(),
    client.fetchAllProjects(),
  ]);

  const actualRoleSet = new Set<string>();
  for (const m of user.memberships ?? []) {
    for (const r of m.roles ?? []) {
      if (r.name?.trim()) {
        actualRoleSet.add(r.name.trim());
      }
    }
  }
  const actualRoleNames = Array.from(actualRoleSet);

  if (user.admin === true) {
    return {
      user,
      isAdmin: true,
      allowedRoleNames: allowedRoles,
      allowedProjectIds: allProjects.map((p) => p.id),
      allowedProjectIdentifiers: allProjects.map((p) => p.identifier).filter(Boolean),
      allowedProjects: allProjects,
      actualRoleNames,
    };
  }

  const allowedRoleSet = new Set(allowedRoles.map((r) => r.trim().toLowerCase()).filter(Boolean));
  const matchedProjectMap = new Map<number, string>();
  for (const m of user.memberships ?? []) {
    const hasManagerRole = (m.roles ?? []).some((r) =>
      allowedRoleSet.has((r.name || '').trim().toLowerCase())
    );
    if (hasManagerRole && m.project?.id) {
      matchedProjectMap.set(m.project.id, m.project.name || `Project #${m.project.id}`);
    }
  }

  const projectById = new Map<number, RedmineProject>();
  for (const p of allProjects) {
    projectById.set(p.id, p);
  }

  const allowedProjects: RedmineProject[] = [];
  for (const [projId, projName] of matchedProjectMap.entries()) {
    const full = projectById.get(projId);
    if (full) {
      allowedProjects.push(full);
    } else {
      allowedProjects.push({
        id: projId,
        identifier: String(projId),
        name: projName,
      });
    }
  }

  if (allowedProjects.length === 0) {
    throw new HttpError(
      403,
      `当前账号 "${user.login}" 在该 Redmine 站点不具备允许的角色权限（要求角色：${allowedRoles.join(', ')}；当前实际角色：${actualRoleNames.length ? actualRoleNames.join(', ') : '无'}），无法使用报表系统。`
    );
  }

  return {
    user,
    isAdmin: false,
    allowedRoleNames: allowedRoles,
    allowedProjectIds: allowedProjects.map((p) => p.id),
    allowedProjectIdentifiers: allowedProjects.map((p) => p.identifier).filter(Boolean),
    allowedProjects,
    actualRoleNames,
  };
}

/**
 * Trusted Redmine plugin user verification: relies on the calling user's own
 * Redmine API Key so Redmine enforces project/issue visibility natively while
 * role permission gating (:export_engineering_reports) is delegated to the
 * verified Redmine plugin.
 */
export async function verifyPluginUserAccess(client: RedmineClient): Promise<ManagerAuthContext> {
  const [user, allProjects] = await Promise.all([
    client.getCurrentUserWithMemberships(),
    client.fetchAllProjects(),
  ]);

  const actualRoleSet = new Set<string>();
  for (const m of user.memberships ?? []) {
    for (const r of m.roles ?? []) {
      if (r.name?.trim()) {
        actualRoleSet.add(r.name.trim());
      }
    }
  }

  return {
    user,
    isAdmin: user.admin === true,
    allowedRoleNames: ['RedminePluginPermission'],
    allowedProjectIds: allProjects.map((p) => p.id),
    allowedProjectIdentifiers: allProjects.map((p) => p.identifier).filter(Boolean),
    allowedProjects: allProjects,
    actualRoleNames: Array.from(actualRoleSet),
  };
}

export function isProjectAllowed(projectRef: string, authContext: ManagerAuthContext): boolean {
  if (authContext.isAdmin) return true;
  const trimmed = projectRef.trim();
  if (!trimmed) return false;
  const num = Number(trimmed);
  if (Number.isInteger(num) && authContext.allowedProjectIds.includes(num)) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  return authContext.allowedProjects.some(
    (p) =>
      p.identifier?.toLowerCase() === lower ||
      String(p.id) === trimmed
  );
}

export async function fetchAuthorizedIssues(
  client: RedmineClient,
  filter: ReportFilter,
  authContext: ManagerAuthContext,
  onProgress?: (progress: FetchIssuesProgress) => void
): Promise<{ issues: RedmineIssue[]; totalCount: number }> {
  if (authContext.isAdmin) {
    return client.fetchIssues(filter, onProgress);
  }

  const allowedIdSet = new Set(authContext.allowedProjectIds);

  // Case A: Explicit project filter
  if (filter.projectId && filter.projectId.trim() !== '') {
    if (!isProjectAllowed(filter.projectId, authContext)) {
      throw new HttpError(403, '无权访问该项目：您仅可查看和导出担任 Manager 角色的项目。');
    }
    const fetched = await client.fetchIssues(filter, onProgress);
    const filtered = fetched.issues.filter((issue) => allowedIdSet.has(issue.project.id));
    return {
      issues: filtered,
      totalCount: filtered.length === fetched.issues.length ? fetched.totalCount : filtered.length,
    };
  }

  // Case B: Explicit issue IDs without project filter
  if (filter.issueIds && filter.issueIds.length > 0) {
    const fetched = await client.fetchIssues(filter, onProgress);
    const authorized = fetched.issues.filter((issue) => allowedIdSet.has(issue.project.id));
    if (fetched.issues.length > 0 && authorized.length === 0) {
      throw new HttpError(403, '所选问题编号不属于您拥有 Manager 权限的项目，无权访问。');
    }
    return {
      issues: authorized,
      totalCount: authorized.length,
    };
  }

  // Case C: All authorized projects
  if (authContext.allowedProjects.length === 1) {
    const onlyProj = authContext.allowedProjects[0];
    const scopedFilter: ReportFilter = {
      ...filter,
      projectId: onlyProj.identifier || String(onlyProj.id),
    };
    return client.fetchIssues(scopedFilter, onProgress);
  }

  const deduped = new Map<number, RedmineIssue>();
  const projects = authContext.allowedProjects;
  let nextIdx = 0;
  let completedProjects = 0;
  const concurrency = Math.min(4, projects.length);

  const worker = async () => {
    while (nextIdx < projects.length) {
      const idx = nextIdx++;
      const proj = projects[idx];
      const projRef = proj.identifier || String(proj.id);
      const res = await client.fetchIssues({
        ...filter,
        projectId: projRef,
        limit: undefined,
        offset: 0,
      });
      for (const issue of res.issues) {
        if (allowedIdSet.has(issue.project.id) && !deduped.has(issue.id)) {
          deduped.set(issue.id, issue);
        }
      }
      completedProjects++;
      onProgress?.({
        fetched: deduped.size,
        total: Math.max(deduped.size, completedProjects),
      });
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const merged = Array.from(deduped.values()).sort((a, b) => {
    const tDiff = String(b.updated_on || '').localeCompare(String(a.updated_on || ''));
    if (tDiff !== 0) return tDiff;
    return b.id - a.id;
  });

  const totalCount = merged.length;
  const offset = filter.offset && filter.offset > 0 ? filter.offset : 0;
  const sliced =
    filter.limit && filter.limit > 0
      ? merged.slice(offset, offset + filter.limit)
      : offset > 0
        ? merged.slice(offset)
        : merged;

  onProgress?.({ fetched: sliced.length, total: totalCount });
  return { issues: sliced, totalCount };
}

export function collectIssueAttachmentIds(
  issues: RedmineIssue[],
  customFieldDefs: RedmineCustomFieldDef[]
): number[] {
  const attFieldIds = new Set(
    customFieldDefs.filter((d) => d.field_format === 'attachment').map((d) => d.id)
  );
  const ids = new Set<number>();

  for (const issue of issues) {
    for (const att of issue.attachments ?? []) {
      if (Number.isInteger(att.id) && att.id > 0) {
        ids.add(att.id);
      }
    }
    for (const cf of issue.custom_fields ?? []) {
      const def = customFieldDefs.find((d) => d.id === cf.id);
      const isAtt = def ? attFieldIds.has(cf.id) : /picture|photo|image|附件|照片/i.test(cf.name);
      if (!isAtt) continue;
      const values = Array.isArray(cf.value) ? cf.value : [cf.value];
      for (const v of values) {
        const s = typeof v === 'string' ? v.trim() : String(v ?? '').trim();
        if (/^\d+$/.test(s)) {
          const num = Number(s);
          if (num > 0) ids.add(num);
        }
      }
    }
  }

  return Array.from(ids);
}
