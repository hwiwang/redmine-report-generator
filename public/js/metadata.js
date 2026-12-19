import { DEFAULT_COVER_SIGNATURES, state, $, getSelectedLabel } from './state.js';
import { apiJson } from './api.js';

export function getScopedCustomFields() {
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

export function renderScopedTrackerOptions() {
  const meta = state.metadata;
  if (!meta) return;
  const prevTracker = $('trackerSelect').value;
  const projectSlug = $('projectSelect').value;
  const proj = projectSlug
    ? meta.projects.find((p) => p.identifier === projectSlug || String(p.id) === projectSlug)
    : null;

  const trackers = proj && Array.isArray(proj.trackers) && proj.trackers.length > 0 ? proj.trackers : meta.trackers;
  const tSel = $('trackerSelect');
  tSel.innerHTML = '<option value="">全部</option>';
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

export function renderScopedFiltersAndOptions(preserveFilterValues = true) {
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
        allOpt.textContent = '全部';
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
    <option value="none">不分组</option>
    <option value="project">项目</option>
    <option value="tracker">类型</option>
    <option value="status">状态</option>
    <option value="priority">优先级</option>
    <option value="assignedTo">责任人</option>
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
    subSel.innerHTML = '<option value="">手动输入</option>';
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
      { value: 'project', label: '项目', reportLabel: '项目 / Project' },
      { value: 'tracker', label: '类型', reportLabel: '类型 / Tracker' },
      { value: 'assignedTo', label: '责任人', reportLabel: '责任人 / Assignee' },
    ].forEach((std) => {
      const opt = document.createElement('option');
      opt.value = std.value;
      opt.textContent = `字段：${std.label} (自动提取)`;
      opt.dataset.fieldLabel = std.reportLabel;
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
    { key: '__attachments', label: '其他附件图' },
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

export function buildAutoColumns(nonAttCfs) {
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

export function renderColumnsSelector() {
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

export function applySmartDefaultTitles() {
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

export function renderExcelTemplatesSelect() {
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

export function syncExcelTemplateUi(applyDefaultTitle = false) {
  const sel = $('excelTemplateSelect');
  if (!sel) return;
  const tpl = state.excelTemplates.find((t) => t.id === sel.value);
  const unitField = $('unitProjectField');
  if (unitField) {
    unitField.classList.toggle('hidden', !tpl?.supportsUnitProject);
  }
  const isFixedTemplate = Boolean(sel.value && sel.value !== 'default');
  const colBox = $('excelColumnsBox');
  if (colBox) {
    colBox.classList.toggle('is-fixed-template', isFixedTemplate);
    if (isFixedTemplate) colBox.removeAttribute('open');
  }
  const fixedHint = $('excelColumnsFixedHint');
  if (fixedHint) {
    fixedHint.classList.toggle('hidden', !isFixedTemplate);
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

export async function loadExcelTemplatesList() {
  try {
    const res = await apiJson('/api/excel-templates');
    state.excelTemplates = Array.isArray(res.templates) ? res.templates : [];
  } catch {
    state.excelTemplates = [];
  }
  renderExcelTemplatesSelect();
}

export async function loadBuiltinProfilesList() {
  try {
    const res = await apiJson('/api/profiles');
    state.builtinProfiles = Array.isArray(res.profiles) ? res.profiles : [];
  } catch {
    state.builtinProfiles = [];
  }
}

export function populateMetadata(meta) {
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
      ? '全部项目'
      : `全部已授权项目 (${meta.projects.length})`;
    projSel.appendChild(allOpt);
    meta.projects.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.identifier || String(p.id);
      opt.textContent = `${p.name} (${p.identifier})`;
      projSel.appendChild(opt);
    });
  }

  const qSel = $('querySelect');
  qSel.innerHTML = '<option value="">不使用</option>';
  meta.queries.forEach((q) => {
    const opt = document.createElement('option');
    opt.value = String(q.id);
    opt.textContent = `#${q.id} ${q.name}`;
    qSel.appendChild(opt);
  });

  const sSel = $('statusSelect');
  sSel.innerHTML = `
    <option value="*">全部状态</option>
    <option value="open">未关闭</option>
    <option value="closed">已关闭</option>
  `;
  meta.statuses.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = String(s.id);
    opt.textContent = s.name;
    sSel.appendChild(opt);
  });

  const pSel = $('prioritySelect');
  pSel.innerHTML = '<option value="">全部</option>';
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


export function syncSubtitleFieldUi() {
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

export function setCoverSignatureInputs(signatures, autoFillFirst = true) {
  const sigs = Array.isArray(signatures) ? signatures : [];
  if ($('coverSig1Input')) $('coverSig1Input').value = sigs[0]?.trim() || DEFAULT_COVER_SIGNATURES[0];
  if ($('coverSig2Input')) $('coverSig2Input').value = sigs[1]?.trim() || DEFAULT_COVER_SIGNATURES[1];
  if ($('coverSig3Input')) $('coverSig3Input').value = sigs[2]?.trim() || DEFAULT_COVER_SIGNATURES[2];
  if ($('coverSignAutoFillFirst')) $('coverSignAutoFillFirst').checked = autoFillFirst !== false;
}


export function collectPayload() {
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

