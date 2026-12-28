import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  LogOut,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { AppToaster, Button, PromptDialog, notify } from '@/components/ui';
import { AuthGate } from '@/features/auth/AuthGate';
import { ConnectionManagerModal } from '@/features/auth/ConnectionManagerModal';
import { ExcelSettingsBar } from '@/features/data-table/ExcelSettingsBar';
import { IssuesPreviewTable } from '@/features/data-table/IssuesPreviewTable';
import { KpiStrip } from '@/features/data-table/KpiStrip';
import { TemplateDesigner } from '@/features/designer/TemplateDesigner';
import { ExportModal, type ExportJobState } from '@/features/export/ExportModal';
import { FilterBar } from '@/features/filters/FilterBar';
import { LayoutPreviewPane } from '@/features/report-preview/LayoutPreviewPane';
import { ConfigSidebar } from '@/features/sidebar/ConfigSidebar';
import {
  apiJson,
  fetchAuthStatus,
  fetchPreviewHtml,
  loginAuthPayload,
  logoutSession,
  setUnauthorizedHandler,
  type ApiError,
} from '@/lib/api';
import { cn } from '@/lib/cn';
import { buildStarterLayout } from '@/lib/designer-model';
import {
  buildAutoColumns,
  collectReportPayload,
  getScopedCustomFields,
  getScopedTrackers,
} from '@/lib/payload';
import {
  commitLocalConnection,
  getScopedLocalPresets,
  hasConnectionCredentials,
  importLocalPresetsFromJson,
  loadAllLocalPresets,
  loadLocalConnections,
  normalizeRedmineUrl,
  removeLocalConnection,
  saveAllLocalPresets,
} from '@/lib/storage';
import {
  DEFAULT_COVER_SIGNATURES,
  type BuiltinProfile,
  type ColumnConfig,
  type ExcelTemplateInfo,
  type FilterFormState,
  type KeyLabelItem,
  type LayoutLimitOption,
  type LocalPreset,
  type PageSizeOption,
  type PreviewIssue,
  type PreviewIssuesResponse,
  type RedmineConnection,
  type RedmineMetadata,
  type ReportJobResponse,
  type SessionSummary,
  type TemplateLayout,
  type WorkbenchOptionsState,
} from '@/lib/types';

const INITIAL_FILTERS: FilterFormState = {
  projectId: '',
  queryId: '',
  statusId: '*',
  trackerId: '',
  priorityId: '',
  issueIdsRaw: '',
  createdFrom: '',
  createdTo: '',
  customFieldFilters: {},
};

const INITIAL_OPTIONS: WorkbenchOptionsState = {
  titleZh: '工程问题报告',
  titleEn: 'Engineering Report',
  subtitle: '台账明细、自定义属性及现场图文闭环报告 / Register, Custom Fields & Photo Closure Report',
  subtitleField: '',
  groupBy: 'none',
  splitByGroup: false,
  includeJournals: false,
  formats: ['xlsx', 'docx', 'pdf'],
  excelTemplate: 'default',
  unitProjectName: '',
  coverSignatures: [...DEFAULT_COVER_SIGNATURES],
  coverSignAutoFillFirst: true,
};

const INITIAL_EXPORT_JOB: ExportJobState = {
  open: false,
  minimized: false,
  mode: 'idle',
  percent: 0,
  message: '准备中...',
  elapsedSec: 0,
  retryRemainingSec: 0,
  files: [],
  warnings: [],
};

export function App() {
  // Auth & connections
  const [booting, setBooting] = useState(true);
  const [connections, setConnections] = useState<RedmineConnection[]>(() => loadLocalConnections());
  const [activeConnectionId, setActiveConnectionId] = useState('');
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [gateNotice, setGateNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const [gateSeedConn, setGateSeedConn] = useState<RedmineConnection | null>(null);

  // Modals
  const [connModalOpen, setConnModalOpen] = useState(false);
  const [connModalTarget, setConnModalTarget] = useState<RedmineConnection | null>(null);
  const [connModalOnboarding, setConnModalOnboarding] = useState(false);
  const [designerSavePromptOpen, setDesignerSavePromptOpen] = useState(false);

  // Server metadata & catalogs
  const [metadata, setMetadata] = useState<RedmineMetadata | null>(null);
  const [excelTemplates, setExcelTemplates] = useState<ExcelTemplateInfo[]>([]);
  const [builtinProfiles, setBuiltinProfiles] = useState<BuiltinProfile[]>([]);
  const [localPresets, setLocalPresets] = useState<LocalPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState('__auto__');

  // Workbench UI navigation
  const [activeTab, setActiveTab] = useState<'dataTab' | 'reportTab'>('dataTab');
  const [reportSubMode, setReportSubMode] = useState<'preview' | 'designer'>('preview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const sidebarBeforeDesignerRef = useRef(false);

  // Filter & table state
  const [filters, setFilters] = useState<FilterFormState>(INITIAL_FILTERS);
  const [showAllFields, setShowAllFields] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [dirty, setDirty] = useState(false);

  const [issues, setIssues] = useState<PreviewIssue[]>([]);
  const [totalMatched, setTotalMatched] = useState<number | null>(null);
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(50);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [selectedIssueIds, setSelectedIssueIds] = useState<number[]>([]);

  // Options, columns, media slots, stats
  const [options, setOptions] = useState<WorkbenchOptionsState>(INITIAL_OPTIONS);
  const [columns, setColumns] = useState<ColumnConfig[]>([]);
  const [selectedMediaSlotKeys, setSelectedMediaSlotKeys] = useState<string[] | null>(null);
  const [selectedStatDimKeys, setSelectedStatDimKeys] = useState<string[]>([]);
  const lastAutoTitleZhRef = useRef('');

  // Layout preview & designer
  const [layoutLimit, setLayoutLimit] = useState<LayoutLimitOption>(20);
  const [layoutHtml, setLayoutHtml] = useState('');
  const [layoutMetaText, setLayoutMetaText] = useState('');
  const [layoutLoading, setLayoutLoading] = useState(false);
  const [layoutDirty, setLayoutDirty] = useState(true);
  const [layoutLoadedOnce, setLayoutLoadedOnce] = useState(false);

  const [designerEnabled, setDesignerEnabled] = useState(false);
  const [designerCustomized, setDesignerCustomized] = useState(false);
  const [designerLayout, setDesignerLayout] = useState<TemplateLayout>(() =>
    buildStarterLayout('standard', [])
  );

  // Export job state
  const [exportJob, setExportJob] = useState<ExportJobState>(INITIAL_EXPORT_JOB);
  const exportTimersRef = useRef<{
    poll: ReturnType<typeof setTimeout> | null;
    elapsed: ReturnType<typeof setInterval> | null;
    retry: ReturnType<typeof setInterval> | null;
    lastOverrideIds?: number[];
  }>({ poll: null, elapsed: null, retry: null });

  // Abort controllers & debounce
  const dataAbortRef = useRef<AbortController | null>(null);
  const layoutAbortRef = useRef<AbortController | null>(null);
  const dataReqSeqRef = useRef(0);
  const layoutReqSeqRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeRedmineUrl = useMemo(() => {
    return (
      session?.redmineUrl ||
      connections.find((c) => c.id === activeConnectionId)?.url ||
      ''
    );
  }, [session, connections, activeConnectionId]);

  const isAdmin = Boolean(metadata?.authContext?.isAdmin || metadata?.user?.admin || session?.isAdmin);

  const scopedTrackers = useMemo(
    () => getScopedTrackers(metadata, filters.projectId),
    [metadata, filters.projectId]
  );

  const scopedCustomFields = useMemo(
    () => getScopedCustomFields(metadata, filters.projectId, filters.trackerId, showAllFields),
    [metadata, filters.projectId, filters.trackerId, showAllFields]
  );

  const nonAttCustomFields = useMemo(
    () => scopedCustomFields.filter((cf) => cf.field_format !== 'attachment'),
    [scopedCustomFields]
  );

  const availableMediaSlots = useMemo<KeyLabelItem[]>(() => {
    const attCfs = scopedCustomFields.filter((cf) => cf.field_format === 'attachment');
    return [
      ...attCfs.map((cf) => ({ key: `cf_${cf.id}`, label: cf.name })),
      { key: '__attachments', label: '其他附件图' },
    ];
  }, [scopedCustomFields]);

  const availableStatDims = useMemo<KeyLabelItem[]>(() => {
    return nonAttCustomFields
      .filter((cf) => cf.field_format === 'list' || cf.field_format === 'enumeration')
      .map((cf) => ({ key: `cf_${cf.id}`, label: cf.name }));
  }, [nonAttCustomFields]);

  // Sync auto columns & default stat dims & starter layout when scoped custom fields change in auto mode
  useEffect(() => {
    if (!metadata) return;
    if (activePresetId === '__auto__') {
      setColumns(buildAutoColumns(nonAttCustomFields, filters.projectId));
      if (!designerCustomized) {
        setDesignerLayout(buildStarterLayout('standard', scopedCustomFields));
      }
    }
    setSelectedStatDimKeys((prev) => {
      if (prev.length > 0) return prev;
      return availableStatDims.slice(0, 2).map((d) => d.key);
    });
  }, [
    metadata,
    activePresetId,
    nonAttCustomFields,
    scopedCustomFields,
    filters.projectId,
    designerCustomized,
    availableStatDims,
  ]);

  const clearExportTimers = useCallback(() => {
    if (exportTimersRef.current.poll) {
      clearTimeout(exportTimersRef.current.poll);
      exportTimersRef.current.poll = null;
    }
    if (exportTimersRef.current.elapsed) {
      clearInterval(exportTimersRef.current.elapsed);
      exportTimersRef.current.elapsed = null;
    }
    if (exportTimersRef.current.retry) {
      clearInterval(exportTimersRef.current.retry);
      exportTimersRef.current.retry = null;
    }
  }, []);

  const resetToAuthGate = useCallback(
    (noticeText = '', isError = false) => {
      dataAbortRef.current?.abort();
      layoutAbortRef.current?.abort();
      clearExportTimers();
      setSession(null);
      setMetadata(null);
      setIssues([]);
      setTotalMatched(null);
      setPreviewCount(null);
      setLayoutHtml('');
      setSelectedIssueIds([]);
      setConnModalOpen(false);
      setExportJob(INITIAL_EXPORT_JOB);
      setGateNotice(noticeText ? { text: noticeText, isError } : null);
    },
    [clearExportTimers]
  );

  useEffect(() => {
    setUnauthorizedHandler((msg, isErr) => {
      resetToAuthGate(msg, isErr);
    });
    return () => setUnauthorizedHandler(null);
  }, [resetToAuthGate]);

  // Helper to build smart default titles
  const computeSmartTitles = useCallback(
    (meta: RedmineMetadata | null, projSlug: string, excelTplId: string, connId: string) => {
      const conn = connections.find((c) => c.id === connId);
      const proj = projSlug
        ? meta?.projects.find((p) => p.identifier === projSlug || String(p.id) === projSlug)
        : null;
      const baseName = proj ? proj.name : conn?.projectTitle || conn?.name || 'Redmine Project';
      const tpl = excelTemplates.find((t) => t.id === excelTplId);
      const nextTitleZh = tpl?.defaultTitleZh || `${baseName} 工程问题报告`;
      lastAutoTitleZhRef.current = nextTitleZh;
      return {
        titleZh: nextTitleZh,
        titleEn: `${baseName} Engineering Report`,
        subtitle:
          '台账明细、自定义属性及现场图文闭环报告 / Register, Custom Fields & Photo Closure Report',
      };
    },
    [connections, excelTemplates]
  );

  // Build payload helper using latest refs/state
  const buildCurrentPayload = useCallback(
    (override?: {
      filters?: FilterFormState;
      options?: WorkbenchOptionsState;
      columns?: ColumnConfig[];
      overrideIssueIds?: number[];
    }) => {
      const effFilters = override?.filters || filters;
      const effOptions = override?.options || options;
      const effColumns = override?.columns || columns;

      const selectedMediaSlots = availableMediaSlots.filter((s) =>
        selectedMediaSlotKeys ? selectedMediaSlotKeys.includes(s.key) : true
      );
      const selectedStatDims = availableStatDims.filter((d) =>
        selectedStatDimKeys.includes(d.key)
      );

      return collectReportPayload({
        metadata,
        scopedCustomFields,
        filters: effFilters,
        options: effOptions,
        activePresetId,
        columns: effColumns,
        selectedMediaSlots,
        selectedStatDims,
        designerEnabled,
        designerLayout,
        overrideIssueIds: override?.overrideIssueIds,
      });
    },
    [
      filters,
      options,
      columns,
      availableMediaSlots,
      selectedMediaSlotKeys,
      availableStatDims,
      selectedStatDimKeys,
      metadata,
      scopedCustomFields,
      activePresetId,
      designerEnabled,
      designerLayout,
    ]
  );

  const loadDataPreview = useCallback(
    async (params?: {
      nextFilters?: FilterFormState;
      nextPage?: number;
      nextPageSize?: PageSizeOption;
    }) => {
      dataAbortRef.current?.abort();
      const controller = new AbortController();
      dataAbortRef.current = controller;
      const reqSeq = ++dataReqSeqRef.current;

      const targetPage = params?.nextPage ?? page;
      const targetPageSize = params?.nextPageSize ?? pageSize;

      setDataLoading(true);
      setDataError(null);

      try {
        const { filter } = buildCurrentPayload({ filters: params?.nextFilters });
        const res = await apiJson<PreviewIssuesResponse>('/api/preview/issues', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            filter,
            page: targetPage,
            pageSize: targetPageSize,
          }),
        });

        if (reqSeq !== dataReqSeqRef.current) return;
        setPage(res.page || 1);
        setTotalPages(res.totalPages || 1);
        setTotalMatched(res.totalMatched);
        setPreviewCount(res.previewCount);
        setIssues(res.issues || []);
        setSelectedIssueIds([]);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : String(err);
        setDataError(msg);
        setIssues([]);
      } finally {
        if (reqSeq === dataReqSeqRef.current) {
          setDataLoading(false);
        }
      }
    },
    [buildCurrentPayload, page, pageSize]
  );

  const loadLayoutPreview = useCallback(
    async (params?: { nextFilters?: FilterFormState; nextLimit?: LayoutLimitOption }) => {
      layoutAbortRef.current?.abort();
      const controller = new AbortController();
      layoutAbortRef.current = controller;
      const reqSeq = ++layoutReqSeqRef.current;

      setLayoutLoading(true);
      try {
        const payload = buildCurrentPayload({ filters: params?.nextFilters });
        const limit = params?.nextLimit ?? layoutLimit;
        const res = await fetchPreviewHtml({ ...payload, previewLimit: limit }, controller.signal);
        if (!res || reqSeq !== layoutReqSeqRef.current) return;

        setLayoutHtml(res.html);
        setLayoutDirty(false);
        setLayoutLoadedOnce(true);
        if (res.total !== undefined && res.shown !== undefined) {
          setLayoutMetaText(
            res.shown < res.total
              ? `统计按全部 ${res.total} 条 · 明细预览前 ${res.shown} 条`
              : `已加载全部 ${res.total} 条`
          );
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        notify.error('排版预览失败', err instanceof Error ? err.message : String(err));
      } finally {
        if (reqSeq === layoutReqSeqRef.current) {
          setLayoutLoading(false);
        }
      }
    },
    [buildCurrentPayload, layoutLimit]
  );

  const applyFilters = useCallback(
    async (nextFiltersOverride?: FilterFormState) => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      setPage(1);
      setDirty(false);
      setLayoutDirty(true);

      const tasks: Promise<void>[] = [
        loadDataPreview({ nextFilters: nextFiltersOverride, nextPage: 1 }),
      ];
      if (activeTab === 'reportTab' && reportSubMode === 'preview') {
        tasks.push(loadLayoutPreview({ nextFilters: nextFiltersOverride }));
      }
      await Promise.all(tasks);
    },
    [activeTab, reportSubMode, loadDataPreview, loadLayoutPreview]
  );

  const enterWorkbenchFromSession = useCallback(
    async (sessionSummary: SessionSummary, connList: RedmineConnection[], preferredConnId = '') => {
      dataAbortRef.current?.abort();
      layoutAbortRef.current?.abort();
      setSession(sessionSummary);
      setMetadata(null);
      setGateNotice(null);

      let resolvedConnId = preferredConnId;
      if (!resolvedConnId) {
        const matched = connList.find(
          (c) => normalizeRedmineUrl(c.url) === normalizeRedmineUrl(sessionSummary.redmineUrl)
        );
        resolvedConnId = matched?.id || '';
      }
      setActiveConnectionId(resolvedConnId);

      setActivePresetId('__auto__');
      setSelectedMediaSlotKeys(null);
      setSelectedStatDimKeys([]);
      setLayoutHtml('');
      setLayoutMetaText('');
      setLayoutLoadedOnce(false);
      setLayoutDirty(true);
      setDesignerEnabled(false);
      setDesignerCustomized(false);

      const [metaRes, tplRes, profRes] = await Promise.all([
        apiJson<RedmineMetadata>('/api/metadata'),
        apiJson<{ templates?: ExcelTemplateInfo[] }>('/api/excel-templates').catch(() => ({
          templates: [],
        })),
        apiJson<{ profiles?: BuiltinProfile[] }>('/api/profiles').catch(() => ({
          profiles: [],
        })),
      ]);

      const tpls = Array.isArray(tplRes.templates) ? tplRes.templates : [];
      const profs = Array.isArray(profRes.profiles) ? profRes.profiles : [];
      setMetadata(metaRes);
      setExcelTemplates(tpls);
      setBuiltinProfiles(profs);
      setLocalPresets(getScopedLocalPresets(sessionSummary.redmineUrl));

      const adminFlag = Boolean(metaRes.authContext?.isAdmin || metaRes.user?.admin);
      const defaultProject =
        !adminFlag && metaRes.projects.length === 1
          ? metaRes.projects[0].identifier || String(metaRes.projects[0].id)
          : '';

      const nextFilters: FilterFormState = {
        ...INITIAL_FILTERS,
        projectId: defaultProject,
      };
      setFilters(nextFilters);

      const scopedCfs = getScopedCustomFields(metaRes, defaultProject, '', false);
      const nonAtt = scopedCfs.filter((cf) => cf.field_format !== 'attachment');
      const autoCols = buildAutoColumns(nonAtt, defaultProject);
      setColumns(autoCols);
      setDesignerLayout(buildStarterLayout('standard', scopedCfs));

      const conn = connList.find((c) => c.id === resolvedConnId);
      const proj = defaultProject
        ? metaRes.projects.find(
            (p) => p.identifier === defaultProject || String(p.id) === defaultProject
          )
        : null;
      const baseName = proj ? proj.name : conn?.projectTitle || conn?.name || 'Redmine Project';
      const titleZh = `${baseName} 工程问题报告`;
      lastAutoTitleZhRef.current = titleZh;

      setOptions({
        ...INITIAL_OPTIONS,
        titleZh,
        titleEn: `${baseName} Engineering Report`,
      });

      // Kick off initial data fetch
      setDataLoading(true);
      try {
        const initialRes = await apiJson<PreviewIssuesResponse>('/api/preview/issues', {
          method: 'POST',
          body: JSON.stringify({
            filter: {
              projectId: defaultProject || undefined,
              statusId: '*',
            },
            page: 1,
            pageSize: 50,
          }),
        });
        setPage(initialRes.page || 1);
        setTotalPages(initialRes.totalPages || 1);
        setTotalMatched(initialRes.totalMatched);
        setPreviewCount(initialRes.previewCount);
        setIssues(initialRes.issues || []);
      } catch (err) {
        setDataError(err instanceof Error ? err.message : String(err));
      } finally {
        setDataLoading(false);
      }
    },
    []
  );

  // Auto-load layout preview when already viewing Report Preview tab after switching servers
  useEffect(() => {
    if (
      session &&
      metadata &&
      activeTab === 'reportTab' &&
      reportSubMode === 'preview' &&
      layoutDirty &&
      !layoutLoadedOnce &&
      !layoutLoading
    ) {
      void loadLayoutPreview();
    }
  }, [
    session,
    metadata,
    activeTab,
    reportSubMode,
    layoutDirty,
    layoutLoadedOnce,
    layoutLoading,
    loadLayoutPreview,
  ]);

  // Initial bootstrap (SW + existing session or auto-connect default server)
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    let cancelled = false;
    const init = async () => {
      const localConns = loadLocalConnections();
      setConnections(localConns);

      const statusRes = await fetchAuthStatus();
      if (cancelled) return;

      if (statusRes.authenticated && statusRes.session) {
        await enterWorkbenchFromSession(statusRes.session, localConns);
        setBooting(false);
        return;
      }

      const defConn = localConns.find((c) => c.isDefault) || localConns[0] || null;
      if (defConn && hasConnectionCredentials(defConn)) {
        try {
          const loginRes = await loginAuthPayload({
            url: defConn.url,
            authType: defConn.authType,
            username: defConn.username,
            password: defConn.password,
            apiKey: defConn.apiKey,
            companyName: defConn.companyName,
            projectTitle: defConn.projectTitle,
          });
          if (!cancelled) {
            await enterWorkbenchFromSession(loginRes.session, localConns, defConn.id);
          }
        } catch (err) {
          if (!cancelled) {
            setGateSeedConn(defConn);
            setGateNotice({
              text: `自动连接「${defConn.name}」失败：${err instanceof Error ? err.message : String(err)}`,
              isError: true,
            });
          }
        }
      } else if (defConn) {
        setGateSeedConn(defConn);
      }
      if (!cancelled) setBooting(false);
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [enterWorkbenchFromSession]);

  // Auth actions
  const handleLogin = async (draft: RedmineConnection, saveToLocal: boolean) => {
    const loginRes = await loginAuthPayload({
      url: draft.url,
      authType: draft.authType,
      username: draft.username,
      password: draft.password,
      apiKey: draft.apiKey,
      companyName: draft.companyName,
      projectTitle: draft.projectTitle,
    });
    let nextConns = connections;
    let finalId = draft.id;
    if (saveToLocal) {
      const committed = commitLocalConnection(connections, draft);
      nextConns = committed.list;
      finalId = committed.saved.id;
      setConnections(nextConns);
    }
    await enterWorkbenchFromSession(loginRes.session, nextConns, finalId);
    notify.success(`已连接到「${draft.name}」`);
  };

  const handleSwitchConnection = async (connId: string) => {
    const target = connections.find((c) => c.id === connId);
    if (!target) return;
    if (!hasConnectionCredentials(target)) {
      setConnModalTarget(target);
      setConnModalOnboarding(true);
      setConnModalOpen(true);
      return;
    }
    try {
      await handleLogin(target, false);
    } catch (err) {
      notify.error('切换服务器失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteConnection = (id: string) => {
    const next = removeLocalConnection(connections, id);
    setConnections(next);
  };

  const handleLogout = async () => {
    await logoutSession();
    resetToAuthGate('已安全退出登录。', false);
    notify.info('已安全退出登录');
  };

  // Filter change handlers
  const handleChangeFilter = (patch: Partial<FilterFormState>, immediate = false) => {
    const nextFilters: FilterFormState = { ...filters, ...patch };
    if (patch.projectId !== undefined && patch.projectId !== filters.projectId) {
      const nextTrackers = getScopedTrackers(metadata, patch.projectId);
      if (nextFilters.trackerId && !nextTrackers.some((t) => String(t.id) === nextFilters.trackerId)) {
        nextFilters.trackerId = '';
      }
      if (activePresetId === '__auto__') {
        const smart = computeSmartTitles(
          metadata,
          patch.projectId,
          options.excelTemplate,
          activeConnectionId
        );
        setOptions((prev) => ({ ...prev, ...smart }));
      }
    }
    setFilters(nextFilters);

    if (immediate) {
      if (autoRefresh) {
        void applyFilters(nextFilters);
      } else {
        setDirty(true);
      }
    } else {
      setDirty(true);
      if (autoRefresh) {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
          void applyFilters(nextFilters);
        }, 450);
      }
    }
  };

  const handleChangeCustomField = (cfKey: string, value: string, immediate = false) => {
    const nextFilters: FilterFormState = {
      ...filters,
      customFieldFilters: { ...filters.customFieldFilters, [cfKey]: value },
    };
    handleChangeFilter(nextFilters, immediate);
  };

  const handleResetFilters = () => {
    const defaultProj =
      !isAdmin && metadata && metadata.projects.length === 1
        ? metadata.projects[0].identifier || String(metadata.projects[0].id)
        : '';
    const nextFilters: FilterFormState = { ...INITIAL_FILTERS, projectId: defaultProj };
    setFilters(nextFilters);
    if (activePresetId === '__auto__') {
      const smart = computeSmartTitles(
        metadata,
        defaultProj,
        options.excelTemplate,
        activeConnectionId
      );
      setOptions((prev) => ({ ...prev, ...smart }));
    }
    void applyFilters(nextFilters);
  };

  // Tab & Submode switching (auto-collapses right config sidebar in Designer mode)
  const syncDesignerSidebar = (wasDesigner: boolean, isDesigner: boolean) => {
    if (isDesigner && !wasDesigner) {
      sidebarBeforeDesignerRef.current = sidebarCollapsed;
      setSidebarCollapsed(true);
    } else if (!isDesigner && wasDesigner) {
      setSidebarCollapsed(sidebarBeforeDesignerRef.current);
    }
  };

  const handleSelectTab = (tab: 'dataTab' | 'reportTab') => {
    const wasDesigner = activeTab === 'reportTab' && reportSubMode === 'designer';
    const isDesigner = tab === 'reportTab' && reportSubMode === 'designer';
    setActiveTab(tab);
    syncDesignerSidebar(wasDesigner, isDesigner);
    if (tab === 'reportTab' && reportSubMode === 'preview' && (layoutDirty || !layoutLoadedOnce)) {
      void loadLayoutPreview();
    }
  };

  const handleSelectReportSubMode = (mode: 'preview' | 'designer', forceRefresh = false) => {
    const wasDesigner = activeTab === 'reportTab' && reportSubMode === 'designer';
    const isDesigner = activeTab === 'reportTab' && mode === 'designer';
    setReportSubMode(mode);
    syncDesignerSidebar(wasDesigner, isDesigner);
    if (mode === 'preview' && (forceRefresh || layoutDirty || !layoutLoadedOnce)) {
      void loadLayoutPreview();
    }
  };

  // Preset management
  const handleSelectPreset = (presetId: string) => {
    setActivePresetId(presetId);

    if (presetId === '__auto__') {
      setSelectedMediaSlotKeys(null);
      setSelectedStatDimKeys(availableStatDims.slice(0, 2).map((d) => d.key));
      setDesignerEnabled(false);
      setDesignerCustomized(false);
      setDesignerLayout(buildStarterLayout('standard', scopedCustomFields));
      const smart = computeSmartTitles(metadata, filters.projectId, 'default', activeConnectionId);
      setOptions((prev) => ({
        ...prev,
        ...smart,
        subtitleField: '',
        excelTemplate: 'default',
        unitProjectName: '',
        coverSignatures: [...DEFAULT_COVER_SIGNATURES],
        coverSignAutoFillFirst: true,
      }));
      void applyFilters();
      return;
    }

    if (presetId.startsWith('builtin:')) {
      const profId = presetId.slice('builtin:'.length);
      const prof = builtinProfiles.find((p) => p.id === profId);
      if (!prof) return;
      let nextFilters = filters;
      if (
        prof.defaultProject &&
        metadata?.projects.some(
          (p) => p.identifier === prof.defaultProject || String(p.id) === prof.defaultProject
        )
      ) {
        nextFilters = { ...filters, projectId: prof.defaultProject };
        setFilters(nextFilters);
      }
      setSelectedMediaSlotKeys(null);
      setDesignerEnabled(false);
      setDesignerCustomized(false);
      setOptions((prev) => ({
        ...prev,
        titleZh: prof.titleZh || prev.titleZh,
        titleEn: prof.titleEn || prev.titleEn,
        subtitle: prof.subtitle !== undefined ? prof.subtitle : prev.subtitle,
        groupBy: prof.defaultGroupBy || prev.groupBy,
      }));
      if (Array.isArray(prof.columns) && prof.columns.length > 0) {
        const enabledSet = new Set(prof.columns.map((c) => c.key));
        const merged: ColumnConfig[] = prof.columns.map((c) => ({ ...c, enabled: true }));
        columns.forEach((existing) => {
          if (!enabledSet.has(existing.key)) {
            merged.push({ ...existing, enabled: false });
          }
        });
        setColumns(merged);
      }
      void applyFilters(nextFilters);
      return;
    }

    const preset = localPresets.find((p) => p.id === presetId);
    if (!preset) return;

    const nextFilters: FilterFormState = {
      projectId: preset.projectId !== undefined ? preset.projectId || '' : filters.projectId,
      queryId: preset.filter?.queryId ? String(preset.filter.queryId) : '',
      statusId: preset.filter?.statusId || '*',
      trackerId: preset.filter?.trackerIds?.[0] ? String(preset.filter.trackerIds[0]) : '',
      priorityId: preset.filter?.priorityIds?.[0] ? String(preset.filter.priorityIds[0]) : '',
      issueIdsRaw: preset.filter?.issueIds ? preset.filter.issueIds.join(',') : '',
      createdFrom: preset.filter?.createdFrom || '',
      createdTo: preset.filter?.createdTo || '',
      customFieldFilters: { ...(preset.filter?.customFieldFilters || {}) },
    };
    setFilters(nextFilters);

    const opts = preset.options || {};
    setSelectedMediaSlotKeys(opts.mediaSlots ? opts.mediaSlots.map((s) => s.key) : null);
    setSelectedStatDimKeys(opts.statDimensions ? opts.statDimensions.map((d) => d.key) : []);

    setOptions((prev) => ({
      ...prev,
      titleZh: opts.titleZh || prev.titleZh,
      titleEn: opts.titleEn || prev.titleEn,
      subtitle: opts.subtitle !== undefined ? opts.subtitle : prev.subtitle,
      subtitleField: opts.subtitleField || '',
      groupBy: opts.groupBy || prev.groupBy,
      splitByGroup: Boolean(opts.splitByGroup),
      includeJournals: Boolean(opts.includeJournals),
      excelTemplate: opts.excelTemplate || 'default',
      unitProjectName: opts.unitProjectName || '',
      formats: opts.formats && opts.formats.length > 0 ? opts.formats : prev.formats,
      coverSignatures:
        opts.coverSignatures && opts.coverSignatures.length === 3
          ? [opts.coverSignatures[0], opts.coverSignatures[1], opts.coverSignatures[2]]
          : [...DEFAULT_COVER_SIGNATURES],
      coverSignAutoFillFirst: opts.coverSignAutoFillFirst !== false,
    }));

    if (opts.columns && opts.columns.length > 0) {
      const enabledSet = new Set(opts.columns.map((c) => c.key));
      const merged: ColumnConfig[] = opts.columns.map((c) => ({ ...c, enabled: true }));
      columns.forEach((existing) => {
        if (!enabledSet.has(existing.key)) {
          merged.push({ ...existing, enabled: false });
        }
      });
      setColumns(merged);
    }

    if (opts.templateLayout && opts.templateLayout.version === 1) {
      setDesignerLayout(JSON.parse(JSON.stringify(opts.templateLayout)) as TemplateLayout);
      setDesignerCustomized(true);
      setDesignerEnabled(true);
    } else {
      setDesignerCustomized(false);
      setDesignerEnabled(false);
    }

    void applyFilters(nextFilters);
  };

  const handleSavePreset = (nameInput?: string, asNew = false) => {
    const isBuiltin = activePresetId.startsWith('builtin:');
    const existing =
      !asNew && activePresetId !== '__auto__' && !isBuiltin
        ? localPresets.find((p) => p.id === activePresetId)
        : null;

    const finalName = (existing ? existing.name : nameInput || '').trim();
    if (!finalName) return;

    const { filter, options: builtOpts } = buildCurrentPayload();
    const id = existing?.id || `preset-${Date.now().toString(36)}`;
    const record: LocalPreset = {
      id,
      name: finalName,
      redmineUrl: normalizeRedmineUrl(activeRedmineUrl),
      projectId: filter.projectId,
      filter,
      options: builtOpts,
      updatedAt: new Date().toISOString(),
    };

    const all = loadAllLocalPresets();
    const idx = all.findIndex((p) => p.id === id);
    if (idx >= 0) all[idx] = record;
    else all.push(record);

    saveAllLocalPresets(all);
    setLocalPresets(getScopedLocalPresets(activeRedmineUrl));
    setActivePresetId(id);
    notify.success(`已保存方案「${finalName}」`);
  };

  const handleDeletePreset = () => {
    if (activePresetId === '__auto__' || activePresetId.startsWith('builtin:')) return;
    const all = loadAllLocalPresets().filter((p) => p.id !== activePresetId);
    saveAllLocalPresets(all);
    setLocalPresets(getScopedLocalPresets(activeRedmineUrl));
    handleSelectPreset('__auto__');
    notify.info('已删除当前本地方案');
  };

  const handleExportPresets = () => {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      redmineUrl: activeRedmineUrl,
      presets: localPresets,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `redmine-report-presets-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify.success(`已导出 ${localPresets.length} 个本地方案`);
  };

  const handleImportPresetsFile = async (file: File) => {
    const { importedCount, scopedPresets } = importLocalPresetsFromJson(
      await file.text(),
      activeRedmineUrl
    );
    setLocalPresets(scopedPresets);
    notify.success(`已成功导入 ${importedCount} 个报告方案到本地浏览器`);
  };

  // Report generation & polling
  const startGenerateReport = useCallback(
    async (overrideIssueIds?: number[]) => {
      clearExportTimers();
      exportTimersRef.current.lastOverrideIds = overrideIssueIds;

      const startedAt = Date.now();
      let settled = false;
      let consecutiveErrors = 0;

      setExportJob({
        open: true,
        minimized: false,
        mode: 'running',
        percent: 5,
        message: overrideIssueIds?.length
          ? `正在为已选 ${overrideIssueIds.length} 条记录创建导出任务...`
          : '正在创建导出任务...',
        elapsedSec: 0,
        retryRemainingSec: 0,
        files: [],
        warnings: [],
      });

      const finish = (job: ReportJobResponse) => {
        if (settled) return;
        settled = true;
        clearExportTimers();
        const elapsed = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));

        if (job.status === 'done') {
          const lastDone = Array.isArray(job.events)
            ? [...job.events].reverse().find((e) => e.stage === 'done')
            : null;
          const files = job.files || [];
          const msg = `${lastDone?.message || `报告生成完成！共输出 ${files.length} 个文件。`}（总耗时 ${elapsed}s）`;
          setExportJob((prev) => {
            if (!prev.open && prev.minimized) {
              notify.action('报告已生成完成', '查看下载', () => {
                setExportJob((p) => ({ ...p, open: true, minimized: false }));
              });
            }
            return {
              ...prev,
              mode: 'done',
              percent: 100,
              message: msg,
              elapsedSec: elapsed,
              files,
              zipFile: job.zipFile,
              warnings: job.warnings || [],
            };
          });
        } else {
          const errMsg = `错误: ${job.error || '报告生成失败'}（耗时 ${elapsed}s）`;
          setExportJob((prev) => ({
            ...prev,
            mode: 'error',
            message: errMsg,
            elapsedSec: elapsed,
          }));
          notify.error('报告生成失败', job.error);
        }
      };

      const pollOnce = async (jobId: string) => {
        if (settled) return;
        exportTimersRef.current.poll = null;
        try {
          const job = await apiJson<ReportJobResponse>(`/api/reports/jobs/${jobId}`);
          consecutiveErrors = 0;
          const lastEv =
            Array.isArray(job.events) && job.events.length > 0
              ? job.events[job.events.length - 1]
              : null;

          if (job.status === 'queued' || lastEv?.stage === 'queued') {
            setExportJob((prev) => ({
              ...prev,
              mode: 'queued',
              queuePosition: job.queuePosition,
              message:
                lastEv?.message ||
                (job.queuePosition
                  ? `导出任务已进入队列（第 ${job.queuePosition} 位），等待前序任务完成...`
                  : '导出任务排队中...'),
            }));
          } else if (lastEv) {
            setExportJob((prev) => ({
              ...prev,
              mode: lastEv.stage === 'error' ? 'error' : 'running',
              percent:
                typeof lastEv.percent === 'number'
                  ? Math.max(0, Math.min(100, lastEv.percent))
                  : prev.percent,
              message: lastEv.message || prev.message,
            }));
          }

          if (job.status === 'done' || job.status === 'error') {
            finish(job);
            return;
          }

          if (!settled) {
            const delay = job.status === 'queued' ? 1800 : 1200;
            exportTimersRef.current.poll = setTimeout(() => void pollOnce(jobId), delay);
          }
        } catch (err) {
          consecutiveErrors += 1;
          const apiErr = err as ApiError;
          const isFatal =
            apiErr?.status === 404 || apiErr?.status === 403 || apiErr?.status === 401;
          if (isFatal || consecutiveErrors >= 10) {
            settled = true;
            clearExportTimers();
            setExportJob((prev) => ({
              ...prev,
              mode: 'error',
              message: isFatal
                ? `任务状态获取失败: ${apiErr.message}`
                : `连接已中断，无法获取任务状态: ${apiErr.message}`,
            }));
            return;
          }
          if (!settled) {
            exportTimersRef.current.poll = setTimeout(() => void pollOnce(jobId), 2000);
          }
        }
      };

      try {
        const payload = buildCurrentPayload({ overrideIssueIds });
        const created = await apiJson<ReportJobResponse>('/api/reports/generate', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        if (created.status === 'queued') {
          setExportJob((prev) => ({
            ...prev,
            mode: 'queued',
            queuePosition: created.queuePosition,
            message: created.queuePosition
              ? `导出任务已进入队列（第 ${created.queuePosition} 位），等待前序任务完成...`
              : '导出任务排队中...',
          }));
        }

        exportTimersRef.current.elapsed = setInterval(() => {
          if (!settled) {
            setExportJob((prev) => ({
              ...prev,
              elapsedSec: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
            }));
          }
        }, 1000);

        if (created.jobId) {
          await pollOnce(created.jobId);
        }
      } catch (err) {
        settled = true;
        clearExportTimers();
        const apiErr = err as ApiError;
        if (apiErr?.status === 429) {
          let remaining = Math.max(1, Math.min(60, Number(apiErr.retryAfterSec) || 5));
          setExportJob((prev) => ({
            ...prev,
            mode: 'busy',
            message: apiErr.message || '导出服务当前繁忙，请稍后再试。',
            retryRemainingSec: remaining,
          }));
          exportTimersRef.current.retry = setInterval(() => {
            remaining -= 1;
            if (remaining <= 0) {
              if (exportTimersRef.current.retry) {
                clearInterval(exportTimersRef.current.retry);
                exportTimersRef.current.retry = null;
              }
              setExportJob((prev) => ({ ...prev, retryRemainingSec: 0 }));
            } else {
              setExportJob((prev) => ({ ...prev, retryRemainingSec: remaining }));
            }
          }, 1000);
          return;
        }
        setExportJob((prev) => ({
          ...prev,
          mode: 'error',
          message: `错误: ${apiErr.message}`,
        }));
      }
    },
    [buildCurrentPayload, clearExportTimers]
  );

  const handleCloseExportModal = (force: boolean) => {
    setExportJob((prev) => {
      if (!prev.open) return prev;
      const isBusy = prev.mode === 'running' || prev.mode === 'queued';
      if (!force && isBusy) return prev;
      if (isBusy) {
        return { ...prev, open: false, minimized: true };
      }
      if (exportTimersRef.current.retry) {
        clearInterval(exportTimersRef.current.retry);
        exportTimersRef.current.retry = null;
      }
      return { ...prev, open: false, minimized: false };
    });
  };

  // KPI derived metrics
  const withPhotosCount = useMemo(
    () => (issues.length > 0 || totalMatched !== null ? issues.filter((i) => i.totalPhotos > 0).length : null),
    [issues, totalMatched]
  );
  const totalPhotosCount = useMemo(
    () =>
      issues.length > 0 || totalMatched !== null
        ? issues.reduce((acc, i) => acc + (i.totalPhotos || 0), 0)
        : null,
    [issues, totalMatched]
  );

  const isExportRunning = exportJob.mode === 'running' || exportJob.mode === 'queued';

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-600 gap-2.5 text-sm font-medium">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand-900 border-t-transparent" />
        <span>正在初始化 Redmine 工程报告平台...</span>
        <AppToaster />
      </div>
    );
  }

  if (!session) {
    return (
      <>
        <AuthGate
          connections={connections}
          initialConnection={gateSeedConn}
          notice={gateNotice}
          onLogin={handleLogin}
          onDeleteConnection={handleDeleteConnection}
        />
        <AppToaster />
      </>
    );
  }

  const userLabel = metadata?.user
    ? `${metadata.user.name || metadata.user.login} (${metadata.user.login})`
    : session.user?.login || 'Connected';
  const connectionStatusText = metadata
    ? `已连接: ${userLabel} · ${metadata.projects.length} 个可用项目 · ${metadata.customFields.length} 个自定义字段`
    : '正在加载 Redmine 元数据...';

  return (
    <div className="min-h-screen flex flex-col bg-slate-100">
      {/* Topbar */}
      <header className="flex flex-wrap items-center justify-between gap-3 bg-brand-900 px-4 py-2.5 text-white shadow-sm">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 text-base font-bold tracking-tight">通用 Redmine 工程报告平台</h1>
            {metadata ? (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                  isAdmin
                    ? 'bg-amber-400/20 text-amber-200 border border-amber-300/30'
                    : 'bg-white/15 text-white/95 border border-white/25'
                )}
              >
                {isAdmin ? 'Admin · 全站权限' : `Manager · ${metadata.projects.length} 项目`}
              </span>
            ) : null}
          </div>
          <p className="m-0 mt-0.5 text-[11.5px] text-white/80">{connectionStatusText}</p>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1">
          <label htmlFor="connectionSelect" className="text-xs font-semibold text-white/90">
            服务器:
          </label>
          <select
            id="connectionSelect"
            className="min-w-[180px] rounded bg-white px-2 py-1 text-xs font-semibold text-brand-900"
            value={activeConnectionId}
            onChange={(e) => void handleSwitchConnection(e.target.value)}
          >
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.url.replace(/^https?:\/\//, '')})
              </option>
            ))}
          </select>
          <Button
            variant="secondary"
            size="xs"
            onClick={() => {
              const active = connections.find((c) => c.id === activeConnectionId) || null;
              setConnModalTarget(active);
              setConnModalOnboarding(false);
              setConnModalOpen(true);
            }}
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            管理实例
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
          >
            {sidebarCollapsed ? (
              <>
                <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
                展开配置栏
              </>
            ) : (
              <>
                <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
                隐藏配置栏
              </>
            )}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={isExportRunning}
            onClick={() => void startGenerateReport()}
          >
            生成并导出报告
          </Button>
          <Button variant="secondary" size="xs" onClick={() => void handleLogout()}>
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            退出
          </Button>
        </div>
      </header>

      {/* Main Content Shell */}
      <div className="flex-1 p-3.5 space-y-3 max-w-[1720px] w-full mx-auto">
        <FilterBar
          metadata={metadata}
          scopedTrackers={scopedTrackers}
          nonAttCustomFields={nonAttCustomFields}
          filters={filters}
          showAllFields={showAllFields}
          advancedOpen={advancedOpen}
          autoRefresh={autoRefresh}
          dirty={dirty}
          loading={dataLoading}
          totalMatched={totalMatched}
          isAdmin={isAdmin}
          onToggleAdvanced={() => setAdvancedOpen((p) => !p)}
          onToggleShowAllFields={(checked) => setShowAllFields(checked)}
          onToggleAutoRefresh={(checked) => setAutoRefresh(checked)}
          onChangeFilter={handleChangeFilter}
          onChangeCustomField={handleChangeCustomField}
          onApply={() => void applyFilters()}
          onReset={handleResetFilters}
        />

        <main
          className={cn(
            'grid gap-3.5 items-start',
            sidebarCollapsed ? 'grid-cols-1' : 'xl:grid-cols-[1fr_320px]'
          )}
        >
          {/* Left Preview / Designer Column */}
          <section className="min-w-0 space-y-3">
            {/* Primary Tabs */}
            <div className="flex items-center border-b border-slate-200 bg-white rounded-t-xl px-3 pt-2 gap-1">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'dataTab'}
                onClick={() => handleSelectTab('dataTab')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer',
                  activeTab === 'dataTab'
                    ? 'border-brand-900 text-brand-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                )}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                数据表 (Excel) 设置 / 预览
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'reportTab'}
                onClick={() => handleSelectTab('reportTab')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer',
                  activeTab === 'reportTab'
                    ? 'border-brand-900 text-brand-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                )}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                报告 (Word / PDF) 设置 / 预览
              </button>
            </div>

            {activeTab === 'dataTab' ? (
              <div className="space-y-3">
                <KpiStrip
                  totalMatched={totalMatched}
                  previewCount={previewCount}
                  withPhotosCount={withPhotosCount}
                  totalPhotosCount={totalPhotosCount}
                />

                <ExcelSettingsBar
                  excelTemplates={excelTemplates}
                  excelTemplate={options.excelTemplate}
                  unitProjectName={options.unitProjectName}
                  columns={columns}
                  onChangeTemplate={(tplId) => {
                    const tpl = excelTemplates.find((t) => t.id === tplId);
                    const patch: Partial<WorkbenchOptionsState> = { excelTemplate: tplId };
                    const curTitle = options.titleZh.trim();
                    if (!curTitle || curTitle === lastAutoTitleZhRef.current) {
                      if (tpl?.defaultTitleZh) {
                        patch.titleZh = tpl.defaultTitleZh;
                        lastAutoTitleZhRef.current = tpl.defaultTitleZh;
                      } else {
                        const smart = computeSmartTitles(
                          metadata,
                          filters.projectId,
                          tplId,
                          activeConnectionId
                        );
                        patch.titleZh = smart.titleZh;
                      }
                    }
                    setOptions((prev) => ({ ...prev, ...patch }));
                  }}
                  onChangeUnitProject={(unitProjectName) =>
                    setOptions((prev) => ({ ...prev, unitProjectName }))
                  }
                  onToggleColumn={(key, enabled) =>
                    setColumns((prev) =>
                      prev.map((c) => (c.key === key ? { ...c, enabled } : c))
                    )
                  }
                  onReorderColumns={(nextCols) => setColumns(nextCols)}
                />

                <IssuesPreviewTable
                  issues={issues}
                  loading={dataLoading}
                  errorMessage={dataError}
                  page={page}
                  totalPages={totalPages}
                  totalMatched={totalMatched ?? 0}
                  pageSize={pageSize}
                  selectedIssueIds={selectedIssueIds}
                  onChangeSelectedIds={setSelectedIssueIds}
                  onExportSelected={(ids) => void startGenerateReport(ids)}
                  onFillIssueIdsFilter={(ids) => {
                    handleChangeFilter({ issueIdsRaw: ids.join(',') }, true);
                    setSelectedIssueIds([]);
                    notify.info(`已将 ${ids.length} 个问题编号填入筛选框`);
                  }}
                  onChangePageSize={(nextSize) => {
                    setPageSize(nextSize);
                    setPage(1);
                    void loadDataPreview({ nextPage: 1, nextPageSize: nextSize });
                  }}
                  onPrevPage={() => {
                    if (page > 1) {
                      const nextP = page - 1;
                      setPage(nextP);
                      void loadDataPreview({ nextPage: nextP });
                    }
                  }}
                  onNextPage={() => {
                    if (page < totalPages) {
                      const nextP = page + 1;
                      setPage(nextP);
                      void loadDataPreview({ nextPage: nextP });
                    }
                  }}
                  onRefresh={() => void loadDataPreview()}
                />
              </div>
            ) : (
              <div className="space-y-3">
                {/* Report Subbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div
                      className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5"
                      role="tablist"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={reportSubMode === 'preview'}
                        onClick={() => handleSelectReportSubMode('preview')}
                        className={cn(
                          'rounded-md px-3 py-1 text-xs font-semibold cursor-pointer',
                          reportSubMode === 'preview'
                            ? 'bg-white text-brand-900 shadow-xs'
                            : 'text-slate-600'
                        )}
                      >
                        排版预览
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={reportSubMode === 'designer'}
                        onClick={() => handleSelectReportSubMode('designer')}
                        className={cn(
                          'rounded-md px-3 py-1 text-xs font-semibold cursor-pointer',
                          reportSubMode === 'designer'
                            ? 'bg-white text-brand-900 shadow-xs'
                            : 'text-slate-600'
                        )}
                      >
                        模板设计器
                      </button>
                    </div>
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-xs font-semibold',
                        designerEnabled
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      )}
                    >
                      {designerEnabled ? '已启用设计器模板' : '未启用（使用默认模板）'}
                    </span>
                  </div>

                  {reportSubMode === 'preview' ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {layoutMetaText ? (
                        <span className="text-slate-500">{layoutMetaText}</span>
                      ) : null}
                      <label className="inline-flex items-center gap-1.5">
                        <span className="text-slate-600">明细预览</span>
                        <select
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          value={String(layoutLimit)}
                          onChange={(e) => {
                            const v = e.target.value;
                            const nextLimit: LayoutLimitOption =
                              v === 'all' ? 'all' : (Number(v) as 20 | 50);
                            setLayoutLimit(nextLimit);
                            setLayoutDirty(true);
                            void loadLayoutPreview({ nextLimit });
                          }}
                        >
                          <option value="20">前 20 条</option>
                          <option value="50">前 50 条</option>
                          <option value="all">全部记录</option>
                        </select>
                      </label>
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={layoutLoading}
                        onClick={() => void loadLayoutPreview()}
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        刷新排版
                      </Button>
                    </div>
                  ) : null}
                </div>

                {reportSubMode === 'preview' ? (
                  <LayoutPreviewPane
                    coverSignatures={options.coverSignatures}
                    coverSignAutoFillFirst={options.coverSignAutoFillFirst}
                    html={layoutHtml}
                    loading={layoutLoading}
                    onChangeSignatures={(sigs, autoFill) => {
                      setOptions((prev) => ({
                        ...prev,
                        coverSignatures: sigs,
                        coverSignAutoFillFirst:
                          autoFill !== undefined ? autoFill : prev.coverSignAutoFillFirst,
                      }));
                      setLayoutDirty(true);
                    }}
                    onChangeAutoFillFirst={(checked) => {
                      setOptions((prev) => ({ ...prev, coverSignAutoFillFirst: checked }));
                      setLayoutDirty(true);
                    }}
                  />
                ) : (
                  <TemplateDesigner
                    enabled={designerEnabled}
                    layout={designerLayout}
                    scopedCustomFields={scopedCustomFields}
                    sampleIssue={issues[0] || null}
                    onToggleEnabled={(en) => {
                      setDesignerEnabled(en);
                      setLayoutDirty(true);
                    }}
                    onChangeLayout={(next, autoEnable = true) => {
                      setDesignerLayout(next);
                      setDesignerCustomized(true);
                      if (autoEnable) setDesignerEnabled(true);
                      setLayoutDirty(true);
                    }}
                    onSavePreset={() => {
                      const canUpdateExisting =
                        activePresetId !== '__auto__' &&
                        !activePresetId.startsWith('builtin:') &&
                        localPresets.some((p) => p.id === activePresetId);
                      if (canUpdateExisting) {
                        handleSavePreset(undefined, false);
                      } else {
                        setDesignerSavePromptOpen(true);
                      }
                    }}
                    onPreviewLayout={() => {
                      setLayoutDirty(true);
                      handleSelectReportSubMode('preview', true);
                    }}
                  />
                )}
              </div>
            )}
          </section>

          {/* Right Collapsible Global Config Sidebar */}
          {!sidebarCollapsed ? (
            <ConfigSidebar
              metadata={metadata}
              builtinProfiles={builtinProfiles}
              localPresets={localPresets}
              activePresetId={activePresetId}
              options={options}
              filters={filters}
              nonAttCustomFields={nonAttCustomFields}
              availableMediaSlots={availableMediaSlots}
              selectedMediaSlotKeys={selectedMediaSlotKeys}
              availableStatDims={availableStatDims}
              selectedStatDimKeys={selectedStatDimKeys}
              onSelectPreset={handleSelectPreset}
              onSavePreset={handleSavePreset}
              onDeletePreset={handleDeletePreset}
              onExportPresets={handleExportPresets}
              onImportPresetsFile={handleImportPresetsFile}
              onChangeOptions={(patch) => {
                setOptions((prev) => ({ ...prev, ...patch }));
                setLayoutDirty(true);
              }}
              onChangeMediaSlots={(keys) => {
                setSelectedMediaSlotKeys(keys);
                setLayoutDirty(true);
              }}
              onChangeStatDims={(keys) => {
                setSelectedStatDimKeys(keys);
                setLayoutDirty(true);
              }}
            />
          ) : null}
        </main>
      </div>

      {/* Modals & Notifications */}
      <ConnectionManagerModal
        open={connModalOpen}
        connections={connections}
        initialConnection={connModalTarget}
        showOnboardingTip={connModalOnboarding}
        onClose={() => setConnModalOpen(false)}
        onSaveAndConnect={(draft) => handleLogin(draft, true)}
        onDeleteConnection={handleDeleteConnection}
      />

      <ExportModal
        job={exportJob}
        onClose={handleCloseExportModal}
        onRestore={() => setExportJob((prev) => ({ ...prev, open: true, minimized: false }))}
        onRetry={() => void startGenerateReport(exportTimersRef.current.lastOverrideIds)}
      />

      <PromptDialog
        open={designerSavePromptOpen}
        title="保存设计器模板为本地方案"
        label="方案名称"
        defaultValue={options.titleZh.trim() || '我的工程报告方案'}
        placeholder="输入方案名称"
        confirmLabel="保存方案"
        onCancel={() => setDesignerSavePromptOpen(false)}
        onSubmit={(name) => {
          setDesignerSavePromptOpen(false);
          handleSavePreset(name, false);
        }}
      />

      <AppToaster />
    </div>
  );
}

export default App;
