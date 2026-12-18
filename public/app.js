const DEFAULT_COVER_SIGNATURES = ['编制 / Prepared By', '审核 / Reviewed By', '批准 / Approved By'];
const STORAGE_KEYS = {
  connections: 'rrs_connections_v2',
  sessionSecrets: 'rrs_session_secrets_v1',
  presets: 'rrs_presets_v1',
};

const state = {
  connections: [],
  activeConnectionId: '',
  session: null,
  metadata: null,
  builtinProfiles: [],
  localPresets: [],
  presets: [],
  excelTemplates: [],
  lastAutoTitleZh: '',
  activePresetId: '__auto__',
  activeColumns: [],
  selectedMediaSlotKeys: null, // null means auto
  selectedStatDimKeys: [],
  activeTab: 'dataTab',
  sidebarCollapsedBeforeDesigner: false,
  layoutDirty: true,
  layoutLoadedOnce: false,
  dataAbortController: null,
  layoutAbortController: null,
  dataReqSeq: 0,
  layoutReqSeq: 0,
  debounceTimer: null,
  page: 1,
  pageSize: 50,
  totalPages: 1,
  gateAuthType: 'basic',
  connAuthType: 'basic',
};

const $ = (id) => document.getElementById(id);

function normalizeRedmineUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '').toLowerCase();
}

function getActiveRedmineUrl() {
  return state.session?.redmineUrl || state.connections.find((c) => c.id === state.activeConnectionId)?.url || '';
}

function readSessionSecrets() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEYS.sessionSecrets);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSessionSecret(connId, secret) {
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

function getConnectionDedupKey(c) {
  const normUrl = normalizeRedmineUrl(c?.url);
  const type = c?.authType === 'apiKey' ? 'apiKey' : 'basic';
  const userPart = type === 'basic' ? String(c?.username || '').trim().toLowerCase() : '__apikey__';
  return `${normUrl}|${type}|${userPart}`;
}

function loadLocalConnections() {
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

function saveLocalConnections(list) {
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

function hasConnectionCredentials(conn) {
  if (!conn || !conn.url) return false;
  if (conn.authType === 'apiKey') {
    return Boolean(conn.apiKey && conn.apiKey.trim());
  }
  return Boolean(conn.username && conn.username.trim() && conn.password);
}

function loadAllLocalPresets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.presets);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAllLocalPresets(presets) {
  localStorage.setItem(STORAGE_KEYS.presets, JSON.stringify(presets));
}

function refreshScopedLocalPresets() {
  const normUrl = normalizeRedmineUrl(getActiveRedmineUrl());
  const all = loadAllLocalPresets();
  state.localPresets = all.filter((p) => !p.redmineUrl || !normUrl || normalizeRedmineUrl(p.redmineUrl) === normUrl);
  state.presets = state.localPresets;
}

function showAuthGate(noticeText = '', isError = false) {
  state.session = null;
  state.metadata = null;
  if (state.dataAbortController) state.dataAbortController.abort();
  if (state.layoutAbortController) state.layoutAbortController.abort();

  $('appHeader')?.classList.add('hidden');
  $('appMainShell')?.classList.add('hidden');
  $('connectionModal')?.classList.add('hidden');
  $('authGate')?.classList.remove('hidden');

  if ($('previewBody')) $('previewBody').innerHTML = '';
  if ($('previewIframe')) $('previewIframe').srcdoc = '';
  if ($('exportStatusBar')) $('exportStatusBar').classList.add('hidden');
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

function showWorkbench() {
  $('authGate')?.classList.add('hidden');
  $('appHeader')?.classList.remove('hidden');
  $('appMainShell')?.classList.remove('hidden');
}

async function apiJson(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const res = await fetch(url, { ...options, headers, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    showAuthGate(data.error || '登录会话已过期，请重新连接 Redmine 服务器。', true);
    throw new Error(data.error || 'Unauthorized (401)');
  }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function setDirty(isDirty) {
  const btn = $('btnApplyFilter');
  const dot = $('dirtyDot');
  if (isDirty) {
    btn.classList.add('has-dirty');
    dot.classList.remove('hidden');
  } else {
    btn.classList.remove('has-dirty');
    dot.classList.add('hidden');
  }
}

function initTabs() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;
      const prevTab = state.activeTab;
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(targetTab).classList.add('active');
      state.activeTab = targetTab;

      const wb = $('workbench');
      if (targetTab === 'designerTab' && prevTab !== 'designerTab') {
        state.sidebarCollapsedBeforeDesigner = wb.classList.contains('config-collapsed');
        wb.classList.add('config-collapsed');
        $('designerActiveBadge')?.classList.remove('hidden');
      } else if (targetTab !== 'designerTab' && prevTab === 'designerTab') {
        if (!state.sidebarCollapsedBeforeDesigner) {
          wb.classList.remove('config-collapsed');
        }
        $('designerActiveBadge')?.classList.add('hidden');
      }

      if (targetTab === 'layoutTab' && (state.layoutDirty || !state.layoutLoadedOnce)) {
        void loadLayoutPreview();
      }
    });
  });
}

function getScopedCustomFields() {
  const meta = state.metadata;
  if (!meta) return [];
  if ($('showAllFieldsToggle').checked) {
    return meta.customFields;
  }

  const projectSlug = $('projectSelect').value;
  const trackerId = $('trackerSelect').value ? Number($('trackerSelect').value) : null;
  const proj = projectSlug
    ? meta.projects.find((p) => p.identifier === projectSlug || String(p.id) === projectSlug)
    : null;

  let fields = meta.customFields;
  if (proj && Array.isArray(proj.issue_custom_fields)) {
    const allowedIds = new Set(proj.issue_custom_fields.map((c) => c.id));
    fields = fields.filter((cf) => allowedIds.has(cf.id));
  }
  if (trackerId) {
    fields = fields.filter((cf) => !cf.trackers || cf.trackers.length === 0 || cf.trackers.some((t) => t.id === trackerId));
  }
  return fields;
}

function renderScopedTrackerOptions() {
  const meta = state.metadata;
  if (!meta) return;
  const prevTracker = $('trackerSelect').value;
  const projectSlug = $('projectSelect').value;
  const proj = projectSlug
    ? meta.projects.find((p) => p.identifier === projectSlug || String(p.id) === projectSlug)
    : null;

  const trackers = proj && Array.isArray(proj.trackers) && proj.trackers.length > 0 ? proj.trackers : meta.trackers;
  const tSel = $('trackerSelect');
  tSel.innerHTML = '<option value="">全部 / All</option>';
  trackers.forEach((t) => {
    const opt = document.createElement('option');
    opt.value = String(t.id);
    opt.textContent = t.name;
    tSel.appendChild(opt);
  });
  if (trackers.some((t) => String(t.id) === prevTracker)) {
    tSel.value = prevTracker;
  }
}

function renderScopedFiltersAndOptions(preserveFilterValues = true) {
  const prevValues = {};
  if (preserveFilterValues) {
    document.querySelectorAll('[data-cf-key]').forEach((el) => {
      if (el.value) prevValues[el.dataset.cfKey] = el.value;
    });
  }

  const scopedCfs = getScopedCustomFields();
  const nonAttCfs = scopedCfs.filter((cf) => cf.field_format !== 'attachment');
  const attCfs = scopedCfs.filter((cf) => cf.field_format === 'attachment');

  // 1. Custom field filter inputs
  const cfContainer = $('customFiltersContainer');
  cfContainer.innerHTML = '';
  if (nonAttCfs.length === 0) {
    cfContainer.innerHTML = '<div class="empty-cf-hint">当前项目未启用自定义文本/列表字段</div>';
  } else {
    nonAttCfs.forEach((cf) => {
      const key = `cf_${cf.id}`;
      const div = document.createElement('div');
      div.className = 'field';
      const lbl = document.createElement('label');
      lbl.textContent = cf.name;
      div.appendChild(lbl);

      if (cf.possible_values && cf.possible_values.length > 0) {
        const sel = document.createElement('select');
        sel.dataset.cfKey = key;
        sel.dataset.cfName = cf.name;
        const allOpt = document.createElement('option');
        allOpt.value = '';
        allOpt.textContent = '全部 / All';
        sel.appendChild(allOpt);
        cf.possible_values.forEach((pv) => {
          const opt = document.createElement('option');
          opt.value = pv.value;
          opt.textContent = pv.label || pv.value;
          sel.appendChild(opt);
        });
        if (prevValues[key]) sel.value = prevValues[key];
        div.appendChild(sel);
      } else {
        const inp = document.createElement('input');
        inp.type = cf.field_format === 'date' ? 'date' : 'text';
        inp.dataset.cfKey = key;
        inp.dataset.cfName = cf.name;
        inp.placeholder = `按 ${cf.name} 筛选`;
        if (prevValues[key]) inp.value = prevValues[key];
        div.appendChild(inp);
      }
      cfContainer.appendChild(div);
    });
  }

  // 2. Group By select options
  const prevGroup = $('groupBySelect').value;
  const gSel = $('groupBySelect');
  gSel.innerHTML = `
    <option value="none">不分组 / None</option>
    <option value="project">项目 / Project</option>
    <option value="tracker">类型 / Tracker</option>
    <option value="status">状态 / Status</option>
    <option value="priority">优先级 / Priority</option>
    <option value="assignedTo">责任人 / Assignee</option>
  `;
  nonAttCfs.forEach((cf) => {
    const opt = document.createElement('option');
    opt.value = `cf_${cf.id}`;
    opt.textContent = `自定义字段: ${cf.name}`;
    gSel.appendChild(opt);
  });
  if (Array.from(gSel.options).some((o) => o.value === prevGroup)) {
    gSel.value = prevGroup;
  }

  // 2b. Subtitle dynamic field selector options
  const subSel = $('subtitleFieldSelect');
  if (subSel) {
    const prevSub = subSel.value;
    subSel.innerHTML = '<option value="">手动输入 / Custom Text</option>';
    const isPrioritySub = (name) => /unit|sub\s*sys|system|area|单元|系统|子系统/i.test(name);
    const prioritizedCfs = [
      ...nonAttCfs.filter((cf) => isPrioritySub(cf.name)),
      ...nonAttCfs.filter((cf) => !isPrioritySub(cf.name)),
    ];
    prioritizedCfs.forEach((cf) => {
      const opt = document.createElement('option');
      opt.value = `cf_${cf.id}`;
      opt.textContent = `字段：${cf.name} (自动提取)`;
      opt.dataset.fieldLabel = cf.name;
      subSel.appendChild(opt);
    });
    [
      { value: 'project', label: '项目 / Project' },
      { value: 'tracker', label: '类型 / Tracker' },
      { value: 'assignedTo', label: '责任人 / Assignee' },
    ].forEach((std) => {
      const opt = document.createElement('option');
      opt.value = std.value;
      opt.textContent = `字段：${std.label} (自动提取)`;
      opt.dataset.fieldLabel = std.label;
      subSel.appendChild(opt);
    });
    if (Array.from(subSel.options).some((o) => o.value === prevSub)) {
      subSel.value = prevSub;
    }
    syncSubtitleFieldUi();
  }

  // 3. Dynamic Media Slots checkboxes
  const mediaGrid = $('mediaSlotsGrid');
  mediaGrid.innerHTML = '';
  const allSlots = [
    ...attCfs.map((cf) => ({ key: `cf_${cf.id}`, label: cf.name })),
    { key: '__attachments', label: '其他附件图 / Attachments' },
  ];
  allSlots.forEach((slot) => {
    const label = document.createElement('label');
    label.className = 'compact-check-chip';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.slotKey = slot.key;
    cb.dataset.slotLabel = slot.label;
    cb.checked = state.selectedMediaSlotKeys ? state.selectedMediaSlotKeys.includes(slot.key) : true;
    cb.addEventListener('change', () => {
      state.selectedMediaSlotKeys = Array.from(mediaGrid.querySelectorAll('input:checked')).map((el) => el.dataset.slotKey);
      state.layoutDirty = true;
    });
    const span = document.createElement('span');
    span.textContent = slot.label;
    label.append(cb, span);
    mediaGrid.appendChild(label);
  });

  // 4. Dynamic Summary Breakdown checkboxes
  const statsGrid = $('statDimensionsGrid');
  statsGrid.innerHTML = '';
  const statCandidates = nonAttCfs.filter((cf) => cf.field_format === 'list' || cf.field_format === 'enumeration');
  if (statCandidates.length === 0) {
    statsGrid.innerHTML = '<span class="empty-cf-hint">当前项目无列表型统计维度</span>';
  } else {
    statCandidates.forEach((cf, idx) => {
      const key = `cf_${cf.id}`;
      const label = document.createElement('label');
      label.className = 'compact-check-chip';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.statKey = key;
      cb.dataset.statLabel = cf.name;
      cb.checked = state.selectedStatDimKeys.length > 0 ? state.selectedStatDimKeys.includes(key) : idx < 2;
      cb.addEventListener('change', () => {
        state.selectedStatDimKeys = Array.from(statsGrid.querySelectorAll('input:checked')).map((el) => el.dataset.statKey);
        state.layoutDirty = true;
      });
      const span = document.createElement('span');
      span.textContent = cf.name;
      label.append(cb, span);
      statsGrid.appendChild(label);
    });
  }

  // 5. Rebuild Auto Export Columns when in Auto mode
  if (state.activePresetId === '__auto__') {
    buildAutoColumns(nonAttCfs);
  } else {
    renderColumnsSelector();
  }

  window.TemplateDesigner?.setScopedCustomFields(scopedCfs, state.activePresetId === '__auto__');
}

function buildAutoColumns(nonAttCfs) {
  const cols = [
    { key: 'id', labelZh: '编号', labelEn: 'ID', width: 10, enabled: true },
    { key: 'project', labelZh: '项目', labelEn: 'Project', width: 16, enabled: !$('projectSelect').value },
    { key: 'tracker', labelZh: '类型', labelEn: 'Tracker', width: 15, enabled: true },
    { key: 'status', labelZh: '状态', labelEn: 'Status', width: 14, enabled: true },
    { key: 'priority', labelZh: '等级', labelEn: 'Priority', width: 10, enabled: true },
    ...nonAttCfs.map((cf) => ({
      key: `cf_${cf.id}`,
      labelZh: cf.name,
      labelEn: cf.name,
      width: 16,
      enabled: true,
    })),
    { key: 'subject', labelZh: '主题', labelEn: 'Subject', width: 36, enabled: true },
    { key: 'description', labelZh: '详细说明', labelEn: 'Description', width: 32, enabled: true },
    { key: 'assignedTo', labelZh: '责任人', labelEn: 'Assignee', width: 14, enabled: true },
    { key: 'startDate', labelZh: '开始日期', labelEn: 'Start Date', width: 13, enabled: true },
    { key: 'dueDate', labelZh: '到期日期', labelEn: 'Due Date', width: 13, enabled: true },
  ];
  state.activeColumns = cols;
  renderColumnsSelector();
}

function renderColumnsSelector() {
  const container = $('columnsGrid');
  container.innerHTML = '';

  state.activeColumns.forEach((col, idx) => {
    const label = document.createElement('label');
    label.className = 'checkbox-line';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = col.enabled;
    cb.addEventListener('change', () => {
      state.activeColumns[idx].enabled = cb.checked;
    });
    const span = document.createElement('span');
    span.textContent = col.labelZh === col.labelEn ? col.labelZh : `${col.labelZh} (${col.labelEn})`;
    label.append(cb, span);
    container.appendChild(label);
  });
}

function applySmartDefaultTitles() {
  const conn = state.connections.find((c) => c.id === state.activeConnectionId);
  const projectSlug = $('projectSelect').value;
  const proj = projectSlug
    ? state.metadata?.projects.find((p) => p.identifier === projectSlug || String(p.id) === projectSlug)
    : null;

  const baseName = proj ? proj.name : conn?.projectTitle || conn?.name || 'Redmine Project';
  const excelTpl = state.excelTemplates.find((t) => t.id === ($('excelTemplateSelect')?.value || 'default'));
  const nextTitle = excelTpl?.defaultTitleZh || `${baseName} 工程问题报告`;
  $('titleZhInput').value = nextTitle;
  state.lastAutoTitleZh = nextTitle;
  $('titleEnInput').value = `${baseName} Engineering Report`;
  $('subtitleInput').value = '台账明细、自定义属性及现场图文闭环报告 / Register, Custom Fields & Photo Closure Report';
}

function renderExcelTemplatesSelect() {
  const sel = $('excelTemplateSelect');
  if (!sel) return;
  const prev = sel.value || 'default';
  sel.innerHTML = '';
  const list = state.excelTemplates.length > 0
    ? state.excelTemplates
    : [{ id: 'default', name: '默认双 Sheet 台账 (汇总统计 + 明细台账)', supportsUnitProject: false }];
  list.forEach((tpl) => {
    const opt = document.createElement('option');
    opt.value = tpl.id;
    opt.textContent = tpl.name;
    sel.appendChild(opt);
  });
  sel.value = list.some((t) => t.id === prev) ? prev : 'default';
  syncExcelTemplateUi(false);
}

function syncExcelTemplateUi(applyDefaultTitle = false) {
  const sel = $('excelTemplateSelect');
  if (!sel) return;
  const tpl = state.excelTemplates.find((t) => t.id === sel.value);
  const unitField = $('unitProjectField');
  if (unitField) {
    unitField.classList.toggle('hidden', !tpl?.supportsUnitProject);
  }
  if (applyDefaultTitle) {
    const currentTitle = $('titleZhInput').value.trim();
    if (!currentTitle || currentTitle === state.lastAutoTitleZh) {
      if (tpl?.defaultTitleZh) {
        $('titleZhInput').value = tpl.defaultTitleZh;
        state.lastAutoTitleZh = tpl.defaultTitleZh;
      } else {
        applySmartDefaultTitles();
      }
    }
  }
}

async function loadExcelTemplatesList() {
  try {
    const res = await apiJson('/api/excel-templates');
    state.excelTemplates = Array.isArray(res.templates) ? res.templates : [];
  } catch {
    state.excelTemplates = [];
  }
  renderExcelTemplatesSelect();
}

async function loadBuiltinProfilesList() {
  try {
    const res = await apiJson('/api/profiles');
    state.builtinProfiles = Array.isArray(res.profiles) ? res.profiles : [];
  } catch {
    state.builtinProfiles = [];
  }
}

function populateMetadata(meta) {
  state.metadata = meta;
  const authCtx = meta.authContext || state.session;
  const isAdmin = Boolean(authCtx?.isAdmin || meta.user?.admin);
  const userLabel = meta.user ? `${meta.user.name || meta.user.login} (${meta.user.login})` : 'Connected';
  $('connectionStatus').textContent = `已连接: ${userLabel} · ${meta.projects.length} 个可用项目 · ${meta.customFields.length} 个自定义字段`;

  const roleBadge = $('roleBadge');
  if (roleBadge) {
    roleBadge.classList.remove('hidden', 'is-admin');
    if (isAdmin) {
      roleBadge.textContent = 'Admin · 全站权限';
      roleBadge.classList.add('is-admin');
    } else {
      roleBadge.textContent = `Manager · ${meta.projects.length} 项目`;
    }
  }

  const projSel = $('projectSelect');
  projSel.innerHTML = '';
  if (!isAdmin && meta.projects.length === 1) {
    const p = meta.projects[0];
    const opt = document.createElement('option');
    opt.value = p.identifier || String(p.id);
    opt.textContent = `${p.name} (${p.identifier})`;
    projSel.appendChild(opt);
    projSel.value = opt.value;
  } else {
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = isAdmin
      ? '全部项目 / All Projects'
      : `全部已授权项目 / Authorized Projects (${meta.projects.length})`;
    projSel.appendChild(allOpt);
    meta.projects.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.identifier || String(p.id);
      opt.textContent = `${p.name} (${p.identifier})`;
      projSel.appendChild(opt);
    });
  }

  const qSel = $('querySelect');
  qSel.innerHTML = '<option value="">不使用预设查询 / None</option>';
  meta.queries.forEach((q) => {
    const opt = document.createElement('option');
    opt.value = String(q.id);
    opt.textContent = `#${q.id} ${q.name}`;
    qSel.appendChild(opt);
  });

  const sSel = $('statusSelect');
  sSel.innerHTML = `
    <option value="*">全部状态 / All (*)</option>
    <option value="open">未关闭 / Open</option>
    <option value="closed">已关闭 / Closed</option>
  `;
  meta.statuses.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = String(s.id);
    opt.textContent = s.name;
    sSel.appendChild(opt);
  });

  const pSel = $('prioritySelect');
  pSel.innerHTML = '<option value="">全部 / All</option>';
  meta.priorities.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = String(p.id);
    opt.textContent = p.name;
    pSel.appendChild(opt);
  });

  renderScopedTrackerOptions();
  renderScopedFiltersAndOptions(false);
  applySmartDefaultTitles();
}

function renderPresetsSelect() {
  const sel = $('presetSelect');
  sel.innerHTML = '<option value="__auto__">智能自动适配 (跟随项目字段)</option>';

  if (state.builtinProfiles.length > 0) {
    const builtinGroup = document.createElement('optgroup');
    builtinGroup.label = '服务端内置标准方案 (只读)';
    state.builtinProfiles.forEach((prof) => {
      const opt = document.createElement('option');
      opt.value = `builtin:${prof.id}`;
      opt.textContent = prof.name;
      builtinGroup.appendChild(opt);
    });
    sel.appendChild(builtinGroup);
  }

  if (state.localPresets.length > 0) {
    const localGroup = document.createElement('optgroup');
    localGroup.label = '我的本地方案 (当前浏览器)';
    state.localPresets.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      localGroup.appendChild(opt);
    });
    sel.appendChild(localGroup);
  }

  if (Array.from(sel.options).some((o) => o.value === state.activePresetId)) {
    sel.value = state.activePresetId;
  } else {
    state.activePresetId = '__auto__';
    sel.value = '__auto__';
  }
  const canDelete = state.activePresetId !== '__auto__' && !state.activePresetId.startsWith('builtin:');
  $('btnDeletePreset').classList.toggle('hidden', !canDelete);
}

function syncSubtitleFieldUi() {
  const subSel = $('subtitleFieldSelect');
  const subInput = $('subtitleInput');
  const hint = $('subtitleDynamicHint');
  if (!subSel || !subInput || !hint) return;

  const key = subSel.value;
  if (!key) {
    subInput.classList.remove('hidden');
    hint.classList.add('hidden');
    return;
  }

  subInput.classList.add('hidden');
  hint.classList.remove('hidden');
  const opt = subSel.options[subSel.selectedIndex];
  const label = opt?.dataset?.fieldLabel || key;

  let activeVal = '';
  if (key.startsWith('cf_')) {
    const cfEl = document.querySelector(`[data-cf-key="${key}"]`);
    if (cfEl && cfEl.value.trim()) activeVal = cfEl.value.trim();
  } else if (key === 'project' && $('projectSelect').value) {
    activeVal = getSelectedLabel('projectSelect');
  } else if (key === 'tracker' && $('trackerSelect').value) {
    activeVal = getSelectedLabel('trackerSelect');
  }

  hint.textContent = activeVal
    ? `封面将自动显示：${label}：${activeVal}`
    : `将按筛选结果自动提取「${label}」名称并展示在封面副标题`;
}

function setCoverSignatureInputs(signatures, autoFillFirst = true) {
  const sigs = Array.isArray(signatures) ? signatures : [];
  if ($('coverSig1Input')) $('coverSig1Input').value = sigs[0]?.trim() || DEFAULT_COVER_SIGNATURES[0];
  if ($('coverSig2Input')) $('coverSig2Input').value = sigs[1]?.trim() || DEFAULT_COVER_SIGNATURES[1];
  if ($('coverSig3Input')) $('coverSig3Input').value = sigs[2]?.trim() || DEFAULT_COVER_SIGNATURES[2];
  if ($('coverSignAutoFillFirst')) $('coverSignAutoFillFirst').checked = autoFillFirst !== false;
}

function applyPreset(presetId) {
  state.activePresetId = presetId;
  const canDelete = presetId !== '__auto__' && !presetId.startsWith('builtin:');
  $('btnDeletePreset').classList.toggle('hidden', !canDelete);

  if (presetId === '__auto__') {
    state.selectedMediaSlotKeys = null;
    state.selectedStatDimKeys = [];
    if ($('excelTemplateSelect')) $('excelTemplateSelect').value = 'default';
    if ($('unitProjectInput')) $('unitProjectInput').value = '';
    if ($('subtitleFieldSelect')) $('subtitleFieldSelect').value = '';
    setCoverSignatureInputs(DEFAULT_COVER_SIGNATURES, true);
    syncSubtitleFieldUi();
    syncExcelTemplateUi(false);
    window.TemplateDesigner?.loadTemplateLayout(null);
    renderScopedFiltersAndOptions(true);
    applySmartDefaultTitles();
    void applyFilters();
    return;
  }

  if (presetId.startsWith('builtin:')) {
    const profId = presetId.slice('builtin:'.length);
    const prof = state.builtinProfiles.find((p) => p.id === profId);
    if (!prof) return;
    if (prof.defaultProject) {
      const hasProj = Array.from($('projectSelect').options).some((o) => o.value === prof.defaultProject);
      if (hasProj) {
        $('projectSelect').value = prof.defaultProject;
        renderScopedTrackerOptions();
      }
    }
    state.selectedMediaSlotKeys = null;
    state.selectedStatDimKeys = [];
    renderScopedFiltersAndOptions(false);
    if (prof.titleZh) $('titleZhInput').value = prof.titleZh;
    if (prof.titleEn) $('titleEnInput').value = prof.titleEn;
    if (prof.subtitle !== undefined) $('subtitleInput').value = prof.subtitle;
    if (prof.defaultGroupBy && Array.from($('groupBySelect').options).some((o) => o.value === prof.defaultGroupBy)) {
      $('groupBySelect').value = prof.defaultGroupBy;
    }
    if (Array.isArray(prof.columns) && prof.columns.length > 0) {
      const enabledSet = new Set(prof.columns.map((c) => c.key));
      const merged = prof.columns.map((c) => ({ ...c, enabled: true }));
      state.activeColumns.forEach((existing) => {
        if (!enabledSet.has(existing.key)) {
          merged.push({ ...existing, enabled: false });
        }
      });
      state.activeColumns = merged;
      renderColumnsSelector();
    }
    window.TemplateDesigner?.loadTemplateLayout(null);
    void applyFilters();
    return;
  }

  const preset = state.localPresets.find((p) => p.id === presetId);
  if (!preset) return;

  if (preset.projectId !== undefined) {
    $('projectSelect').value = preset.projectId || '';
    renderScopedTrackerOptions();
  }
  if (preset.filter) {
    $('statusSelect').value = preset.filter.statusId || '*';
    $('querySelect').value = preset.filter.queryId ? String(preset.filter.queryId) : '';
    $('trackerSelect').value = preset.filter.trackerIds?.[0] ? String(preset.filter.trackerIds[0]) : '';
    $('prioritySelect').value = preset.filter.priorityIds?.[0] ? String(preset.filter.priorityIds[0]) : '';
    $('issueIdsInput').value = preset.filter.issueIds ? preset.filter.issueIds.join(',') : '';
    $('createdFrom').value = preset.filter.createdFrom || '';
    $('createdTo').value = preset.filter.createdTo || '';
  }

  const opts = preset.options || {};
  state.selectedMediaSlotKeys = opts.mediaSlots ? opts.mediaSlots.map((s) => s.key) : null;
  state.selectedStatDimKeys = opts.statDimensions ? opts.statDimensions.map((d) => d.key) : [];
  renderScopedFiltersAndOptions(false);

  if (preset.filter?.customFieldFilters) {
    Object.entries(preset.filter.customFieldFilters).forEach(([k, v]) => {
      const el = document.querySelector(`[data-cf-key="${k}"]`);
      if (el) el.value = v;
    });
  }

  if (opts.titleZh) $('titleZhInput').value = opts.titleZh;
  if (opts.titleEn) $('titleEnInput').value = opts.titleEn;
  if (opts.subtitle !== undefined) $('subtitleInput').value = opts.subtitle;
  if ($('subtitleFieldSelect')) {
    const targetSub = opts.subtitleField || '';
    $('subtitleFieldSelect').value = Array.from($('subtitleFieldSelect').options).some((o) => o.value === targetSub)
      ? targetSub
      : '';
  }
  if (opts.groupBy) $('groupBySelect').value = opts.groupBy;
  $('splitByGroup').checked = Boolean(opts.splitByGroup);
  $('includeJournals').checked = Boolean(opts.includeJournals);
  if ($('excelTemplateSelect')) {
    $('excelTemplateSelect').value = opts.excelTemplate || 'default';
  }
  if ($('unitProjectInput')) {
    $('unitProjectInput').value = opts.unitProjectName || '';
  }
  setCoverSignatureInputs(opts.coverSignatures, opts.coverSignAutoFillFirst !== false);
  syncSubtitleFieldUi();
  syncExcelTemplateUi(false);

  if (opts.formats) {
    document.querySelectorAll('input[name="format"]').forEach((cb) => {
      cb.checked = opts.formats.includes(cb.value);
    });
  }
  if (opts.columns && opts.columns.length > 0) {
    const enabledSet = new Set(opts.columns.map((c) => c.key));
    const merged = opts.columns.map((c) => ({ ...c, enabled: true }));
    state.activeColumns.forEach((existing) => {
      if (!enabledSet.has(existing.key)) {
        merged.push({ ...existing, enabled: false });
      }
    });
    state.activeColumns = merged;
    renderColumnsSelector();
  }

  window.TemplateDesigner?.loadTemplateLayout(opts.templateLayout || null);

  void applyFilters();
}

function collectPayload() {
  const customFieldFilters = {};
  document.querySelectorAll('[data-cf-key]').forEach((el) => {
    const val = el.value.trim();
    if (val) customFieldFilters[el.dataset.cfKey] = val;
  });

  const issueIdsRaw = $('issueIdsInput').value.trim();
  const issueIds = issueIdsRaw
    ? issueIdsRaw.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0)
    : undefined;

  const filter = {
    projectId: $('projectSelect').value || undefined,
    queryId: $('querySelect').value ? Number($('querySelect').value) : undefined,
    statusId: $('statusSelect').value || '*',
    trackerIds: $('trackerSelect').value ? [Number($('trackerSelect').value)] : undefined,
    priorityIds: $('prioritySelect').value ? [Number($('prioritySelect').value)] : undefined,
    issueIds: issueIds && issueIds.length > 0 ? issueIds : undefined,
    createdFrom: $('createdFrom').value || undefined,
    createdTo: $('createdTo').value || undefined,
    customFieldFilters: Object.keys(customFieldFilters).length > 0 ? customFieldFilters : undefined,
  };

  const formats = Array.from(document.querySelectorAll('input[name="format"]:checked')).map((el) => el.value);
  const enabledColumns = state.activeColumns
    .filter((c) => c.enabled)
    .map(({ key, labelZh, labelEn, width }) => ({ key, labelZh, labelEn, width }));

  const mediaSlots = Array.from(document.querySelectorAll('#mediaSlotsGrid input:checked')).map((el) => ({
    key: el.dataset.slotKey,
    label: el.dataset.slotLabel,
  }));
  const statDimensions = Array.from(document.querySelectorAll('#statDimensionsGrid input:checked')).map((el) => ({
    key: el.dataset.statKey,
    label: el.dataset.statLabel,
  }));

  const summaryParts = [];
  if (filter.queryId) summaryParts.push(`预设查询：${getSelectedLabel('querySelect')}`);
  if (filter.trackerIds) summaryParts.push(`类型：${getSelectedLabel('trackerSelect')}`);
  if (filter.priorityIds) summaryParts.push(`等级：${getSelectedLabel('prioritySelect')}`);
  if (filter.issueIds) summaryParts.push(`编号：${issueIds.join(',')}`);
  document.querySelectorAll('[data-cf-key]').forEach((el) => {
    const val = el.value.trim();
    if (val) {
      summaryParts.push(`${el.dataset.cfName || el.dataset.cfKey}：${val}`);
    }
  });
  if (filter.createdFrom || filter.createdTo) {
    summaryParts.push(`创建日期：${filter.createdFrom || '*'} ~ ${filter.createdTo || '*'}`);
  }

  const templateLayout = window.TemplateDesigner?.getTemplateLayoutIfEnabled();
  const subtitleField = $('subtitleFieldSelect')?.value || undefined;

  const options = {
    presetId: state.activePresetId !== '__auto__' ? state.activePresetId : undefined,
    titleZh: $('titleZhInput').value.trim() || '工程问题报告',
    titleEn: $('titleEnInput').value.trim() || 'Engineering Report',
    subtitle: $('subtitleInput').value.trim(),
    subtitleField,
    groupBy: $('groupBySelect').value || 'none',
    splitByGroup: $('splitByGroup').checked,
    includeJournals: $('includeJournals').checked,
    formats: formats.length > 0 ? formats : ['xlsx'],
    columns: enabledColumns.length > 0 ? enabledColumns : [{ key: 'id', labelZh: '编号', labelEn: 'ID' }, { key: 'subject', labelZh: '主题', labelEn: 'Subject' }],
    mediaSlots: mediaSlots.length > 0 ? mediaSlots : undefined,
    statDimensions,
    templateLayout,
    excelTemplate: $('excelTemplateSelect')?.value || 'default',
    unitProjectName: $('unitProjectInput')?.value.trim() || undefined,
    coverSignatures: [
      $('coverSig1Input')?.value.trim() || DEFAULT_COVER_SIGNATURES[0],
      $('coverSig2Input')?.value.trim() || DEFAULT_COVER_SIGNATURES[1],
      $('coverSig3Input')?.value.trim() || DEFAULT_COVER_SIGNATURES[2],
    ],
    coverSignAutoFillFirst: $('coverSignAutoFillFirst') ? $('coverSignAutoFillFirst').checked : true,
    filterSummary: summaryParts.join(' | '),
  };

  return { filter, options };
}

function getSelectedLabel(selectId) {
  const sel = $(selectId);
  const opt = sel.options[sel.selectedIndex];
  return opt ? opt.textContent : sel.value;
}

function renderActiveChips() {
  const chips = [];

  if ($('projectSelect').value) {
    chips.push({
      label: `项目: ${getSelectedLabel('projectSelect')}`,
      clear: () => {
        $('projectSelect').value = '';
        renderScopedTrackerOptions();
        renderScopedFiltersAndOptions(true);
      },
    });
  }
  if ($('querySelect').value) {
    chips.push({ label: `预设查询: ${getSelectedLabel('querySelect')}`, clear: () => { $('querySelect').value = ''; } });
  }
  if ($('statusSelect').value && $('statusSelect').value !== '*') {
    chips.push({ label: `状态: ${getSelectedLabel('statusSelect')}`, clear: () => { $('statusSelect').value = '*'; } });
  }
  if ($('trackerSelect').value) {
    chips.push({
      label: `类型: ${getSelectedLabel('trackerSelect')}`,
      clear: () => {
        $('trackerSelect').value = '';
        renderScopedFiltersAndOptions(true);
      },
    });
  }
  if ($('prioritySelect').value) {
    chips.push({ label: `等级: ${getSelectedLabel('prioritySelect')}`, clear: () => { $('prioritySelect').value = ''; } });
  }
  if ($('issueIdsInput').value.trim()) {
    chips.push({ label: `编号: ${$('issueIdsInput').value.trim()}`, clear: () => { $('issueIdsInput').value = ''; } });
  }
  document.querySelectorAll('[data-cf-key]').forEach((el) => {
    const val = el.value.trim();
    if (val) {
      chips.push({ label: `${el.dataset.cfName || el.dataset.cfKey}: ${val}`, clear: () => { el.value = ''; } });
    }
  });
  if ($('createdFrom').value || $('createdTo').value) {
    chips.push({
      label: `日期: ${$('createdFrom').value || '*'} ~ ${$('createdTo').value || '*'}`,
      clear: () => {
        $('createdFrom').value = '';
        $('createdTo').value = '';
      },
    });
  }

  const bar = $('activeChipsBar');
  const list = $('activeChipsList');
  list.innerHTML = '';

  if (chips.length === 0) {
    bar.classList.add('hidden');
    return;
  }

  bar.classList.remove('hidden');
  chips.forEach((chip) => {
    const span = document.createElement('span');
    span.className = 'filter-chip';
    const text = document.createElement('span');
    text.textContent = chip.label;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-remove';
    btn.title = '移除此筛选条件';
    btn.textContent = '×';
    btn.addEventListener('click', () => {
      chip.clear();
      void applyFilters();
    });
    span.append(text, btn);
    list.appendChild(span);
  });
}

function resetAllFilters() {
  $('projectSelect').value = '';
  $('querySelect').value = '';
  $('statusSelect').value = '*';
  $('trackerSelect').value = '';
  $('prioritySelect').value = '';
  $('issueIdsInput').value = '';
  $('createdFrom').value = '';
  $('createdTo').value = '';
  renderScopedTrackerOptions();
  renderScopedFiltersAndOptions(false);
  if (state.activePresetId === '__auto__') {
    applySmartDefaultTitles();
  }
  void applyFilters();
}

async function loadDataPreview() {
  if (state.dataAbortController) {
    state.dataAbortController.abort();
  }
  const controller = new AbortController();
  state.dataAbortController = controller;
  const reqSeq = ++state.dataReqSeq;

  $('loadingIndicator').classList.remove('hidden');
  $('tableLoading').classList.remove('hidden');

  try {
    const { filter } = collectPayload();
    const res = await apiJson('/api/preview/issues', {
      method: 'POST',
      signal: controller.signal,
      body: JSON.stringify({
        filter,
        page: state.page,
        pageSize: state.pageSize,
      }),
    });

    if (reqSeq !== state.dataReqSeq) return;

    state.page = res.page || 1;
    state.totalPages = res.totalPages || 1;

    $('matchedBadge').textContent = `匹配 ${res.totalMatched} 条`;
    $('kpiMatched').textContent = String(res.totalMatched);
    $('kpiPreviewed').textContent = String(res.previewCount);
    $('kpiWithPhotos').textContent = String(res.issues.filter((i) => i.totalPhotos > 0).length);
    $('kpiTotalPhotos').textContent = String(res.issues.reduce((sum, i) => sum + (i.totalPhotos || 0), 0));

    if (res.totalMatched === 0 || res.previewCount === 0) {
      $('tableRangeInfo').textContent = `显示 0 条 / 共 ${res.totalMatched} 条`;
    } else if (state.pageSize === 'all') {
      $('tableRangeInfo').textContent = `显示全部 ${res.previewCount} 条 / 共 ${res.totalMatched} 条`;
    } else {
      const startIdx = (state.page - 1) * Number(state.pageSize) + 1;
      const endIdx = startIdx + res.previewCount - 1;
      $('tableRangeInfo').textContent = `显示第 ${startIdx}–${endIdx} 条 / 共 ${res.totalMatched} 条`;
    }
    $('pageIndicator').textContent = `${state.page} / ${state.totalPages}`;
    $('btnPrevPage').disabled = state.page <= 1;
    $('btnNextPage').disabled = state.page >= state.totalPages;

    const tbody = $('previewBody');
    window.TemplateDesigner?.setSampleIssue(res.issues[0] || null);
    if (res.issues.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty-cell">当前筛选条件下无匹配记录</td></tr>';
      return;
    }

    tbody.innerHTML = res.issues
      .map((item) => {
        const cfTags = (item.customFieldsDisplay || [])
          .map((cf) => `<span class="tag">${escapeHtml(cf.name)}: ${escapeHtml(cf.value)}</span>`)
          .join('');
        const photoTags = (item.photoSlots || [])
          .map((s) => `<span class="tag ${s.key === '__attachments' ? '' : 'tag-info'}">${escapeHtml(s.name)} (${s.count})</span>`)
          .join('') || '<span style="color:#94a3b8">无</span>';

        return `<tr>
          <td><strong>#${item.id}</strong></td>
          <td>${escapeHtml(item.project)}</td>
          <td>${escapeHtml(item.tracker)}</td>
          <td>${escapeHtml(item.status)}</td>
          <td>${escapeHtml(item.priority)}</td>
          <td>${escapeHtml(item.subject)}</td>
          <td>${cfTags || '-'}</td>
          <td>${photoTags}</td>
          <td>${escapeHtml(item.assignedTo || '-')}</td>
        </tr>`;
      })
      .join('');
  } catch (err) {
    if (err.name === 'AbortError') return;
    $('previewBody').innerHTML = `<tr><td colspan="9" class="empty-cell">查询失败: ${escapeHtml(err.message)}</td></tr>`;
  } finally {
    if (reqSeq === state.dataReqSeq) {
      $('loadingIndicator').classList.add('hidden');
      $('tableLoading').classList.add('hidden');
    }
  }
}

async function loadLayoutPreview() {
  if (state.layoutAbortController) {
    state.layoutAbortController.abort();
  }
  const controller = new AbortController();
  state.layoutAbortController = controller;
  const reqSeq = ++state.layoutReqSeq;

  $('layoutLoading').classList.remove('hidden');
  $('btnRefreshLayout').disabled = true;

  try {
    const payload = collectPayload();
    const rawLimit = $('layoutLimitSelect').value;
    const previewLimit = rawLimit === 'all' ? 'all' : Number(rawLimit || 20);

    const res = await fetch('/api/preview/html', {
      method: 'POST',
      signal: controller.signal,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, previewLimit }),
    });
    if (res.status === 401) {
      const err = await res.json().catch(() => ({}));
      showAuthGate(err.error || '登录会话已过期，请重新登录。', true);
      return;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error(err.error);
    }
    const html = await res.text();
    if (reqSeq !== state.layoutReqSeq) return;
    $('previewIframe').srcdoc = html;
    state.layoutDirty = false;
    state.layoutLoadedOnce = true;
  } catch (err) {
    if (err.name === 'AbortError') return;
    alert(`排版预览失败: ${err.message}`);
  } finally {
    if (reqSeq === state.layoutReqSeq) {
      $('layoutLoading').classList.add('hidden');
      $('btnRefreshLayout').disabled = false;
    }
  }
}

async function applyFilters() {
  if (state.debounceTimer) {
    clearTimeout(state.debounceTimer);
    state.debounceTimer = null;
  }
  state.page = 1;
  setDirty(false);
  renderActiveChips();
  syncSubtitleFieldUi();
  state.layoutDirty = true;

  const tasks = [loadDataPreview()];
  if (state.activeTab === 'layoutTab') {
    tasks.push(loadLayoutPreview());
  }
  await Promise.all(tasks);
}

// === Local Connections, Auth Gate & Session Management ===
function setSegmentedAuthType(prefix, authType) {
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

function renderConnectionsSelect() {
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

function buildConnectionBadges(c) {
  const authLabel = c.authType === 'apiKey' ? 'API Key' : `账号: ${c.username || '-'}`;
  const hasCred = hasConnectionCredentials(c);
  const statusTag = hasCred
    ? '<span class="tag tag-info">已就绪</span>'
    : '<span class="tag tag-warn">待输入密码/密钥</span>';
  const sessionTag = c.sessionOnly ? '<span class="tag">公用模式</span>' : '';
  return `${escapeHtml(c.url)} · ${escapeHtml(authLabel)} ${statusTag} ${sessionTag}`;
}

function renderGateSavedList() {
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

function populateGateForm(c = {}) {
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

function showGateFeedback(msg, isError) {
  const box = $('gateTestResult');
  if (!box) return;
  box.textContent = msg;
  box.className = `conn-test-result ${isError ? 'err' : 'ok'}`;
  box.classList.remove('hidden');
}

function populateConnectionForm(c = {}) {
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

function renderConnectionsModalList() {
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

function clearConnectionForm() {
  $('connOnboardingTip')?.classList.add('hidden');
  populateConnectionForm({ companyName: '', authType: 'basic' });
}

function deleteLocalConnection(id) {
  const next = state.connections.filter((c) => c.id !== id);
  if (next.length > 0 && !next.some((c) => c.isDefault)) {
    next[0].isDefault = true;
  }
  writeSessionSecret(id, null);
  saveLocalConnections(next);
}

function buildConnectionDraftFromPrefix(prefix) {
  const idInput = $(`${prefix}ConnIdInput`).value.trim();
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

function commitLocalConnection(record, prefixToSync = '') {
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
    const idEl = $(`${prefixToSync}ConnIdInput`);
    if (idEl) idEl.value = savedRecord.id;
  }
  renderGateSavedList();
  renderConnectionsModalList();
  renderConnectionsSelect();
  return savedRecord;
}

function buildAuthPayloadFromPrefix(prefix) {
  const idInput = $(`${prefix}ConnIdInput`).value.trim();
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

async function testAuthPayload(payload) {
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

async function enterWorkbenchFromSession(sessionSummary, activeConnId = '') {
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

async function loginWithConnection(conn, { silent = false, onSuccessSave } = {}) {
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

async function switchConnection(connectionId) {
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

async function logout() {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // Ignore network error during logout
  }
  showAuthGate('已安全退出登录。', false);
}

// === Preset Save / Delete / Import / Export (Local Storage + Built-in Read-only) ===
async function savePreset(asNew = false) {
  const isBuiltin = state.activePresetId.startsWith('builtin:');
  const existing = !asNew && state.activePresetId !== '__auto__' && !isBuiltin
    ? state.localPresets.find((p) => p.id === state.activePresetId)
    : null;

  const defaultName = $('titleZhInput').value.trim() || '我的工程报告方案';
  const name = existing ? existing.name : prompt('请输入新报告方案名称 / Preset Name:', defaultName);
  if (!name || !name.trim()) return;

  const { filter, options } = collectPayload();
  const id = existing?.id || `preset-${Date.now().toString(36)}`;
  const record = {
    id,
    name: name.trim(),
    redmineUrl: normalizeRedmineUrl(getActiveRedmineUrl()),
    projectId: filter.projectId,
    filter,
    options,
    updatedAt: new Date().toISOString(),
  };

  const all = loadAllLocalPresets();
  const idx = all.findIndex((p) => p.id === id);
  if (idx >= 0) all[idx] = record;
  else all.push(record);

  saveAllLocalPresets(all);
  refreshScopedLocalPresets();
  state.activePresetId = id;
  renderPresetsSelect();
}

function exportLocalPresetsJson() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    redmineUrl: getActiveRedmineUrl(),
    presets: state.localPresets,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `redmine-report-presets-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function importLocalPresetsFile(file) {
  if (!file) return;
  const text = await file.text();
  const parsed = JSON.parse(text);
  const incoming = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.presets) ? parsed.presets : [];
  if (incoming.length === 0) {
    alert('JSON 文件中未找到可导入的报告方案。');
    return;
  }

  const all = loadAllLocalPresets();
  const currentNormUrl = normalizeRedmineUrl(getActiveRedmineUrl());
  let importedCount = 0;
  for (const item of incoming) {
    if (!item || typeof item !== 'object' || !item.name) continue;
    const id = item.id || `preset-${Date.now().toString(36)}-${importedCount}`;
    const record = {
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
  refreshScopedLocalPresets();
  renderPresetsSelect();
  alert(`已成功导入 ${importedCount} 个报告方案到本地浏览器。`);
}

function bindEvents() {
  const filterBar = $('filterBar');

  // Auth Gate segmented toggle & form events
  $('gateAuthTypeSwitch')?.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setSegmentedAuthType('gate', btn.dataset.authType));
  });
  $('connAuthTypeSwitch')?.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setSegmentedAuthType('conn', btn.dataset.authType));
  });

  $('btnGateNewServer')?.addEventListener('click', () => {
    populateGateForm({ companyName: '', authType: 'basic', isDefault: state.connections.length === 0 });
  });

  $('btnGateTest')?.addEventListener('click', async () => {
    showGateFeedback('正在测试连接并校验 Manager 权限...', false);
    try {
      const payload = buildAuthPayloadFromPrefix('gate');
      const res = await testAuthPayload(payload);
      const roleTag = res.isAdmin ? 'Admin (全站)' : `Manager (${res.projectsCount} 个授权项目)`;
      showGateFeedback(
        `验证通过！账号: ${res.user?.login || 'OK'} · 角色: ${roleTag} · ${res.customFieldsCount} 个自定义字段`,
        false
      );
    } catch (err) {
      showGateFeedback(`连接或权限校验失败: ${err.message}`, true);
    }
  });

  $('gateLoginForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $('btnGateConnect');
    btn.disabled = true;
    try {
      const draft = buildConnectionDraftFromPrefix('gate');
      await loginWithConnection(draft, {
        silent: false,
        onSuccessSave: () => commitLocalConnection(draft, 'gate'),
      });
    } catch (err) {
      showGateFeedback(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  $('btnLogout')?.addEventListener('click', () => void logout());

  $('projectSelect').addEventListener('change', () => {
    renderScopedTrackerOptions();
    renderScopedFiltersAndOptions(true);
    if (state.activePresetId === '__auto__') {
      applySmartDefaultTitles();
    }
  });

  $('trackerSelect').addEventListener('change', () => {
    renderScopedFiltersAndOptions(true);
  });

  $('showAllFieldsToggle').addEventListener('change', () => {
    renderScopedFiltersAndOptions(true);
  });

  filterBar.addEventListener('change', (ev) => {
    const target = ev.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.id === 'autoRefreshToggle' || target.id === 'showAllFieldsToggle') return;
    if (target.matches('select, input[type="date"]')) {
      if ($('autoRefreshToggle').checked) {
        void applyFilters();
      } else {
        setDirty(true);
      }
    }
  });

  filterBar.addEventListener('input', (ev) => {
    const target = ev.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.matches('input[type="text"]')) {
      setDirty(true);
      if ($('autoRefreshToggle').checked) {
        if (state.debounceTimer) clearTimeout(state.debounceTimer);
        state.debounceTimer = setTimeout(() => {
          void applyFilters();
        }, 450);
      }
    }
  });

  filterBar.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target instanceof HTMLElement && ev.target.matches('input')) {
      ev.preventDefault();
      void applyFilters();
    }
  });

  $('btnApplyFilter').addEventListener('click', () => void applyFilters());
  $('btnResetFilter').addEventListener('click', resetAllFilters);
  $('btnClearAllChips').addEventListener('click', resetAllFilters);

  $('btnToggleAdvanced').addEventListener('click', () => {
    const row = $('advancedFilterRow');
    const collapsed = row.classList.toggle('hidden');
    $('btnToggleAdvanced').textContent = collapsed ? '展开自定义筛选' : '收起自定义筛选';
  });

  $('btnToggleConfig').addEventListener('click', () => {
    const wb = $('workbench');
    const collapsed = wb.classList.toggle('config-collapsed');
    $('btnToggleConfig').textContent = collapsed ? '展开配置栏 / Show Config' : '隐藏配置栏 / Hide Config';
  });

  $('btnRefreshLayout').addEventListener('click', () => {
    document.querySelector('.tab-btn[data-tab="layoutTab"]').click();
    if (!state.layoutDirty && state.layoutLoadedOnce) {
      void loadLayoutPreview();
    }
  });

  $('layoutLimitSelect').addEventListener('change', () => {
    state.layoutDirty = true;
    if (state.activeTab === 'layoutTab') {
      void loadLayoutPreview();
    } else {
      document.querySelector('.tab-btn[data-tab="layoutTab"]').click();
    }
  });

  $('pageSizeSelect').addEventListener('change', () => {
    const val = $('pageSizeSelect').value;
    state.pageSize = val === 'all' ? 'all' : Number(val || 50);
    state.page = 1;
    void loadDataPreview();
  });

  $('btnPrevPage').addEventListener('click', () => {
    if (state.page > 1) {
      state.page -= 1;
      void loadDataPreview();
    }
  });

  $('btnNextPage').addEventListener('click', () => {
    if (state.page < state.totalPages) {
      state.page += 1;
      void loadDataPreview();
    }
  });

  $('connectionSelect').addEventListener('change', (ev) => {
    void switchConnection(ev.target.value).catch((err) => {
      $('connectionStatus').textContent = `切换失败: ${err.message}`;
      alert(`切换服务器失败: ${err.message}`);
    });
  });

  $('presetSelect').addEventListener('change', (ev) => applyPreset(ev.target.value));
  $('excelTemplateSelect')?.addEventListener('change', () => syncExcelTemplateUi(true));
  $('subtitleFieldSelect')?.addEventListener('change', () => {
    syncSubtitleFieldUi();
    state.layoutDirty = true;
  });
  $('btnSigPresetDefault')?.addEventListener('click', () => {
    setCoverSignatureInputs(DEFAULT_COVER_SIGNATURES, true);
    state.layoutDirty = true;
  });
  $('btnSigPresetThreeParty')?.addEventListener('click', () => {
    setCoverSignatureInputs(['施工单位', '总承包商', '业主单位'], false);
    state.layoutDirty = true;
  });
  ['coverSig1Input', 'coverSig2Input', 'coverSig3Input', 'coverSignAutoFillFirst'].forEach((id) => {
    $(id)?.addEventListener(id === 'coverSignAutoFillFirst' ? 'change' : 'input', () => {
      state.layoutDirty = true;
    });
  });
  $('btnSavePreset').addEventListener('click', () => void savePreset(false));
  $('btnSaveAsPreset').addEventListener('click', () => void savePreset(true));
  $('btnDeletePreset').addEventListener('click', () => {
    if (state.activePresetId === '__auto__' || state.activePresetId.startsWith('builtin:')) return;
    const all = loadAllLocalPresets().filter((p) => p.id !== state.activePresetId);
    saveAllLocalPresets(all);
    refreshScopedLocalPresets();
    applyPreset('__auto__');
    renderPresetsSelect();
  });
  $('btnExportPresets')?.addEventListener('click', exportLocalPresetsJson);
  $('btnImportPresets')?.addEventListener('click', () => $('presetImportFile')?.click());
  $('presetImportFile')?.addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    try {
      await importLocalPresetsFile(file);
    } catch (err) {
      alert(`导入失败: ${err.message}`);
    }
  });

  // Modal events
  $('btnManageConnections').addEventListener('click', () => {
    $('connOnboardingTip')?.classList.add('hidden');
    renderConnectionsModalList();
    const active = state.connections.find((c) => c.id === state.activeConnectionId);
    if (active) populateConnectionForm(active);
    $('connectionModal').classList.remove('hidden');
  });
  $('btnCloseConnModal').addEventListener('click', () => {
    $('connOnboardingTip')?.classList.add('hidden');
    $('connectionModal').classList.add('hidden');
  });
  $('btnNewConn').addEventListener('click', clearConnectionForm);

  $('btnTestConn').addEventListener('click', async () => {
    const box = $('connTestResult');
    box.className = 'conn-test-result';
    box.textContent = '正在测试连接与 Manager 权限...';
    box.classList.remove('hidden');
    try {
      const payload = buildAuthPayloadFromPrefix('conn');
      const res = await testAuthPayload(payload);
      const roleTag = res.isAdmin ? 'Admin (全站)' : `Manager (${res.projectsCount} 个授权项目)`;
      box.className = 'conn-test-result ok';
      box.textContent = `连接成功！账号: ${res.user?.login || 'OK'} · 角色: ${roleTag} · ${res.customFieldsCount} 个自定义字段`;
    } catch (err) {
      box.className = 'conn-test-result err';
      box.textContent = `连接失败: ${err.message}`;
    }
  });

  $('connectionForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const box = $('connTestResult');
    try {
      const draft = buildConnectionDraftFromPrefix('conn');
      await loginWithConnection(draft, {
        silent: false,
        onSuccessSave: () => commitLocalConnection(draft, 'conn'),
      });
      $('connOnboardingTip')?.classList.add('hidden');
      $('connectionModal').classList.add('hidden');
    } catch (err) {
      box.className = 'conn-test-result err';
      box.textContent = err.message;
      box.classList.remove('hidden');
    }
  });

  $('btnGenerate').addEventListener('click', generateReport);
  $('btnGenerateTop').addEventListener('click', generateReport);
}

function setGenerateButtonsDisabled(disabled) {
  $('btnGenerate').disabled = disabled;
  $('btnGenerateTop').disabled = disabled;
}

async function generateReport() {
  setGenerateButtonsDisabled(true);
  const bar = $('exportStatusBar');
  bar.classList.remove('hidden');
  $('downloadLinks').innerHTML = '';
  $('progressFill').style.width = '5%';
  $('progressPct').textContent = '5%';

  const startedAt = Date.now();
  let lastMessage = '正在创建导出任务...';
  let settled = false;
  let pollTimer = null;
  let elapsedTimer = null;
  let consecutivePollErrors = 0;

  const formatElapsed = () => `${Math.max(0, Math.floor((Date.now() - startedAt) / 1000))}s`;

  const updateProgressText = () => {
    $('progressText').textContent = settled
      ? lastMessage
      : `${lastMessage}（已用时 ${formatElapsed()}）`;
  };
  updateProgressText();

  const renderProgress = (ev) => {
    if (!ev) return;
    if (typeof ev.percent === 'number') {
      const pct = Math.max(0, Math.min(100, ev.percent));
      $('progressFill').style.width = `${pct}%`;
      $('progressPct').textContent = `${pct}%`;
    }
    if (ev.message) {
      lastMessage = ev.message;
      updateProgressText();
    }
  };

  const renderDownloadLinks = (job) => {
    const parts = [];
    if (job.zipFile) {
      parts.push(
        `<a class="dl-pill" href="${job.zipFile.downloadUrl}">打包下载全部 (${escapeHtml(job.zipFile.filename)} · ${formatKb(job.zipFile.sizeBytes)})</a>`
      );
    }
    for (const f of job.files || []) {
      parts.push(
        `<a class="dl-pill" href="${f.downloadUrl}">下载 ${f.format.toUpperCase()} (${escapeHtml(f.filename)} · ${formatKb(f.sizeBytes)})</a>`
      );
    }
    if (Array.isArray(job.warnings) && job.warnings.length > 0) {
      const warnLines = job.warnings
        .map((w) => `<li><strong>${escapeHtml((w.format || '').toUpperCase())}</strong> (${escapeHtml(w.filename || '')}): ${escapeHtml(w.error || '未知错误')}</li>`)
        .join('');
      parts.push(
        `<div class="export-warning-box"><strong>部分格式渲染失败（已保留其余文件下载）：</strong><ul>${warnLines}</ul></div>`
      );
    }
    $('downloadLinks').innerHTML = parts.join('');
  };

  const stopTimers = () => {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (elapsedTimer) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  };

  const finishJob = (job) => {
    if (settled) return;
    settled = true;
    stopTimers();
    setGenerateButtonsDisabled(false);

    if (job.status === 'done') {
      const lastDone = Array.isArray(job.events)
        ? [...job.events].reverse().find((ev) => ev.stage === 'done')
        : null;
      lastMessage = `${lastDone?.message || `报告生成完成！共输出 ${(job.files || []).length} 个文件。`}（总耗时 ${formatElapsed()}）`;
      $('progressFill').style.width = '100%';
      $('progressPct').textContent = '100%';
      updateProgressText();
      renderDownloadLinks(job);
    } else if (job.status === 'error') {
      lastMessage = `错误: ${job.error || '报告生成失败'}（耗时 ${formatElapsed()}）`;
      updateProgressText();
    }
  };

  const pollOnce = async (jobId) => {
    if (settled) return;
    pollTimer = null;
    try {
      const job = await apiJson(`/api/reports/jobs/${jobId}`);
      consecutivePollErrors = 0;
      if (Array.isArray(job.events) && job.events.length > 0) {
        renderProgress(job.events[job.events.length - 1]);
      }
      if (job.status === 'done' || job.status === 'error') {
        finishJob(job);
        return;
      }
      if (!settled) {
        pollTimer = setTimeout(() => void pollOnce(jobId), 1200);
      }
    } catch (err) {
      consecutivePollErrors += 1;
      if (consecutivePollErrors >= 10) {
        settled = true;
        stopTimers();
        setGenerateButtonsDisabled(false);
        lastMessage = `连接已中断，无法获取任务状态: ${err.message}`;
        updateProgressText();
        return;
      }
      if (!settled) {
        pollTimer = setTimeout(() => void pollOnce(jobId), 2000);
      }
    }
  };

  try {
    const payload = collectPayload();
    const { jobId } = await apiJson('/api/reports/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    elapsedTimer = setInterval(() => {
      if (!settled) updateProgressText();
    }, 1000);
    await pollOnce(jobId);
  } catch (err) {
    settled = true;
    stopTimers();
    lastMessage = `错误: ${err.message}`;
    updateProgressText();
    setGenerateButtonsDisabled(false);
  }
}

function formatKb(bytes) {
  return bytes > 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function bootstrap() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  window.TemplateDesigner?.init({
    onLayoutChange: () => {
      state.layoutDirty = true;
    },
    onSavePreset: () => {
      void savePreset(false);
    },
    onPreviewLayout: () => {
      state.layoutDirty = true;
      document.querySelector('.tab-btn[data-tab="layoutTab"]').click();
    },
  });
  initTabs();
  bindEvents();

  state.connections = loadLocalConnections();
  renderGateSavedList();
  renderConnectionsModalList();
  renderConnectionsSelect();
  populateGateForm({ companyName: '', authType: 'basic', isDefault: state.connections.length === 0 });

  const statusRes = await fetch('/api/auth/status', { credentials: 'same-origin' })
    .then((r) => r.json())
    .catch(() => ({ authenticated: false }));

  if (statusRes.authenticated && statusRes.session) {
    await enterWorkbenchFromSession(statusRes.session);
    return;
  }

  const defConn = state.connections.find((c) => c.isDefault) || state.connections[0];
  if (defConn && hasConnectionCredentials(defConn)) {
    await loginWithConnection(defConn, { silent: true });
    return;
  }

  if (defConn) {
    populateGateForm(defConn);
  }
  showAuthGate();
}

bootstrap().catch((err) => {
  showAuthGate(`初始化失败: ${err.message}`, true);
});
