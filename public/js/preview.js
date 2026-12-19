import { state, $, setDirty, getSelectedLabel, escapeHtml } from './state.js';
import { apiJson, notifyUnauthorized } from './api.js';
import {
  renderScopedTrackerOptions,
  renderScopedFiltersAndOptions,
  applySmartDefaultTitles,
  syncSubtitleFieldUi,
  collectPayload,
} from './metadata.js';

export function updateAdvancedToggleLabel() {
  const row = $('advancedFilterRow');
  const btn = $('btnToggleAdvanced');
  if (!row || !btn) return;

  let activeCount = 0;
  document.querySelectorAll('[data-cf-key]').forEach((el) => {
    if (el.value && el.value.trim()) activeCount += 1;
  });
  if ($('createdFrom')?.value || $('createdTo')?.value) {
    activeCount += 1;
  }

  const collapsed = row.classList.contains('hidden');
  const suffix = activeCount > 0 ? ` (${activeCount})` : '';
  btn.textContent = collapsed ? `高级筛选${suffix}` : `收起高级筛选${suffix}`;
}

function syncSidebarForCurrentView(wasDesigner, isDesigner) {
  const wb = $('workbench');
  if (!wb) return;
  if (isDesigner && !wasDesigner) {
    state.sidebarCollapsedBeforeDesigner = wb.classList.contains('config-collapsed');
    wb.classList.add('config-collapsed');
  } else if (!isDesigner && wasDesigner) {
    if (!state.sidebarCollapsedBeforeDesigner) {
      wb.classList.remove('config-collapsed');
    }
  }
  const toggleBtn = $('btnToggleConfig');
  if (toggleBtn) {
    toggleBtn.textContent = wb.classList.contains('config-collapsed') ? '展开配置栏' : '隐藏配置栏';
  }
}

export function switchReportSubMode(mode, { forceRefresh = false } = {}) {
  const nextMode = mode === 'designer' ? 'designer' : 'preview';
  const wasDesigner = state.activeTab === 'reportTab' && state.reportSubMode === 'designer';
  state.reportSubMode = nextMode;
  const isDesigner = state.activeTab === 'reportTab' && state.reportSubMode === 'designer';

  document.querySelectorAll('.report-subtab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.reportMode === nextMode);
  });

  $('reportPreviewPane')?.classList.toggle('hidden', nextMode !== 'preview');
  $('reportDesignerPane')?.classList.toggle('hidden', nextMode !== 'designer');
  $('reportPreviewControls')?.classList.toggle('hidden', nextMode !== 'preview');

  syncSidebarForCurrentView(wasDesigner, isDesigner);

  const metaEl = $('layoutPreviewMeta');
  if (metaEl) {
    const showMeta = state.activeTab === 'reportTab' && nextMode === 'preview' && metaEl.textContent.trim();
    metaEl.classList.toggle('hidden', !showMeta);
  }

  if (state.activeTab === 'reportTab' && nextMode === 'preview' && (forceRefresh || state.layoutDirty || !state.layoutLoadedOnce)) {
    void loadLayoutPreview();
  }
}

export function openReportPreview(forceRefresh = false) {
  const wasDesigner = state.activeTab === 'reportTab' && state.reportSubMode === 'designer';
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === 'reportTab');
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === 'reportTab');
  });
  state.activeTab = 'reportTab';
  if (wasDesigner) {
    syncSidebarForCurrentView(true, false);
  }
  switchReportSubMode('preview', { forceRefresh });
}

export function initTabs() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;
      const wasDesigner = state.activeTab === 'reportTab' && state.reportSubMode === 'designer';
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(targetTab).classList.add('active');
      state.activeTab = targetTab;

      const isDesigner = targetTab === 'reportTab' && state.reportSubMode === 'designer';
      syncSidebarForCurrentView(wasDesigner, isDesigner);

      const metaEl = $('layoutPreviewMeta');
      if (metaEl) {
        const showMeta = targetTab === 'reportTab' && state.reportSubMode === 'preview' && metaEl.textContent.trim();
        metaEl.classList.toggle('hidden', !showMeta);
      }

      if (targetTab === 'reportTab' && state.reportSubMode === 'preview' && (state.layoutDirty || !state.layoutLoadedOnce)) {
        void loadLayoutPreview();
      }
    });
  });

  document.querySelectorAll('.report-subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchReportSubMode(btn.dataset.reportMode || 'preview');
    });
  });
}


export function renderActiveChips() {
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

  updateAdvancedToggleLabel();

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

export function resetAllFilters() {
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

export async function loadDataPreview() {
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

export async function loadLayoutPreview() {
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
      notifyUnauthorized(err.error || '登录会话已过期，请重新登录。', true);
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

    const metaEl = $('layoutPreviewMeta');
    if (metaEl) {
      const total = Number(res.headers.get('X-Preview-Total'));
      const shown = Number(res.headers.get('X-Preview-Shown'));
      if (Number.isFinite(total) && Number.isFinite(shown)) {
        metaEl.textContent =
          shown < total
            ? `统计按全部 ${total} 条 · 明细预览前 ${shown} 条`
            : `已加载全部 ${total} 条`;
        if (state.activeTab === 'reportTab' && state.reportSubMode === 'preview') {
          metaEl.classList.remove('hidden');
        }
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    alert(`排版预览失败: ${err.message}`);
  } finally {
    if (reqSeq === state.layoutReqSeq) {
      $('layoutLoading').classList.add('hidden');
      if ($('btnRefreshLayout')) $('btnRefreshLayout').disabled = false;
    }
  }
}

export async function applyFilters() {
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
  if (state.activeTab === 'reportTab' && state.reportSubMode === 'preview') {
    tasks.push(loadLayoutPreview());
  }
  await Promise.all(tasks);
}

// === Local Connections, Auth Gate & Session Management ===
