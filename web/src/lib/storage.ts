import { STORAGE_KEYS, type LocalPreset, type RedmineConnection } from './types';

export function normalizeRedmineUrl(url?: string): string {
  return String(url || '').trim().replace(/\/+$/, '').toLowerCase();
}

interface SessionSecretEntry {
  password?: string;
  apiKey?: string;
}

export function readSessionSecrets(): Record<string, SessionSecretEntry> {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEYS.sessionSecrets);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, SessionSecretEntry>) : {};
  } catch {
    return {};
  }
}

export function writeSessionSecret(connId: string, secret: SessionSecretEntry | null): void {
  try {
    const map = readSessionSecrets();
    if (secret && (secret.password || secret.apiKey)) {
      map[connId] = secret;
    } else {
      delete map[connId];
    }
    sessionStorage.setItem(STORAGE_KEYS.sessionSecrets, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function getConnectionDedupKey(
  c?: Pick<RedmineConnection, 'url' | 'authType' | 'username'> | null
): string {
  const normUrl = normalizeRedmineUrl(c?.url);
  const type = c?.authType === 'apiKey' ? 'apiKey' : 'basic';
  const userPart = type === 'basic' ? String(c?.username || '').trim().toLowerCase() : '__apikey__';
  return `${normUrl}|${type}|${userPart}`;
}

export function loadLocalConnections(): RedmineConnection[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.connections);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    const secrets = readSessionSecrets();
    const mapped: RedmineConnection[] = list.map((c: Partial<RedmineConnection>) => {
      const id = c.id || `conn-${Date.now().toString(36)}`;
      const sec = secrets[id] || {};
      const sessionOnly = Boolean(c.sessionOnly);
      return {
        id,
        name: c.name || c.url || 'Redmine',
        url: String(c.url || '').trim().replace(/\/+$/, ''),
        authType: c.authType === 'apiKey' ? 'apiKey' : 'basic',
        username: c.username || '',
        password: sessionOnly ? sec.password || '' : c.password || '',
        apiKey: sessionOnly ? sec.apiKey || '' : c.apiKey || '',
        companyName: c.companyName || '',
        projectTitle: c.projectTitle || '',
        isDefault: Boolean(c.isDefault),
        sessionOnly,
      };
    });

    const dedupMap = new Map<string, RedmineConnection>();
    for (const item of mapped) {
      if (!item.url) continue;
      const key = getConnectionDedupKey(item);
      const prev = dedupMap.get(key);
      if (!prev) {
        dedupMap.set(key, item);
      } else {
        dedupMap.set(key, {
          ...prev,
          ...item,
          password: item.password || prev.password,
          apiKey: item.apiKey || prev.apiKey,
          isDefault: prev.isDefault || item.isDefault,
        });
      }
    }
    const deduped = Array.from(dedupMap.values());
    if (deduped.length !== mapped.length) {
      saveLocalConnections(deduped);
    }
    return deduped;
  } catch {
    return [];
  }
}

export function saveLocalConnections(list: RedmineConnection[]): void {
  const sanitized = list.map((c) => {
    if (c.sessionOnly) {
      writeSessionSecret(c.id, { password: c.password || '', apiKey: c.apiKey || '' });
      return {
        ...c,
        password: '',
        apiKey: '',
      };
    }
    writeSessionSecret(c.id, null);
    return { ...c };
  });
  localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify(sanitized));
}

export function hasConnectionCredentials(conn?: RedmineConnection | null): boolean {
  if (!conn || !conn.url) return false;
  if (conn.authType === 'apiKey') {
    return Boolean(conn.apiKey && conn.apiKey.trim());
  }
  return Boolean(conn.username && conn.username.trim() && conn.password);
}

export function commitLocalConnection(
  existingList: RedmineConnection[],
  record: RedmineConnection
): { list: RedmineConnection[]; saved: RedmineConnection } {
  const dedupKey = getConnectionDedupKey(record);
  const nextList = existingList.map((c) => ({
    ...c,
    isDefault: record.isDefault ? false : c.isDefault,
  }));
  const idx = nextList.findIndex(
    (c) => c.id === record.id || getConnectionDedupKey(c) === dedupKey
  );
  let savedRecord: RedmineConnection = { ...record };
  if (idx >= 0) {
    savedRecord = { ...record, id: nextList[idx].id };
    nextList[idx] = savedRecord;
  } else {
    if (nextList.length === 0) savedRecord.isDefault = true;
    nextList.push(savedRecord);
  }
  saveLocalConnections(nextList);
  return { list: nextList, saved: savedRecord };
}

export function removeLocalConnection(
  existingList: RedmineConnection[],
  id: string
): RedmineConnection[] {
  const next = existingList.filter((c) => c.id !== id).map((c) => ({ ...c }));
  if (next.length > 0 && !next.some((c) => c.isDefault)) {
    next[0].isDefault = true;
  }
  writeSessionSecret(id, null);
  saveLocalConnections(next);
  return next;
}

export function buildConnectionDraft(
  existingList: RedmineConnection[],
  input: {
    id?: string;
    name?: string;
    url: string;
    authType: 'basic' | 'apiKey';
    username?: string;
    password?: string;
    apiKey?: string;
    companyName?: string;
    projectTitle?: string;
    isDefault: boolean;
    sessionOnly: boolean;
  }
): RedmineConnection {
  const url = input.url.trim().replace(/\/+$/, '');
  if (!url) throw new Error('Redmine 地址不能为空');

  let defaultName = url;
  try {
    defaultName = new URL(url).host;
  } catch {
    defaultName = url;
  }
  const name = (input.name || '').trim() || defaultName;
  const authType = input.authType === 'apiKey' ? 'apiKey' : 'basic';
  const username = (input.username || '').trim();
  const passwordInput = input.password || '';
  const apiKeyInput = (input.apiKey || '').trim();
  const companyName = (input.companyName || '').trim() || 'Engineering Co.';
  const projectTitle = (input.projectTitle || '').trim() || name;

  const dedupTarget = getConnectionDedupKey({ url, authType, username });
  const existing =
    (input.id ? existingList.find((c) => c.id === input.id) : null) ||
    existingList.find((c) => getConnectionDedupKey(c) === dedupTarget) ||
    null;

  const password = passwordInput || (existing?.password ?? '');
  const apiKey = apiKeyInput || (existing?.apiKey ?? '');

  if (authType === 'basic' && (!username || !password)) {
    throw new Error('请输入 Redmine 用户名和密码');
  }
  if (authType === 'apiKey' && !apiKey) {
    throw new Error('请输入 Redmine API Key');
  }

  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || `conn-${Date.now().toString(36)}`;
  const id =
    existing?.id ||
    input.id ||
    (existingList.some((c) => c.id === slug) ? `${slug}-${Date.now().toString(36)}` : slug);

  return {
    id,
    name,
    url,
    authType,
    username,
    password: authType === 'basic' ? password : existing?.password || '',
    apiKey: authType === 'apiKey' ? apiKey : existing?.apiKey || '',
    companyName,
    projectTitle,
    isDefault: input.isDefault,
    sessionOnly: input.sessionOnly,
  };
}

export function loadAllLocalPresets(): LocalPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.presets);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as LocalPreset[]) : [];
  } catch {
    return [];
  }
}

export function saveAllLocalPresets(presets: LocalPreset[]): void {
  localStorage.setItem(STORAGE_KEYS.presets, JSON.stringify(presets));
}

export function getScopedLocalPresets(redmineUrl: string): LocalPreset[] {
  const normUrl = normalizeRedmineUrl(redmineUrl);
  const all = loadAllLocalPresets();
  return all.filter(
    (p) => !p.redmineUrl || !normUrl || normalizeRedmineUrl(p.redmineUrl) === normUrl
  );
}

export function importLocalPresetsFromJson(
  rawText: string,
  activeRedmineUrl: string
): { importedCount: number; scopedPresets: LocalPreset[] } {
  const parsed = JSON.parse(rawText) as unknown;
  let incoming: LocalPreset[] = [];
  if (Array.isArray(parsed)) {
    incoming = parsed as LocalPreset[];
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.presets)) {
      incoming = obj.presets as LocalPreset[];
    } else if (typeof obj.name === 'string' && (obj.options || obj.columns || obj.templateLayout)) {
      // Single preset JSON (compatible with Redmine plugin preset_json export)
      incoming = [obj as unknown as LocalPreset];
    }
  }

  if (incoming.length === 0) {
    throw new Error('JSON 文件中未找到可导入的报告方案。');
  }

  const all = loadAllLocalPresets();
  const currentNormUrl = normalizeRedmineUrl(activeRedmineUrl);
  let importedCount = 0;

  for (const item of incoming) {
    if (!item || typeof item !== 'object' || !item.name) continue;
    const id = item.id || `preset-${Date.now().toString(36)}-${importedCount}`;
    const record: LocalPreset = {
      ...item,
      id,
      redmineUrl: item.redmineUrl || currentNormUrl,
      updatedAt: new Date().toISOString(),
    };
    const idx = all.findIndex((p) => p.id === id);
    if (idx >= 0) all[idx] = record;
    else all.push(record);
    importedCount++;
  }

  saveAllLocalPresets(all);
  return {
    importedCount,
    scopedPresets: getScopedLocalPresets(activeRedmineUrl),
  };
}
