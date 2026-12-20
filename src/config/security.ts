import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { HttpError } from '../redmine/auth.js';

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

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

export function isPrivateOrLoopbackHost(hostname: string): boolean {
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

function getAllowRuleMatch(parsed: URL, env: NodeJS.ProcessEnv): {
  allowRules: string[];
  hasWildcardAll: boolean;
  explicitlyAllowed: boolean;
} {
  const allowRules = (env.ALLOWED_REDMINE_HOSTS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const hasWildcardAll = allowRules.includes('*');
  const explicitRules = allowRules.filter((r) => r !== '*');
  const explicitlyAllowed = explicitRules.some((rule) =>
    matchHostRule(rule, parsed.hostname, parsed.host)
  );
  return { allowRules, hasWildcardAll, explicitlyAllowed };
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

  const { allowRules, hasWildcardAll, explicitlyAllowed } = getAllowRuleMatch(parsed, env);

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

/**
 * Resolves DNS for a validated URL and rejects private/loopback/metadata IP targets
 * when BLOCK_PRIVATE_NETWORKS=true (defending against DNS Rebinding / nip.io style SSRF).
 */
export async function assertSafeResolvedHost(
  rawUrl: string,
  env: NodeJS.ProcessEnv = process.env,
  lookupFn: DnsLookupFn = (h) => dns.lookup(h, { all: true })
): Promise<string> {
  const normalized = validateRedmineTargetUrl(rawUrl, env);
  const blockPrivate = String(env.BLOCK_PRIVATE_NETWORKS || '').trim().toLowerCase() === 'true';
  if (!blockPrivate) return normalized;

  const parsed = new URL(normalized);
  const { explicitlyAllowed } = getAllowRuleMatch(parsed, env);
  if (explicitlyAllowed) return normalized;

  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(cleanHost) !== 0) {
    // Literal IP was already verified by validateRedmineTargetUrl
    return normalized;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(cleanHost);
  } catch {
    throw new HttpError(400, `无法解析 Redmine 主机域名 "${cleanHost}"，请检查地址是否正确。`);
  }

  if (!records || records.length === 0) {
    throw new HttpError(400, `无法解析 Redmine 主机域名 "${cleanHost}"。`);
  }

  for (const rec of records) {
    if (isPrivateOrLoopbackHost(rec.address)) {
      throw new HttpError(
        403,
        `目标域名 "${cleanHost}" 解析到受限的内网或本机地址，已拒绝连接（BLOCK_PRIVATE_NETWORKS 已启用）。`
      );
    }
  }

  return normalized;
}

export function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Compare against self to keep execution time consistent
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function parseCorsAllowedOrigins(raw = process.env.CORS_ALLOWED_ORIGINS): string[] {
  return (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function normalizeClientIp(rawIp?: string): string {
  const trimmed = (rawIp || '').trim().replace(/^\[|\]$/g, '');
  if (!trimmed) return '';
  if (trimmed.toLowerCase().startsWith('::ffff:')) {
    const v4 = trimmed.slice(7);
    if (net.isIP(v4) === 4) {
      return v4;
    }
  }
  return trimmed;
}

export function isPluginClientIpAllowed(
  rawIp: string | undefined,
  rawAllowList = process.env.PLUGIN_ALLOWED_IPS
): boolean {
  const rules = (rawAllowList || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (rules.length === 0 || rules.includes('*')) {
    return true;
  }

  const clientIp = normalizeClientIp(rawIp);
  const clientFamilyNum = net.isIP(clientIp);
  if (!clientIp || clientFamilyNum === 0) {
    return false;
  }

  const blockList = new net.BlockList();
  for (const rule of rules) {
    const slashIdx = rule.indexOf('/');
    if (slashIdx >= 0) {
      const addrPart = normalizeClientIp(rule.slice(0, slashIdx));
      const prefixStr = rule.slice(slashIdx + 1).trim();
      const prefix = Number(prefixStr);
      const famNum = net.isIP(addrPart);
      if (famNum === 4 && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
        blockList.addSubnet(addrPart, prefix, 'ipv4');
      } else if (famNum === 6 && Number.isInteger(prefix) && prefix >= 0 && prefix <= 128) {
        blockList.addSubnet(addrPart, prefix, 'ipv6');
      }
    } else {
      const addr = normalizeClientIp(rule);
      const famNum = net.isIP(addr);
      if (famNum === 4) {
        blockList.addAddress(addr, 'ipv4');
      } else if (famNum === 6) {
        blockList.addAddress(addr, 'ipv6');
      }
    }
  }

  return blockList.check(clientIp, clientFamilyNum === 6 ? 'ipv6' : 'ipv4');
}
