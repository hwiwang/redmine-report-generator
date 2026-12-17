import net from 'node:net';
import { HttpError } from '../redmine/auth.js';

function matchHostRule(rule: string, hostname: string, hostWithPort: string): boolean {
  const cleanRule = rule.trim().toLowerCase();
  const cleanHostname = hostname.toLowerCase();
  const cleanHost = hostWithPort.toLowerCase();

  if (!cleanRule) return false;
  if (cleanRule === '*') return true;

  if (cleanRule.startsWith('*.')) {
    const suffix = cleanRule.slice(1); // '.example.com'
    const [ruleDomain, rulePort] = suffix.includes(':') ? suffix.split(':') : [suffix, ''];
    if (rulePort) {
      const targetPort = cleanHost.includes(':') ? cleanHost.split(':').pop() : '';
      if (targetPort !== rulePort) return false;
    }
    return cleanHostname.endsWith(ruleDomain) && cleanHostname.length > ruleDomain.length;
  }

  if (cleanRule.includes(':')) {
    return cleanHost === cleanRule;
  }

  return cleanHostname === cleanRule;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean) return true;

  if (clean === 'localhost' || clean.endsWith('.local') || clean.endsWith('.internal')) {
    return true;
  }

  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata / link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }

  if (ipVersion === 6) {
    if (clean === '::1' || clean === '::') return true;
    if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (clean.startsWith('::ffff:')) {
      return isPrivateOrLoopbackHost(clean.slice(7));
    }
  }

  return false;
}

export function validateRedmineTargetUrl(
  rawUrl: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new HttpError(400, 'Redmine 地址不能为空。');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, `无效的 Redmine URL 格式：${trimmed}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, `不支持的协议 "${parsed.protocol}"，仅允许 HTTP 或 HTTPS。`);
  }

  if (parsed.username || parsed.password) {
    throw new HttpError(400, 'Redmine URL 中不允许直接嵌入用户名或密码，请通过下方登录表单填写。');
  }

  const allowRules = (env.ALLOWED_REDMINE_HOSTS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const hasWildcardAll = allowRules.includes('*');
  const explicitRules = allowRules.filter((r) => r !== '*');
  const explicitlyAllowed = explicitRules.some((rule) =>
    matchHostRule(rule, parsed.hostname, parsed.host)
  );

  if (allowRules.length > 0 && !hasWildcardAll && !explicitlyAllowed) {
    throw new HttpError(
      403,
      `目标 Redmine 主机 "${parsed.host}" 不在服务器允许的白名单范围内 (ALLOWED_REDMINE_HOSTS)。`
    );
  }

  const blockPrivate = String(env.BLOCK_PRIVATE_NETWORKS || '').trim().toLowerCase() === 'true';
  if (blockPrivate && !explicitlyAllowed && isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new HttpError(
      403,
      '禁止访问内网或本机地址（BLOCK_PRIVATE_NETWORKS 已启用）。如需访问指定内网 Redmine，请将其域名加入 ALLOWED_REDMINE_HOSTS 白名单。'
    );
  }

  return trimmed.replace(/\/+$/, '');
}

export function parseCorsAllowedOrigins(raw = process.env.CORS_ALLOWED_ORIGINS): string[] {
  return (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
