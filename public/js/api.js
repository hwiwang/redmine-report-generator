let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null;
}

export function notifyUnauthorized(noticeText = '', isError = true) {
  if (unauthorizedHandler) {
    unauthorizedHandler(noticeText, isError);
  }
}

export async function apiJson(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const res = await fetch(url, { ...options, headers, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    notifyUnauthorized(data.error || '登录会话已过期，请重新连接 Redmine 服务器。', true);
    const err = new Error(data.error || 'Unauthorized (401)');
    err.status = 401;
    err.data = data;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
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
  return data;
}

