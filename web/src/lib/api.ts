import type { AuthPayload, AuthTestResult, SessionSummary } from './types';

export interface ApiError extends Error {
  status?: number;
  data?: unknown;
  retryAfterSec?: number;
}

type UnauthorizedHandler = (noticeText: string, isError: boolean) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(fn: UnauthorizedHandler | null): void {
  unauthorizedHandler = fn;
}

export function notifyUnauthorized(noticeText = '', isError = true): void {
  if (unauthorizedHandler) {
    unauthorizedHandler(noticeText, isError);
  }
}

export async function apiJson<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string> | undefined) || {}),
  };
  const res = await fetch(url, { ...options, headers, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));

  if (res.status === 401) {
    const msg =
      (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : '') || '登录会话已过期，请重新连接 Redmine 服务器。';
    notifyUnauthorized(msg, true);
    const err = new Error(msg) as ApiError;
    err.status = 401;
    err.data = data;
    throw err;
  }

  if (!res.ok) {
    const msg =
      (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : '') || `HTTP ${res.status}`;
    const err = new Error(msg) as ApiError;
    err.status = res.status;
    err.data = data;
    const retryAfterRaw = res.headers.get('Retry-After');
    if (retryAfterRaw) {
      const sec = Number(retryAfterRaw.trim());
      if (Number.isFinite(sec) && sec > 0) {
        err.retryAfterSec = Math.ceil(sec);
      }
    }
    throw err;
  }

  return data as T;
}

export async function fetchAuthStatus(): Promise<{
  authenticated: boolean;
  session?: SessionSummary;
}> {
  try {
    const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
    return (await res.json()) as { authenticated: boolean; session?: SessionSummary };
  } catch {
    return { authenticated: false };
  }
}

export async function testAuthPayload(payload: AuthPayload): Promise<AuthTestResult> {
  const res = await fetch('/api/auth/test', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as AuthTestResult & { error?: string };
  if (!res.ok || !data.ok) {
    if (res.status === 404 && !data.error) {
      throw new Error('后端登录接口未找到 (HTTP 404)：请重启本地后端服务 (npm run dev) 后刷新页面重试。');
    }
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function loginAuthPayload(
  payload: AuthPayload
): Promise<{ ok: boolean; session: SessionSummary }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    session?: SessionSummary;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.session) {
    if (res.status === 404 && !data.error) {
      throw new Error('后端登录接口未找到 (HTTP 404)：请重启本地后端服务 (npm run dev) 后刷新页面重试。');
    }
    throw new Error(data.error || `登录失败 (HTTP ${res.status})`);
  }
  return { ok: true, session: data.session };
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // Ignore network error during logout
  }
}

export async function fetchPreviewHtml(
  payload: Record<string, unknown>,
  signal?: AbortSignal
): Promise<{ html: string; total?: number; shown?: number } | null> {
  const res = await fetch('/api/preview/html', {
    method: 'POST',
    signal,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    notifyUnauthorized(err.error || '登录会话已过期，请重新登录。', true);
    return null;
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as {
      error?: string;
    };
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  const html = await res.text();
  const totalRaw = res.headers.get('X-Preview-Total');
  const shownRaw = res.headers.get('X-Preview-Shown');
  const total = totalRaw !== null ? Number(totalRaw) : undefined;
  const shown = shownRaw !== null ? Number(shownRaw) : undefined;
  return {
    html,
    total: Number.isFinite(total) ? total : undefined,
    shown: Number.isFinite(shown) ? shown : undefined,
  };
}

export function formatKb(bytes: number): string {
  return bytes > 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}
