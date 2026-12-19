import { state, $, normalizeRedmineUrl, getActiveRedmineUrl } from './state.js';
import { loadAllLocalPresets, saveAllLocalPresets, refreshScopedLocalPresets } from './storage.js';
import {
  renderScopedTrackerOptions,
  renderScopedFiltersAndOptions,
  renderColumnsSelector,
  applySmartDefaultTitles,
  syncExcelTemplateUi,
  syncSubtitleFieldUi,
  setCoverSignatureInputs,
  collectPayload,
} from './metadata.js';
import { applyFilters } from './preview.js';

export function renderPresetsSelect() {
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


export function applyPreset(presetId) {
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


export async function savePreset(asNew = false) {
  const isBuiltin = state.activePresetId.startsWith('builtin:');
  const existing = !asNew && state.activePresetId !== '__auto__' && !isBuiltin
    ? state.localPresets.find((p) => p.id === state.activePresetId)
    : null;

  const defaultName = $('titleZhInput').value.trim() || '我的工程报告方案';
  const name = existing ? existing.name : prompt('请输入新报告方案名称:', defaultName);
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

export function exportLocalPresetsJson() {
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

export async function importLocalPresetsFile(file) {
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

