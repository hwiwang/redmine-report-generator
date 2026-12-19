import { state, $, normalizeRedmineUrl, escapeHtml } from './state.js';
import { apiJson } from './api.js';
import {
  writeSessionSecret,
  getConnectionDedupKey,
  saveLocalConnections,
  hasConnectionCredentials,
  refreshScopedLocalPresets,
} from './storage.js';
import { loadExcelTemplatesList, loadBuiltinProfilesList, populateMetadata } from './metadata.js';
import { renderPresetsSelect } from './presets.js';
import { applyFilters } from './preview.js';

export function showAuthGate(noticeText = '', isError = false) {
  state.session = null;
  state.metadata = null;
  if (state.dataAbortController) state.dataAbortController.abort();
  if (state.layoutAbortController) state.layoutAbortController.abort();
  if (state.exportRetryTimer) {
    clearInterval(state.exportRetryTimer);
    state.exportRetryTimer = null;
  }

  $('appHeader')?.classList.add('hidden');
  $('appMainShell')?.classList.add('hidden');
  $('connectionModal')?.classList.add('hidden');
  $('authGate')?.classList.remove('hidden');

  if ($('previewBody')) $('previewBody').innerHTML = '';
  if ($('previewIframe')) $('previewIframe').srcdoc = '';
  if ($('exportModal')) {
    $('exportModal').classList.add('hidden');
    $('exportModal').dataset.busy = 'false';
    $('exportModal').dataset.mode = '';
  }
  if ($('exportFloatingPill')) $('exportFloatingPill').classList.add('hidden');
  if ($('downloadLinks')) $('downloadLinks').innerHTML = '';

  const noticeEl = $('authGateNotice');
  if (noticeEl) {
    if (noticeText) {
      noticeEl.textContent = noticeText;
      noticeEl.className = `conn-test-result ${isError ? 'err' : 'ok'}`;
      noticeEl.classList.remove('hidden');
    } else {
      noticeEl.classList.add('hidden');
    }
  }
  renderGateSavedList();
}

export function showWorkbench() {
  $('authGate')?.classList.add('hidden');
  $('appHeader')?.classList.remove('hidden');
  $('appMainShell')?.classList.remove('hidden');
}


export function setSegmentedAuthType(prefix, authType) {
  const normalized = authType === 'apiKey' ? 'apiKey' : 'basic';
  if (prefix === 'gate') {
    state.gateAuthType = normalized;
  } else {
    state.connAuthType = normalized;
  }
  const switchEl = $(`${prefix}AuthTypeSwitch`);
  if (switchEl) {
    switchEl.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.authType === normalized);
    });
  }
  $(`${prefix}BasicFields`)?.classList.toggle('hidden', normalized !== 'basic');
  $(`${prefix}ApiKeyField`)?.classList.toggle('hidden', normalized !== 'apiKey');
}

export function renderConnectionsSelect() {
  const sel = $('connectionSelect');
  if (!sel) return;
  sel.innerHTML = '';
  state.connections.forEach((c) => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = `${c.name} (${c.url.replace(/^https?:\/\//, '')})`;
    sel.appendChild(opt);
  });
  if (state.activeConnectionId && state.connections.some((c) => c.id === state.activeConnectionId)) {
    sel.value = state.activeConnectionId;
  }
}

export function buildConnectionBadges(c) {
  const authLabel = c.authType === 'apiKey' ? 'API Key' : `账号: ${c.username || '-'}`;
  const hasCred = hasConnectionCredentials(c);
  const statusTag = hasCred
    ? '<span class="tag tag-info">已就绪</span>'
    : '<span class="tag tag-warn">待输入密码/密钥</span>';
  const sessionTag = c.sessionOnly ? '<span class="tag">公用模式</span>' : '';
  return `${escapeHtml(c.url)} · ${escapeHtml(authLabel)} ${statusTag} ${sessionTag}`;
}

export function renderGateSavedList() {
  const sec = $('gateSavedSection');
  const body = $('authGateBody');
  const listEl = $('gateSavedList');
  if (!sec || !body || !listEl) return;

  if (state.connections.length === 0) {
    sec.classList.add('hidden');
    body.classList.add('single-col');
    return;
  }

  sec.classList.remove('hidden');
  body.classList.remove('single-col');
  listEl.innerHTML = '';

  state.connections.forEach((c) => {
    const div = document.createElement('div');
    div.className = 'conn-item';
    div.innerHTML = `
      <div>
        <div class="conn-item-title">${escapeHtml(c.name)} ${c.isDefault ? '<span class="tag tag-ok">默认</span>' : ''}</div>
        <div class="conn-item-url">${buildConnectionBadges(c)}</div>
      </div>
      <div class="conn-item-actions">
        <button type="button" class="btn btn-apply btn-sm" data-gate-connect="${escapeHtml(c.id)}">连接</button>
        <button type="button" class="btn btn-outline btn-sm" data-gate-edit="${escapeHtml(c.id)}">编辑</button>
        <button type="button" class="btn btn-danger-outline btn-sm" data-gate-del="${escapeHtml(c.id)}">删除</button>
      </div>
    `;
    listEl.appendChild(div);
  });

  listEl.querySelectorAll('[data-gate-connect]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = state.connections.find((x) => x.id === btn.dataset.gateConnect);
      if (!c) return;
      if (!hasConnectionCredentials(c)) {
        populateGateForm(c);
        showGateFeedback('当前服务器启用了公用电脑模式，请重新输入密码或 API Key 后连接。', true);
        if (c.authType === 'apiKey') $('gateApiKeyInput')?.focus();
        else $('gatePasswordInput')?.focus();
        return;
      }
      void loginWithConnection(c, { silent: false });
    });
  });

  listEl.querySelectorAll('[data-gate-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = state.connections.find((x) => x.id === btn.dataset.gateEdit);
      if (c) populateGateForm(c);
    });
  });

  listEl.querySelectorAll('[data-gate-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.gateDel;
      if (!confirm(`确定从本机浏览器移除服务器 "${id}"？`)) return;
      deleteLocalConnection(id);
      renderGateSavedList();
      renderConnectionsModalList();
      renderConnectionsSelect();
    });
  });
}

export function populateGateForm(c = {}) {
  $('gateConnIdInput').value = c.id || '';
  $('gateNameInput').value = c.name || '';
  $('gateUrlInput').value = c.url || '';
  $('gateUsernameInput').value = c.username || '';
  $('gatePasswordInput').value = '';
  $('gateApiKeyInput').value = '';
  $('gateCompanyInput').value = c.companyName || '';
  $('gateProjectTitleInput').value = c.projectTitle || '';
  $('gateDefaultInput').checked = c.isDefault !== undefined ? Boolean(c.isDefault) : state.connections.length === 0;
  $('gateSessionOnlyInput').checked = Boolean(c.sessionOnly);
  setSegmentedAuthType('gate', c.authType || 'basic');
  $('gateTestResult')?.classList.add('hidden');
}

export function showGateFeedback(msg, isError) {
  const box = $('gateTestResult');
  if (!box) return;
  box.textContent = msg;
  box.className = `conn-test-result ${isError ? 'err' : 'ok'}`;
  box.classList.remove('hidden');
}

export function populateConnectionForm(c = {}) {
  $('connIdInput').value = c.id || '';
  $('connNameInput').value = c.name || '';
  $('connUrlInput').value = c.url || '';
  $('connUsernameInput').value = c.username || '';
  $('connPasswordInput').value = '';
  $('connApiKeyInput').value = '';
  $('connCompanyInput').value = c.companyName || '';
  $('connProjectTitleInput').value = c.projectTitle || '';
  $('connDefaultInput').checked = Boolean(c.isDefault);
  $('connSessionOnlyInput').checked = Boolean(c.sessionOnly);
  setSegmentedAuthType('conn', c.authType || 'basic');
  $('connTestResult')?.classList.add('hidden');
}

export function renderConnectionsModalList() {
  const listEl = $('connectionsList');
  if (!listEl) return;
  listEl.innerHTML = '';
  state.connections.forEach((c) => {
    const div = document.createElement('div');
    div.className = 'conn-item';
    div.innerHTML = `
      <div>
        <div class="conn-item-title">${escapeHtml(c.name)} ${c.isDefault ? '<span class="tag tag-ok">默认</span>' : ''}</div>
        <div class="conn-item-url">${buildConnectionBadges(c)}</div>
      </div>
      <div class="conn-item-actions">
        <button type="button" class="btn btn-outline btn-sm" data-edit-conn="${escapeHtml(c.id)}">编辑</button>
        <button type="button" class="btn btn-danger-outline btn-sm" data-del-conn="${escapeHtml(c.id)}">删除</button>
      </div>
    `;
    listEl.appendChild(div);
  });

  listEl.querySelectorAll('[data-edit-conn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = state.connections.find((x) => x.id === btn.dataset.editConn);
      if (!c) return;
      $('connOnboardingTip')?.classList.add('hidden');
      populateConnectionForm(c);
    });
  });

  listEl.querySelectorAll('[data-del-conn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delConn;
      if (!confirm(`确定删除服务器 "${id}"？`)) return;
      deleteLocalConnection(id);
      renderConnectionsModalList();
      renderGateSavedList();
      renderConnectionsSelect();
    });
  });
}

export function clearConnectionForm() {
  $('connOnboardingTip')?.classList.add('hidden');
  populateConnectionForm({ companyName: '', authType: 'basic' });
}

export function deleteLocalConnection(id) {
  const next = state.connections.filter((c) => c.id !== id);
  if (next.length > 0 && !next.some((c) => c.isDefault)) {
    next[0].isDefault = true;
  }
  writeSessionSecret(id, null);
  saveLocalConnections(next);
}

function getConnIdEl(prefix) {
  return $(prefix === 'gate' ? 'gateConnIdInput' : 'connIdInput');
}

export function buildConnectionDraftFromPrefix(prefix) {
  const idInput = (getConnIdEl(prefix)?.value || '').trim();
  const url = $(`${prefix}UrlInput`).value.trim().replace(/\/+$/, '');
  if (!url) throw new Error('Redmine 地址不能为空');

  let defaultName = url;
  try {
    defaultName = new URL(url).host;
  } catch {
    defaultName = url;
  }
  const name = $(`${prefix}NameInput`).value.trim() || defaultName;
  const authType = prefix === 'gate' ? state.gateAuthType : state.connAuthType;
  const username = $(`${prefix}UsernameInput`).value.trim();
  const passwordInput = $(`${prefix}PasswordInput`).value;
  const apiKeyInput = $(`${prefix}ApiKeyInput`).value.trim();
  const companyName = $(`${prefix}CompanyInput`).value.trim() || 'Engineering Co.';
  const projectTitle = $(`${prefix}ProjectTitleInput`).value.trim() || name;
  const isDefault = $(`${prefix}DefaultInput`).checked;
  const sessionOnly = $(`${prefix}SessionOnlyInput`).checked;

  const dedupTarget = getConnectionDedupKey({ url, authType, username });
  const existing =
    (idInput ? state.connections.find((c) => c.id === idInput) : null) ||
    state.connections.find((c) => getConnectionDedupKey(c) === dedupTarget) ||
    null;

  const password = passwordInput || (existing?.password ?? '');
  const apiKey = apiKeyInput || (existing?.apiKey ?? '');

  if (authType === 'basic' && (!username || !password)) {
    throw new Error('请输入 Redmine 用户名和密码');
  }
  if (authType === 'apiKey' && !apiKey) {
    throw new Error('请输入 Redmine API Key');
  }

  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `conn-${Date.now().toString(36)}`;
  const id =
    existing?.id ||
    idInput ||
    (state.connections.some((c) => c.id === slug) ? `${slug}-${Date.now().toString(36)}` : slug);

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
    isDefault,
    sessionOnly,
  };
}

export function commitLocalConnection(record, prefixToSync = '') {
  const dedupKey = getConnectionDedupKey(record);
  const nextList = state.connections.map((c) => ({
    ...c,
    isDefault: record.isDefault ? false : c.isDefault,
  }));
  const idx = nextList.findIndex(
    (c) => c.id === record.id || getConnectionDedupKey(c) === dedupKey
  );
  let savedRecord = { ...record };
  if (idx >= 0) {
    savedRecord = { ...record, id: nextList[idx].id };
    nextList[idx] = savedRecord;
  } else {
    if (nextList.length === 0) savedRecord.isDefault = true;
    nextList.push(savedRecord);
  }
  saveLocalConnections(nextList);
  if (prefixToSync) {
    const idEl = getConnIdEl(prefixToSync);
    if (idEl) idEl.value = savedRecord.id;
  }
  renderGateSavedList();
  renderConnectionsModalList();
  renderConnectionsSelect();
  return savedRecord;
}

export function buildAuthPayloadFromPrefix(prefix) {
  const idInput = (getConnIdEl(prefix)?.value || '').trim();
  const url = $(`${prefix}UrlInput`).value.trim().replace(/\/+$/, '');
  const authType = prefix === 'gate' ? state.gateAuthType : state.connAuthType;
  const username = $(`${prefix}UsernameInput`).value.trim();
  const dedupTarget = getConnectionDedupKey({ url, authType, username });
  const existing =
    (idInput ? state.connections.find((c) => c.id === idInput) : null) ||
    state.connections.find((c) => getConnectionDedupKey(c) === dedupTarget) ||
    null;
  const password = $(`${prefix}PasswordInput`).value || (existing?.password ?? '');
  const apiKey = $(`${prefix}ApiKeyInput`).value.trim() || (existing?.apiKey ?? '');
  return {
    url,
    authType,
    username,
    password,
    apiKey,
    companyName: $(`${prefix}CompanyInput`).value.trim() || 'Engineering Co.',
    projectTitle: $(`${prefix}ProjectTitleInput`).value.trim(),
  };
}

export async function testAuthPayload(payload) {
  const res = await fetch('/api/auth/test', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    if (res.status === 404 && !data.error) {
      throw new Error('后端登录接口未找到 (HTTP 404)：请重启本地后端服务 (npm run dev) 后刷新页面重试。');
    }
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function enterWorkbenchFromSession(sessionSummary, activeConnId = '') {
  state.session = sessionSummary;
  if (activeConnId) {
    state.activeConnectionId = activeConnId;
  } else {
    const matched = state.connections.find(
      (c) => normalizeRedmineUrl(c.url) === normalizeRedmineUrl(sessionSummary.redmineUrl)
    );
    state.activeConnectionId = matched ? matched.id : '';
  }

  renderConnectionsSelect();
  showWorkbench();

  state.activePresetId = '__auto__';
  state.selectedMediaSlotKeys = null;
  state.selectedStatDimKeys = [];
  state.layoutLoadedOnce = false;
  state.layoutDirty = true;

  const [metaRes] = await Promise.all([
    apiJson('/api/metadata'),
    loadExcelTemplatesList(),
    loadBuiltinProfilesList(),
  ]);

  refreshScopedLocalPresets();
  renderPresetsSelect();
  populateMetadata(metaRes);
  await applyFilters();
}

export async function loginWithConnection(conn, { silent = false, onSuccessSave } = {}) {
  const payload = {
    url: conn.url,
    authType: conn.authType || 'basic',
    username: conn.username,
    password: conn.password,
    apiKey: conn.apiKey,
    companyName: conn.companyName,
    projectTitle: conn.projectTitle,
  };

  try {
    if (!silent && !$('authGate')?.classList.contains('hidden')) {
      showGateFeedback('正在登录并校验 Manager 权限...', false);
    }
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      if (res.status === 404 && !data.error) {
        throw new Error('后端登录接口未找到 (HTTP 404)：请重启本地后端服务 (npm run dev) 后刷新页面重试。');
      }
      throw new Error(data.error || `登录失败 (HTTP ${res.status})`);
    }
    const finalConn = typeof onSuccessSave === 'function' ? onSuccessSave() : conn;
    await enterWorkbenchFromSession(data.session, finalConn?.id || conn.id);
    $('connectionModal')?.classList.add('hidden');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (silent) {
      showAuthGate(`自动连接「${conn.name}」失败：${msg}`, true);
      populateGateForm(conn);
    } else {
      throw err;
    }
  }
}

export async function switchConnection(connectionId) {
  const prevId = state.activeConnectionId;
  const activeConn = state.connections.find((c) => c.id === connectionId);
  if (!activeConn) return;

  if (!hasConnectionCredentials(activeConn)) {
    if (prevId) $('connectionSelect').value = prevId;
    populateConnectionForm(activeConn);
    $('connOnboardingTip')?.classList.remove('hidden');
    $('connectionModal').classList.remove('hidden');
    if (activeConn.authType === 'apiKey') $('connApiKeyInput')?.focus();
    else $('connPasswordInput')?.focus();
    return;
  }

  $('connectionStatus').textContent = '正在切换 Redmine 服务器并校验权限...';
  await loginWithConnection(activeConn, { silent: false });
}

export async function logout() {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // Ignore network error during logout
  }
  showAuthGate('已安全退出登录。', false);
}

// === Preset Save / Delete / Import / Export (Local Storage + Built-in Read-only) ===
