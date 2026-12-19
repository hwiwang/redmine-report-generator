export const DEFAULT_COVER_SIGNATURES = ['编制 / Prepared By', '审核 / Reviewed By', '批准 / Approved By'];
export const STORAGE_KEYS = {
  connections: 'rrs_connections_v2',
  sessionSecrets: 'rrs_session_secrets_v1',
  presets: 'rrs_presets_v1',
};

export const state = {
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
  reportSubMode: 'preview',
  sidebarCollapsedBeforeDesigner: false,
  layoutDirty: true,
  layoutLoadedOnce: false,
  dataAbortController: null,
  layoutAbortController: null,
  dataReqSeq: 0,
  layoutReqSeq: 0,
  debounceTimer: null,
  exportRetryTimer: null,
  page: 1,
  pageSize: 50,
  totalPages: 1,
  gateAuthType: 'basic',
  connAuthType: 'basic',
};

export const $ = (id) => document.getElementById(id);


export function normalizeRedmineUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '').toLowerCase();
}

export function getActiveRedmineUrl() {
  return state.session?.redmineUrl || state.connections.find((c) => c.id === state.activeConnectionId)?.url || '';
}


export function setDirty(isDirty) {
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


export function getSelectedLabel(selectId) {
  const sel = $(selectId);
  const opt = sel.options[sel.selectedIndex];
  return opt ? opt.textContent : sel.value;
}


export function formatKb(bytes) {
  return bytes > 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`;
}

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

