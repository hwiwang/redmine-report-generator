import { state, $, setDirty } from './js/state.js';
import { setUnauthorizedHandler } from './js/api.js';
import {
  loadLocalConnections,
  hasConnectionCredentials,
  loadAllLocalPresets,
  saveAllLocalPresets,
  refreshScopedLocalPresets,
} from './js/storage.js';
import {
  renderScopedTrackerOptions,
  renderScopedFiltersAndOptions,
  applySmartDefaultTitles,
  syncExcelTemplateUi,
  syncSubtitleFieldUi,
  setCoverSignatureInputs,
} from './js/metadata.js';
import {
  initTabs,
  openReportPreview,
  updateAdvancedToggleLabel,
  resetAllFilters,
  loadDataPreview,
  loadLayoutPreview,
  applyFilters,
} from './js/preview.js';
import {
  renderPresetsSelect,
  applyPreset,
  savePreset,
  exportLocalPresetsJson,
  importLocalPresetsFile,
} from './js/presets.js';
import { generateReport, openExportModal, closeExportModal } from './js/export.js';
import {
  showAuthGate,
  setSegmentedAuthType,
  renderConnectionsSelect,
  renderGateSavedList,
  populateGateForm,
  showGateFeedback,
  populateConnectionForm,
  renderConnectionsModalList,
  clearConnectionForm,
  buildConnectionDraftFromPrefix,
  commitLocalConnection,
  buildAuthPayloadFromPrefix,
  testAuthPayload,
  enterWorkbenchFromSession,
  loginWithConnection,
  switchConnection,
  logout,
} from './js/auth.js';

setUnauthorizedHandler(showAuthGate);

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
    row.classList.toggle('hidden');
    updateAdvancedToggleLabel();
  });

  $('btnToggleConfig').addEventListener('click', () => {
    const wb = $('workbench');
    const collapsed = wb.classList.toggle('config-collapsed');
    $('btnToggleConfig').textContent = collapsed ? '展开配置栏' : '隐藏配置栏';
  });

  $('btnCloseExportBar')?.addEventListener('click', () => closeExportModal(true));
  $('btnCloseExportFooter')?.addEventListener('click', () => closeExportModal(true));
  $('exportFloatingPill')?.addEventListener('click', () => openExportModal());
  $('exportModal')?.addEventListener('click', (ev) => {
    if (ev.target === $('exportModal')) {
      closeExportModal(false);
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      closeExportModal(false);
    }
  });

  $('btnRefreshData')?.addEventListener('click', () => {
    void loadDataPreview();
  });

  $('btnRefreshLayout')?.addEventListener('click', () => {
    void loadLayoutPreview();
  });

  $('layoutLimitSelect')?.addEventListener('change', () => {
    state.layoutDirty = true;
    void loadLayoutPreview();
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

  $('btnGenerateTop')?.addEventListener('click', generateReport);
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
      openReportPreview(true);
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
