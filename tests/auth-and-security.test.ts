import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { assertSafeResolvedHost, safeEqualString, validateRedmineTargetUrl } from '../src/config/security.js';
import { RedmineClient } from '../src/redmine/client.js';
import { createApp } from '../src/server/index.js';
import { SessionStore } from '../src/server/session.js';

interface MockUserRecord {
  id: number;
  login: string;
  name: string;
  admin: boolean;
  password?: string;
  apiKey?: string;
  memberships: Array<{
    id: number;
    project: { id: number; name: string };
    roles: Array<{ id: number; name: string }>;
  }>;
}

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

describe('Dual Auth, Cross-Site Manager RBAC, SSRF Guard, Session Isolation & PWA', () => {
  let mockRedmineServer: http.Server;
  let mockRedmineUrl = '';
  let appServer: http.Server;
  let appBaseUrl = '';

  const seenHeaders: Array<{ path: string; auth?: string; key?: string }> = [];

  const mockProjects = [
    {
      id: 1,
      identifier: 'proj-alpha',
      name: 'Alpha Plant',
      trackers: [{ id: 4, name: 'Punch' }],
      issue_custom_fields: [{ id: 6, name: 'Unit' }],
    },
    {
      id: 2,
      identifier: 'proj-beta',
      name: 'Beta Plant',
      trackers: [{ id: 4, name: 'Punch' }],
      issue_custom_fields: [{ id: 6, name: 'Unit' }],
    },
  ];

  const mockUsers: MockUserRecord[] = [
    {
      id: 101,
      login: 'mgr_alpha_basic',
      name: 'Alpha Manager',
      admin: false,
      password: 'secret-pass',
      memberships: [
        // Site A style: Manager role id = 3 on Project 1, Reporter role id = 5 on Project 2
        { id: 1, project: { id: 1, name: 'Alpha Plant' }, roles: [{ id: 3, name: 'Manager' }] },
        { id: 2, project: { id: 2, name: 'Beta Plant' }, roles: [{ id: 5, name: 'Reporter' }] },
      ],
    },
    {
      id: 102,
      login: 'mgr_site_b_key',
      name: 'Site B Manager',
      admin: false,
      apiKey: 'site-b-manager-key',
      memberships: [
        // Different site role ID: Manager is role id = 9 instead of 3!
        { id: 3, project: { id: 2, name: 'Beta Plant' }, roles: [{ id: 9, name: 'Manager' }] },
      ],
    },
    {
      id: 103,
      login: 'reporter_only',
      name: 'Plain Reporter',
      admin: false,
      password: 'reporter-pass',
      memberships: [
        { id: 4, project: { id: 1, name: 'Alpha Plant' }, roles: [{ id: 5, name: 'Reporter' }] },
        { id: 5, project: { id: 2, name: 'Beta Plant' }, roles: [{ id: 6, name: 'Contractor' }] },
      ],
    },
    {
      id: 104,
      login: 'sys_admin',
      name: 'System Admin',
      admin: true,
      apiKey: 'admin-key',
      memberships: [],
    },
  ];

  const mockIssues = [
    {
      id: 101,
      project: { id: 1, name: 'Alpha Plant' },
      tracker: { id: 4, name: 'Punch' },
      status: { id: 1, name: 'Open', is_closed: false },
      priority: { id: 2, name: 'A' },
      author: { id: 101, name: 'Alpha Manager' },
      assigned_to: { id: 101, name: 'Alpha Manager' },
      subject: 'Alpha Issue #101',
      description: 'Desc 101',
      start_date: '2026-12-01',
      due_date: '2026-12-15',
      created_on: '2026-12-01T08:00:00Z',
      updated_on: '2026-12-02T08:00:00Z',
      custom_fields: [{ id: 6, name: 'Unit', value: 'U-100' }],
      attachments: [
        {
          id: 5001,
          filename: 'alpha.png',
          filesize: PNG_1X1.length,
          content_type: 'image/png',
          content_url: '',
        },
      ],
    },
    {
      id: 201,
      project: { id: 2, name: 'Beta Plant' },
      tracker: { id: 4, name: 'Punch' },
      status: { id: 1, name: 'Open', is_closed: false },
      priority: { id: 2, name: 'B' },
      author: { id: 102, name: 'Site B Manager' },
      assigned_to: { id: 102, name: 'Site B Manager' },
      subject: 'Beta Secret Issue #201',
      description: 'Desc 201',
      start_date: '2026-12-01',
      due_date: '2026-12-20',
      created_on: '2026-12-01T09:00:00Z',
      updated_on: '2026-12-03T09:00:00Z',
      custom_fields: [{ id: 6, name: 'Unit', value: 'U-200' }],
      attachments: [
        {
          id: 6001,
          filename: 'beta.png',
          filesize: PNG_1X1.length,
          content_type: 'image/png',
          content_url: '',
        },
      ],
    },
  ];

  function authenticateMockReq(req: http.IncomingMessage): MockUserRecord | null {
    const apiKey = req.headers['x-redmine-api-key'];
    if (typeof apiKey === 'string' && apiKey) {
      return mockUsers.find((u) => u.apiKey === apiKey) ?? null;
    }
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Basic ')) {
      const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
      const sep = decoded.indexOf(':');
      if (sep > 0) {
        const login = decoded.slice(0, sep);
        const pass = decoded.slice(sep + 1);
        return mockUsers.find((u) => u.login === login && u.password === pass) ?? null;
      }
    }
    return null;
  }

  beforeAll(async () => {
    mockRedmineServer = http.createServer((req, res) => {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      seenHeaders.push({
        path: urlObj.pathname,
        auth: typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
        key: typeof req.headers['x-redmine-api-key'] === 'string' ? req.headers['x-redmine-api-key'] : undefined,
      });

      const user = authenticateMockReq(req);
      if (!user) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ errors: ['Invalid credentials'] }));
        return;
      }

      if (urlObj.pathname === '/users/current.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            user: {
              id: user.id,
              login: user.login,
              name: user.name,
              admin: user.admin,
              memberships: user.memberships,
            },
          })
        );
        return;
      }

      if (urlObj.pathname === '/projects.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ projects: mockProjects, total_count: mockProjects.length, offset: 0, limit: 100 }));
        return;
      }

      if (urlObj.pathname === '/trackers.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ trackers: [{ id: 4, name: 'Punch' }] }));
        return;
      }

      if (urlObj.pathname === '/issue_statuses.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ issue_statuses: [{ id: 1, name: 'Open', is_closed: false }] }));
        return;
      }

      if (urlObj.pathname === '/enumerations/issue_priorities.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ issue_priorities: [{ id: 2, name: 'A' }] }));
        return;
      }

      if (urlObj.pathname === '/queries.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            queries: [
              { id: 11, name: 'Alpha Open', is_public: true, project_id: 1 },
              { id: 22, name: 'Beta Open', is_public: true, project_id: 2 },
            ],
          })
        );
        return;
      }

      if (urlObj.pathname === '/custom_fields.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ custom_fields: [{ id: 6, name: 'Unit', field_format: 'string' }] }));
        return;
      }

      const projMatch = /^\/projects\/([^/]+)\/issues\.json$/.exec(urlObj.pathname);
      if (projMatch || urlObj.pathname === '/issues.json') {
        let issues = [...mockIssues];
        if (projMatch) {
          const slug = decodeURIComponent(projMatch[1]);
          const proj = mockProjects.find((p) => p.identifier === slug || String(p.id) === slug);
          issues = proj ? issues.filter((i) => i.project.id === proj.id) : [];
        }
        const issueIdParam = urlObj.searchParams.get('issue_id');
        if (issueIdParam) {
          const wanted = new Set(issueIdParam.split(',').map(Number));
          issues = issues.filter((i) => wanted.has(i.id));
        }
        const hydrated = issues.map((i) => ({
          ...i,
          attachments: i.attachments.map((a) => ({
            ...a,
            content_url: `${mockRedmineUrl}/attachments/download/${a.id}/${a.filename}`,
          })),
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ issues: hydrated, total_count: hydrated.length, offset: 0, limit: 100 }));
        return;
      }

      const attMetaMatch = /^\/attachments\/(\d+)\.json$/.exec(urlObj.pathname);
      if (attMetaMatch) {
        const attId = Number(attMetaMatch[1]);
        const found = mockIssues.flatMap((i) => i.attachments).find((a) => a.id === attId);
        if (!found) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            attachment: {
              ...found,
              content_url: `${mockRedmineUrl}/attachments/download/${found.id}/${found.filename}`,
            },
          })
        );
        return;
      }

      if (urlObj.pathname.startsWith('/attachments/download/')) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(PNG_1X1);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    });

    await new Promise<void>((resolve) => {
      mockRedmineServer.listen(0, '127.0.0.1', () => resolve());
    });
    const rAddr = mockRedmineServer.address() as AddressInfo;
    mockRedmineUrl = `http://127.0.0.1:${rAddr.port}`;

    const app = createApp();
    appServer = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => appServer.once('listening', () => resolve()));
    const aAddr = appServer.address() as AddressInfo;
    appBaseUrl = `http://127.0.0.1:${aAddr.port}`;
  });

  afterEach(() => {
    delete process.env.ALLOWED_REDMINE_HOSTS;
    delete process.env.BLOCK_PRIVATE_NETWORKS;
    delete process.env.ALLOWED_MANAGER_ROLES;
  });

  afterAll(async () => {
    await Promise.all([
      new Promise<void>((resolve) => appServer.close(() => resolve())),
      new Promise<void>((resolve) => mockRedmineServer.close(() => resolve())),
    ]);
  });

  it('sends Basic Auth header for username/password and X-Redmine-API-Key for apiKey in JSON and downloadBinary', async () => {
    seenHeaders.length = 0;
    const basicClient = new RedmineClient(mockRedmineUrl, {
      type: 'basic',
      username: 'mgr_alpha_basic',
      password: 'secret-pass',
    });
    await basicClient.getCurrentUserWithMemberships();
    const binBasic = await basicClient.downloadBinary(`${mockRedmineUrl}/attachments/download/5001/alpha.png`);
    expect(binBasic.equals(PNG_1X1)).toBe(true);

    const expectedBasic = `Basic ${Buffer.from('mgr_alpha_basic:secret-pass').toString('base64')}`;
    expect(seenHeaders[0].auth).toBe(expectedBasic);
    expect(seenHeaders[0].key).toBeUndefined();
    expect(seenHeaders[1].auth).toBe(expectedBasic);

    seenHeaders.length = 0;
    const keyClient = new RedmineClient(mockRedmineUrl, { type: 'apiKey', apiKey: 'site-b-manager-key' });
    await keyClient.getCurrentUserWithMemberships();
    expect(seenHeaders[0].key).toBe('site-b-manager-key');
    expect(seenHeaders[0].auth).toBeUndefined();
  });

  it('enforces ALLOWED_REDMINE_HOSTS and BLOCK_PRIVATE_NETWORKS against SSRF', () => {
    expect(
      validateRedmineTargetUrl('https://redmine.example.com/sub/', {
        ALLOWED_REDMINE_HOSTS: 'redmine.example.com,*.corp.example.com',
        BLOCK_PRIVATE_NETWORKS: 'true',
      })
    ).toBe('https://redmine.example.com/sub');

    expect(
      validateRedmineTargetUrl('https://sub.corp.example.com/project', {
        ALLOWED_REDMINE_HOSTS: 'redmine.example.com,*.corp.example.com',
        BLOCK_PRIVATE_NETWORKS: 'true',
      })
    ).toBe('https://sub.corp.example.com/project');

    expect(() =>
      validateRedmineTargetUrl('https://evil.example.org', {
        ALLOWED_REDMINE_HOSTS: 'redmine.example.com',
      })
    ).toThrow(/ALLOWED_REDMINE_HOSTS/);

    expect(() =>
      validateRedmineTargetUrl('http://169.254.169.254/latest/meta-data/', {
        BLOCK_PRIVATE_NETWORKS: 'true',
      })
    ).toThrow(/内网或本机地址/);

    expect(() =>
      validateRedmineTargetUrl('http://127.0.0.1:3000', {
        BLOCK_PRIVATE_NETWORKS: 'true',
      })
    ).toThrow(/内网或本机地址/);

    // Explicit allowlist overrides private network block for approved internal Redmine
    expect(
      validateRedmineTargetUrl('http://127.0.0.1:3000', {
        ALLOWED_REDMINE_HOSTS: '127.0.0.1:3000',
        BLOCK_PRIVATE_NETWORKS: 'true',
      })
    ).toBe('http://127.0.0.1:3000');
  });

  it('blocks unauthenticated API calls with 401 and serves PWA assets publicly', async () => {
    const protectedEndpoints = [
      { method: 'GET', path: '/api/metadata' },
      { method: 'GET', path: '/api/profiles' },
      { method: 'GET', path: '/api/excel-templates' },
      { method: 'GET', path: '/api/media/5001' },
      { method: 'POST', path: '/api/preview/issues', body: { filter: {} } },
    ];

    for (const ep of protectedEndpoints) {
      const res = await fetch(`${appBaseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      expect(res.status).toBe(401);
    }

    const statusRes = await fetch(`${appBaseUrl}/api/auth/status`).then((r) => r.json());
    expect(statusRes).toEqual({ authenticated: false });

    const manifestRes = await fetch(`${appBaseUrl}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    const swRes = await fetch(`${appBaseUrl}/sw.js`);
    expect(swRes.status).toBe(200);
    const icon192 = await fetch(`${appBaseUrl}/icons/icon-192.png`);
    expect(icon192.status).toBe(200);
    expect(icon192.headers.get('content-type')).toContain('image/png');
  });

  it('rejects non-Manager accounts (403) and enforces per-project RBAC across sites with different role IDs', async () => {
    // 1. Reporter-only account cannot log in
    const repLogin = await fetch(`${appBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: mockRedmineUrl,
        authType: 'basic',
        username: 'reporter_only',
        password: 'reporter-pass',
      }),
    });
    expect(repLogin.status).toBe(403);

    // 2. Site A Manager (role id=3 on proj-alpha, Reporter on proj-beta) logs in via Basic Auth
    const loginResA = await fetch(`${appBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: mockRedmineUrl,
        authType: 'basic',
        username: 'mgr_alpha_basic',
        password: 'secret-pass',
      }),
    });
    expect(loginResA.status).toBe(200);
    const cookieA = (loginResA.headers.get('set-cookie') || '').split(';')[0];
    expect(cookieA).toContain('rrs_session=');
    expect(loginResA.headers.get('set-cookie')).toContain('HttpOnly');

    // Metadata only returns Alpha Plant (proj-alpha) and its queries
    const metaA = await fetch(`${appBaseUrl}/api/metadata`, {
      headers: { Cookie: cookieA },
    }).then((r) => r.json());
    expect(metaA.projects.map((p: { identifier: string }) => p.identifier)).toEqual(['proj-alpha']);
    expect(metaA.queries.map((q: { id: number }) => q.id)).toEqual([11]);

    // Attempting to query proj-beta -> 403
    const betaPreview = await fetch(`${appBaseUrl}/api/preview/issues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ filter: { projectId: 'proj-beta' } }),
    });
    expect(betaPreview.status).toBe(403);

    // Attempting to query issue #201 (belongs to Beta Plant) by ID -> 403
    const betaIssuePreview = await fetch(`${appBaseUrl}/api/preview/issues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ filter: { issueIds: [201] } }),
    });
    expect(betaIssuePreview.status).toBe(403);

    // Querying authorized proj-alpha -> 200 and authorizes attachment 5001 (not 6001)
    const alphaPreview = await fetch(`${appBaseUrl}/api/preview/issues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ filter: {} }),
    });
    expect(alphaPreview.status).toBe(200);
    const alphaData = await alphaPreview.json();
    expect(alphaData.issues.map((i: { id: number }) => i.id)).toEqual([101]);

    const attAllowed = await fetch(`${appBaseUrl}/api/media/5001`, { headers: { Cookie: cookieA } });
    expect(attAllowed.status).toBe(200);
    expect(attAllowed.headers.get('cache-control')).toContain('max-age=3600');
    const attStaleInst = await fetch(`${appBaseUrl}/api/media/5001?variant=medium&inst=stale-other-site`, {
      headers: { Cookie: cookieA },
    });
    expect(attStaleInst.status).toBe(409);
    expect(attStaleInst.headers.get('cache-control')).toContain('no-store');
    const htmlPreviewA = await fetch(`${appBaseUrl}/api/preview/html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        filter: {},
        options: {
          titleZh: 'Alpha Preview',
          titleEn: 'Alpha Preview',
          groupBy: 'none',
          splitByGroup: false,
          includeJournals: false,
          formats: ['pdf'],
        },
      }),
    });
    expect(htmlPreviewA.status).toBe(200);
    const htmlPreviewBody = await htmlPreviewA.text();
    expect(htmlPreviewBody).toMatch(
      /\/api\/media\/5001\?variant(?:=|&#x3D;)medium(?:&|&amp;)inst(?:=|&#x3D;)[a-f0-9]{12}/
    );
    const attForbidden = await fetch(`${appBaseUrl}/api/media/6001`, { headers: { Cookie: cookieA } });
    expect(attForbidden.status).toBe(403);

    // 3. Site B Manager (role id=9 named 'Manager' on proj-beta) logs in via API Key
    const loginResB = await fetch(`${appBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: mockRedmineUrl,
        authType: 'apiKey',
        apiKey: 'site-b-manager-key',
      }),
    });
    expect(loginResB.status).toBe(200);
    const cookieB = (loginResB.headers.get('set-cookie') || '').split(';')[0];

    // 4. Cross-session report job isolation
    const genResA = await fetch(`${appBaseUrl}/api/reports/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        filter: { projectId: 'proj-alpha' },
        options: {
          titleZh: 'Alpha Report',
          titleEn: 'Alpha Report',
          groupBy: 'none',
          splitByGroup: false,
          includeJournals: false,
          formats: ['xlsx'],
          columns: [{ key: 'id', labelZh: 'ID', labelEn: 'ID' }],
        },
      }),
    });
    expect(genResA.status).toBe(202);
    const { jobId } = await genResA.json();

    // Session B cannot read Session A's job -> 403
    const hijackJobRes = await fetch(`${appBaseUrl}/api/reports/jobs/${jobId}`, {
      headers: { Cookie: cookieB },
    });
    expect(hijackJobRes.status).toBe(403);

    // Session A can read its own SSE stream (with anti-buffering headers) and completed job payload
    const sseRes = await fetch(`${appBaseUrl}/api/reports/jobs/${jobId}/events`, {
      headers: { Cookie: cookieA },
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    expect(sseRes.headers.get('x-accel-buffering')).toBe('no');
    expect(sseRes.headers.get('cache-control')).toContain('no-cache');
    const sseBody = await sseRes.text();
    expect(sseBody).toContain('XLSX');
    expect(sseBody).toContain('"stage":"done"');

    const ownJobRes = await fetch(`${appBaseUrl}/api/reports/jobs/${jobId}`, {
      headers: { Cookie: cookieA },
    });
    expect(ownJobRes.status).toBe(200);
    expect(ownJobRes.headers.get('cache-control')).toContain('no-store');
    const ownJobData = await ownJobRes.json();
    expect(ownJobData.status).toBe('done');
    expect(ownJobData.files.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(ownJobData.warnings)).toBe(true);
    expect(ownJobData.warnings.length).toBe(0);

    // Built SPA entry & PWA service worker carry no-cache headers; hashed Vite bundles carry immutable cache headers
    const indexRes = await fetch(`${appBaseUrl}/`);
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get('cache-control')).toContain('no-cache');
    const indexHtml = await indexRes.text();
    const assetMatch = indexHtml.match(/\/assets\/[^"']+\.(?:js|css)/);
    expect(assetMatch).toBeTruthy();
    const assetRes = await fetch(`${appBaseUrl}${assetMatch![0]}`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toContain('immutable');
    const swRes = await fetch(`${appBaseUrl}/sw.js`);
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get('cache-control')).toContain('no-cache');

    // 5. System admin gets all projects without explicit memberships
    const loginAdmin = await fetch(`${appBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: mockRedmineUrl,
        authType: 'apiKey',
        apiKey: 'admin-key',
      }),
    });
    expect(loginAdmin.status).toBe(200);
    const cookieAdmin = (loginAdmin.headers.get('set-cookie') || '').split(';')[0];
    const metaAdmin = await fetch(`${appBaseUrl}/api/metadata`, {
      headers: { Cookie: cookieAdmin },
    }).then((r) => r.json());
    expect(metaAdmin.authContext.isAdmin).toBe(true);
    expect(metaAdmin.projects.length).toBe(2);

    // Missing attachment returns a placeholder image with Cache-Control: no-store (never cached 1h)
    const missingAttRes = await fetch(`${appBaseUrl}/api/media/999999?variant=medium`, {
      headers: { Cookie: cookieAdmin },
    });
    expect(missingAttRes.status).toBe(200);
    expect(missingAttRes.headers.get('content-type')).toContain('image/jpeg');
    expect(missingAttRes.headers.get('cache-control')).toContain('no-store');

    // 6. Logout destroys session
    const logoutRes = await fetch(`${appBaseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookieA },
    });
    expect(logoutRes.status).toBe(200);
    const afterLogoutMeta = await fetch(`${appBaseUrl}/api/metadata`, {
      headers: { Cookie: cookieA },
    });
    expect(afterLogoutMeta.status).toBe(401);
  }, 20_000);

  it('defends against DNS rebinding SSRF, enforces security headers, header-auth toggle, auth rate limit, and session cap', async () => {
    // 1. DNS Rebinding guard (assertSafeResolvedHost)
    const blockEnv = { BLOCK_PRIVATE_NETWORKS: 'true', ALLOWED_REDMINE_HOSTS: '*' };
    await expect(
      assertSafeResolvedHost('https://rebind-test.invalid', blockEnv, async () => [
        { address: ['127', '0', '0', '1'].join('.'), family: 4 },
      ])
    ).rejects.toThrow(/内网或本机地址/);

    await expect(
      assertSafeResolvedHost('https://metadata-test.invalid', blockEnv, async () => [
        { address: ['169', '254', '169', '254'].join('.'), family: 4 },
      ])
    ).rejects.toThrow(/内网或本机地址/);

    await expect(
      assertSafeResolvedHost('https://public-test.invalid', blockEnv, async () => [
        { address: ['93', '184', '216', '34'].join('.'), family: 4 },
      ])
    ).resolves.toBe('https://public-test.invalid');

    // Explicit allowlist bypasses private DNS check
    await expect(
      assertSafeResolvedHost(
        'https://internal-redmine.corp',
        { BLOCK_PRIVATE_NETWORKS: 'true', ALLOWED_REDMINE_HOSTS: 'internal-redmine.corp' },
        async () => [{ address: ['10', '0', '0', '5'].join('.'), family: 4 }]
      )
    ).resolves.toBe('https://internal-redmine.corp');

    // 2. Security headers & minimized /api/health + authenticated /api/system/stats
    const healthRes = await fetch(`${appBaseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-powered-by')).toBeNull();
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(healthRes.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(healthRes.headers.get('permissions-policy')).toContain('camera=()');
    expect(await healthRes.json()).toEqual({ status: 'ok' });

    const unauthStats = await fetch(`${appBaseUrl}/api/system/stats`);
    expect(unauthStats.status).toBe(401);

    // 3. ALLOW_HEADER_AUTH=false and PLUGIN_SHARED_SECRET enforcement
    const origAllowHeader = process.env.ALLOW_HEADER_AUTH;
    const origPluginSecret = process.env.PLUGIN_SHARED_SECRET;
    try {
      process.env.ALLOW_HEADER_AUTH = 'false';
      const blockedHeaderRes = await fetch(`${appBaseUrl}/api/metadata`, {
        headers: {
          'X-Redmine-URL': mockRedmineUrl,
          'X-Redmine-API-Key': 'admin-key',
        },
      });
      expect(blockedHeaderRes.status).toBe(403);

      process.env.ALLOW_HEADER_AUTH = 'true';
      process.env.PLUGIN_SHARED_SECRET = 'top-secret-plugin-token';
      const wrongSecretRes = await fetch(`${appBaseUrl}/api/metadata`, {
        headers: {
          'X-Redmine-URL': mockRedmineUrl,
          'X-Redmine-API-Key': 'admin-key',
          'X-Plugin-Secret': 'wrong-token',
        },
      });
      expect(wrongSecretRes.status).toBe(403);

      const validSecretRes = await fetch(`${appBaseUrl}/api/system/stats`, {
        headers: {
          'X-Redmine-URL': mockRedmineUrl,
          'X-Redmine-API-Key': 'admin-key',
          'X-Plugin-Secret': 'top-secret-plugin-token',
        },
      });
      expect(validSecretRes.status).toBe(200);
      const statsBody = await validSecretRes.json();
      expect(statsBody.jobs).toBeDefined();
      expect(statsBody.pdfBrowser).toBeDefined();
    } finally {
      if (origAllowHeader === undefined) delete process.env.ALLOW_HEADER_AUTH;
      else process.env.ALLOW_HEADER_AUTH = origAllowHeader;
      if (origPluginSecret === undefined) delete process.env.PLUGIN_SHARED_SECRET;
      else process.env.PLUGIN_SHARED_SECRET = origPluginSecret;
    }

    // 4. Auth endpoint sliding-window rate limit (429 + Retry-After)
    const origRateMax = process.env.AUTH_RATE_LIMIT_MAX;
    const rateApp = createApp();
    const rateServer = rateApp.listen(0, ['127', '0', '0', '1'].join('.'));
    await new Promise<void>((resolve) => rateServer.once('listening', () => resolve()));
    const ratePort = (rateServer.address() as AddressInfo).port;
    const rateBaseUrl = `http://${['127', '0', '0', '1'].join('.')}:${ratePort}`;
    try {
      process.env.AUTH_RATE_LIMIT_MAX = '2';
      const payload = JSON.stringify({
        url: mockRedmineUrl,
        authType: 'apiKey',
        apiKey: 'admin-key',
      });
      const r1 = await fetch(`${rateBaseUrl}/api/auth/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      const r2 = await fetch(`${rateBaseUrl}/api/auth/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      const r3 = await fetch(`${rateBaseUrl}/api/auth/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(429);
      expect(Number(r3.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    } finally {
      if (origRateMax === undefined) delete process.env.AUTH_RATE_LIMIT_MAX;
      else process.env.AUTH_RATE_LIMIT_MAX = origRateMax;
      await new Promise<void>((resolve) => rateServer.close(() => resolve()));
    }

    // 5. Cross-origin redirect strips auth headers & blocks redirect to private network when enabled
    let targetSeenAuth: string | undefined;
    let targetSeenApiKey: string | undefined;
    const loopback = ['127', '0', '0', '1'].join('.');
    const targetSrv = http.createServer((req, res) => {
      targetSeenAuth = req.headers.authorization;
      targetSeenApiKey = req.headers['x-redmine-api-key'] as string | undefined;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(PNG_1X1);
    });
    await new Promise<void>((resolve) => targetSrv.listen(0, loopback, () => resolve()));
    const targetPort = (targetSrv.address() as AddressInfo).port;
    const targetUrl = `http://${loopback}:${targetPort}/file.png`;

    const redirectSrv = http.createServer((_req, res) => {
      res.writeHead(302, { Location: targetUrl });
      res.end();
    });
    await new Promise<void>((resolve) => redirectSrv.listen(0, loopback, () => resolve()));
    const redirectPort = (redirectSrv.address() as AddressInfo).port;
    const redirectBaseUrl = `http://${loopback}:${redirectPort}`;

    try {
      const client = new RedmineClient(redirectBaseUrl, { type: 'apiKey', apiKey: 'secret-key-xyz' }, { maxRetries: 0 });
      const downloaded = await client.downloadBinary('/attachments/download/1/file.png');
      expect(downloaded.length).toBe(PNG_1X1.length);
      expect(targetSeenAuth).toBeUndefined();
      expect(targetSeenApiKey).toBeUndefined();

      // With BLOCK_PRIVATE_NETWORKS=true, redirecting to loopback must be blocked with 403
      const origBlock = process.env.BLOCK_PRIVATE_NETWORKS;
      try {
        process.env.BLOCK_PRIVATE_NETWORKS = 'true';
        await expect(client.downloadBinary('/attachments/download/1/file.png')).rejects.toThrow(/内网或本机地址/);
      } finally {
        if (origBlock === undefined) delete process.env.BLOCK_PRIVATE_NETWORKS;
        else process.env.BLOCK_PRIVATE_NETWORKS = origBlock;
      }
    } finally {
      await new Promise<void>((resolve) => targetSrv.close(() => resolve()));
      await new Promise<void>((resolve) => redirectSrv.close(() => resolve()));
    }

    // 6. SessionStore maxSessions eviction & safeEqualString
    expect(safeEqualString('abc123', 'abc123')).toBe(true);
    expect(safeEqualString('abc123', 'abc124')).toBe(false);
    expect(safeEqualString('short', 'much-longer')).toBe(false);

    const store = new SessionStore(60_000, 2);
    const dummyAuthCtx = {
      user: { id: 1, login: 'u', admin: true },
      isAdmin: true,
      allowedRoleNames: ['Manager'],
      allowedProjectIds: [],
      allowedProjectIdentifiers: [],
      allowedProjects: [],
      actualRoleNames: [],
    };
    const s1 = store.create({ redmineUrl: mockRedmineUrl, auth: { type: 'apiKey', apiKey: 'k1' }, authContext: dummyAuthCtx });
    s1.lastAccessAt = Date.now() - 10_000;
    const s2 = store.create({ redmineUrl: mockRedmineUrl, auth: { type: 'apiKey', apiKey: 'k2' }, authContext: dummyAuthCtx });
    const s3 = store.create({ redmineUrl: mockRedmineUrl, auth: { type: 'apiKey', apiKey: 'k3' }, authContext: dummyAuthCtx });
    expect(store.size()).toBe(2);
    expect(store.get(s1.id)).toBeNull();
    expect(store.get(s2.id)).not.toBeNull();
    expect(store.get(s3.id)).not.toBeNull();
  });
});
