import { STORAGE_KEYS, state, normalizeRedmineUrl, getActiveRedmineUrl } from './state.js';

export function readSessionSecrets() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEYS.sessionSecrets);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeSessionSecret(connId, secret) {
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

export function getConnectionDedupKey(c) {
  const normUrl = normalizeRedmineUrl(c?.url);
  const type = c?.authType === 'apiKey' ? 'apiKey' : 'basic';
  const userPart = type === 'basic' ? String(c?.username || '').trim().toLowerCase() : '__apikey__';
  return `${normUrl}|${type}|${userPart}`;
}

export function loadLocalConnections() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.connections);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    const secrets = readSessionSecrets();
    const mapped = list.map((c) => {
      const sec = secrets[c.id] || {};
      return {
        id: c.id || `conn-${Date.now().toString(36)}`,
        name: c.name || c.url || 'Redmine',
        url: String(c.url || '').trim().replace(/\/+$/, ''),
        authType: c.authType === 'apiKey' ? 'apiKey' : 'basic',
        username: c.username || '',
        password: c.sessionOnly ? sec.password || '' : c.password || '',
        apiKey: c.sessionOnly ? sec.apiKey || '' : c.apiKey || '',
        companyName: c.companyName || '',
        projectTitle: c.projectTitle || '',
        isDefault: Boolean(c.isDefault),
        sessionOnly: Boolean(c.sessionOnly),
      };
    });

    // Auto-deduplicate any duplicate entries by URL + authType + username
    const dedupMap = new Map();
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

export function saveLocalConnections(list) {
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
  state.connections = list;
}

export function hasConnectionCredentials(conn) {
  if (!conn || !conn.url) return false;
  if (conn.authType === 'apiKey') {
    return Boolean(conn.apiKey && conn.apiKey.trim());
  }
  return Boolean(conn.username && conn.username.trim() && conn.password);
}

export function loadAllLocalPresets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.presets);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAllLocalPresets(presets) {
  localStorage.setItem(STORAGE_KEYS.presets, JSON.stringify(presets));
}

export function refreshScopedLocalPresets() {
  const normUrl = normalizeRedmineUrl(getActiveRedmineUrl());
  const all = loadAllLocalPresets();
  state.localPresets = all.filter((p) => !p.redmineUrl || !normUrl || normalizeRedmineUrl(p.redmineUrl) === normUrl);
  state.presets = state.localPresets;
}

