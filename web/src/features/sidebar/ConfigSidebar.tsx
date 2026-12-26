import { useState } from 'react';
import { Download, Save, Trash2, Upload } from 'lucide-react';
import {
  Button,
  ConfirmDialog,
  JsonDropzone,
  ModalDialog,
  PromptDialog,
  notify,
} from '@/components/ui';
import type {
  BuiltinProfile,
  CustomFieldDef,
  FilterFormState,
  KeyLabelItem,
  LocalPreset,
  RedmineMetadata,
  ReportFormat,
  WorkbenchOptionsState,
} from '@/lib/types';

export interface ConfigSidebarProps {
  metadata: RedmineMetadata | null;
  builtinProfiles: BuiltinProfile[];
  localPresets: LocalPreset[];
  activePresetId: string;
  options: WorkbenchOptionsState;
  filters: FilterFormState;
  nonAttCustomFields: CustomFieldDef[];
  availableMediaSlots: KeyLabelItem[];
  selectedMediaSlotKeys: string[] | null;
  availableStatDims: KeyLabelItem[];
  selectedStatDimKeys: string[];
  onSelectPreset: (presetId: string) => void;
  onSavePreset: (name?: string, asNew?: boolean) => void;
  onDeletePreset: () => void;
  onExportPresets: () => void;
  onImportPresetsFile: (file: File) => Promise<void>;
  onChangeOptions: (patch: Partial<WorkbenchOptionsState>) => void;
  onChangeMediaSlots: (keys: string[]) => void;
  onChangeStatDims: (keys: string[]) => void;
}

export function ConfigSidebar({
  metadata,
  builtinProfiles,
  localPresets,
  activePresetId,
  options,
  filters,
  nonAttCustomFields,
  availableMediaSlots,
  selectedMediaSlotKeys,
  availableStatDims,
  selectedStatDimKeys,
  onSelectPreset,
  onSavePreset,
  onDeletePreset,
  onExportPresets,
  onImportPresetsFile,
  onChangeOptions,
  onChangeMediaSlots,
  onChangeStatDims,
}: ConfigSidebarProps) {
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptAsNew, setPromptAsNew] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const canDelete = activePresetId !== '__auto__' && !activePresetId.startsWith('builtin:');
  const activeLocalPreset = localPresets.find((p) => p.id === activePresetId);

  const isPrioritySub = (name: string) => /unit|sub\s*sys|system|area|单元|系统|子系统/i.test(name);
  const prioritizedCfs = [
    ...nonAttCustomFields.filter((cf) => isPrioritySub(cf.name)),
    ...nonAttCustomFields.filter((cf) => !isPrioritySub(cf.name)),
  ];

  const subtitleHint = (() => {
    if (!options.subtitleField) return '';
    const key = options.subtitleField;
    let label = key;
    let activeVal = '';
    if (key.startsWith('cf_')) {
      const cf = nonAttCustomFields.find((c) => `cf_${c.id}` === key);
      label = cf?.name || key;
      activeVal = filters.customFieldFilters[key]?.trim() || '';
    } else if (key === 'project') {
      label = '项目 / Project';
      const p = metadata?.projects.find(
        (x) => x.identifier === filters.projectId || String(x.id) === filters.projectId
      );
      activeVal = p ? `${p.name} (${p.identifier})` : '';
    } else if (key === 'tracker') {
      label = '类型 / Tracker';
      const t = metadata?.trackers.find((x) => String(x.id) === filters.trackerId);
      activeVal = t?.name || '';
    } else if (key === 'assignedTo') {
      label = '责任人 / Assignee';
    }
    return activeVal
      ? `封面将自动显示：${label}：${activeVal}`
      : `将按筛选结果自动提取「${label}」名称并展示在封面副标题`;
  })();

  const toggleFormat = (fmt: ReportFormat, checked: boolean) => {
    const next = checked
      ? Array.from(new Set([...options.formats, fmt]))
      : options.formats.filter((f) => f !== fmt);
    onChangeOptions({ formats: next });
  };

  const handleSaveClick = (asNew: boolean) => {
    const isExistingLocal = !asNew && canDelete && Boolean(activeLocalPreset);
    if (isExistingLocal) {
      onSavePreset(activeLocalPreset?.name, false);
      return;
    }
    setPromptAsNew(asNew);
    setPromptOpen(true);
  };

  return (
    <aside className="space-y-3">
      {/* 1. Presets & Titles */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <h2 className="m-0 text-[13.5px] font-bold text-slate-800">1. 方案与标题</h2>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600">
            通用
          </span>
        </div>

        <div>
          <label htmlFor="presetSelect" className="eng-label">
            已保存方案
          </label>
          <select
            id="presetSelect"
            className="eng-input"
            value={activePresetId}
            onChange={(e) => onSelectPreset(e.target.value)}
          >
            <option value="__auto__">智能自动适配 (跟随项目字段)</option>
            {builtinProfiles.length > 0 ? (
              <optgroup label="服务端内置标准方案 (只读)">
                {builtinProfiles.map((prof) => (
                  <option key={prof.id} value={`builtin:${prof.id}`}>
                    {prof.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {localPresets.length > 0 ? (
              <optgroup label="我的本地方案 (当前浏览器)">
                {localPresets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="outline" size="xs" onClick={() => handleSaveClick(false)}>
            <Save className="h-3 w-3" aria-hidden="true" />
            保存方案
          </Button>
          <Button variant="outline" size="xs" onClick={() => handleSaveClick(true)}>
            另存为新方案
          </Button>
          <Button variant="outline" size="xs" onClick={onExportPresets}>
            <Download className="h-3 w-3" aria-hidden="true" />
            导出 JSON
          </Button>
          <Button variant="outline" size="xs" onClick={() => setImportModalOpen(true)}>
            <Upload className="h-3 w-3" aria-hidden="true" />
            导入 JSON
          </Button>
          {canDelete ? (
            <Button
              variant="danger-outline"
              size="xs"
              className="col-span-2"
              onClick={() => setDeleteConfirmOpen(true)}
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              删除当前方案
            </Button>
          ) : null}
        </div>

        <div>
          <label htmlFor="titleZhInput" className="eng-label">
            中文主标题
          </label>
          <input
            id="titleZhInput"
            type="text"
            className="eng-input"
            value={options.titleZh}
            onChange={(e) => onChangeOptions({ titleZh: e.target.value })}
          />
        </div>

        <div>
          <label htmlFor="titleEnInput" className="eng-label">
            英文副标题
          </label>
          <input
            id="titleEnInput"
            type="text"
            className="eng-input"
            value={options.titleEn}
            onChange={(e) => onChangeOptions({ titleEn: e.target.value })}
          />
        </div>

        <div>
          <label htmlFor="subtitleFieldSelect" className="eng-label">
            报告说明
          </label>
          <select
            id="subtitleFieldSelect"
            className="eng-input"
            value={options.subtitleField}
            onChange={(e) => onChangeOptions({ subtitleField: e.target.value })}
          >
            <option value="">手动输入</option>
            {prioritizedCfs.map((cf) => (
              <option key={cf.id} value={`cf_${cf.id}`}>
                字段：{cf.name} (自动提取)
              </option>
            ))}
            <option value="project">字段：项目 (自动提取)</option>
            <option value="tracker">字段：类型 (自动提取)</option>
            <option value="assignedTo">字段：责任人 (自动提取)</option>
          </select>

          {!options.subtitleField ? (
            <input
              id="subtitleInput"
              type="text"
              className="eng-input mt-1.5"
              placeholder="输入自定义报告说明"
              value={options.subtitle}
              onChange={(e) => onChangeOptions({ subtitle: e.target.value })}
            />
          ) : (
            <div className="mt-1.5 rounded-md bg-brand-50 px-2.5 py-1.5 text-[11.5px] text-brand-900">
              {subtitleHint}
            </div>
          )}
        </div>
      </section>

      {/* 2. Media Slots & Stat Dimensions */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <h2 className="m-0 text-[13.5px] font-bold text-slate-800">2. 图片槽位与统计</h2>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600">
            通用
          </span>
        </div>

        <div>
          <div className="eng-label">图片槽位</div>
          <div className="flex flex-wrap gap-1.5">
            {availableMediaSlots.map((slot) => {
              const checked = selectedMediaSlotKeys
                ? selectedMediaSlotKeys.includes(slot.key)
                : true;
              return (
                <label
                  key={slot.key}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const current = selectedMediaSlotKeys
                        ? [...selectedMediaSlotKeys]
                        : availableMediaSlots.map((s) => s.key);
                      const next = e.target.checked
                        ? Array.from(new Set([...current, slot.key]))
                        : current.filter((k) => k !== slot.key);
                      onChangeMediaSlots(next);
                    }}
                  />
                  <span>{slot.label}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <div className="eng-label">附加汇总统计</div>
          {availableStatDims.length === 0 ? (
            <span className="text-xs text-slate-400">当前项目无列表型统计维度</span>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {availableStatDims.map((dim) => {
                const checked = selectedStatDimKeys.includes(dim.key);
                return (
                  <label
                    key={dim.key}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? Array.from(new Set([...selectedStatDimKeys, dim.key]))
                          : selectedStatDimKeys.filter((k) => k !== dim.key);
                        onChangeStatDims(next);
                      }}
                    />
                    <span>{dim.label}</span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 3. Group & Export Scope */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <h2 className="m-0 text-[13.5px] font-bold text-slate-800">3. 分组与导出范围</h2>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600">
            通用
          </span>
        </div>

        <div>
          <label htmlFor="groupBySelect" className="eng-label">
            分组维度
          </label>
          <select
            id="groupBySelect"
            className="eng-input"
            value={options.groupBy}
            onChange={(e) => onChangeOptions({ groupBy: e.target.value })}
          >
            <option value="none">不分组</option>
            <option value="project">项目</option>
            <option value="tracker">类型</option>
            <option value="status">状态</option>
            <option value="priority">优先级</option>
            <option value="assignedTo">责任人</option>
            {nonAttCustomFields.map((cf) => (
              <option key={cf.id} value={`cf_${cf.id}`}>
                自定义字段: {cf.name}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={options.splitByGroup}
            onChange={(e) => onChangeOptions({ splitByGroup: e.target.checked })}
          />
          <span>按分组拆分为独立文件 (+ZIP 打包)</span>
        </label>

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={options.includeJournals}
            onChange={(e) => onChangeOptions({ includeJournals: e.target.checked })}
          />
          <span>包含历史处理记录</span>
        </label>

        <div>
          <div className="eng-label">导出格式</div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { value: 'xlsx', label: 'Excel (.xlsx)' },
                { value: 'docx', label: 'Word (.docx)' },
                { value: 'pdf', label: 'PDF (.pdf)' },
              ] as const
            ).map((item) => (
              <label
                key={item.value}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={options.formats.includes(item.value)}
                  onChange={(e) => toggleFormat(item.value, e.target.checked)}
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </div>
      </section>

      <PromptDialog
        open={promptOpen}
        title={promptAsNew ? '另存为新报告方案' : '保存报告方案'}
        label="方案名称"
        defaultValue={options.titleZh.trim() || '我的工程报告方案'}
        placeholder="输入易于识别的方案名称"
        confirmLabel="保存方案"
        onCancel={() => setPromptOpen(false)}
        onSubmit={(name) => {
          setPromptOpen(false);
          onSavePreset(name, promptAsNew);
        }}
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="删除当前本地方案"
        description={`确定删除方案「${activeLocalPreset?.name || ''}」？`}
        confirmLabel="确认删除"
        destructive
        onCancel={() => setDeleteConfirmOpen(false)}
        onConfirm={() => {
          setDeleteConfirmOpen(false);
          onDeletePreset();
        }}
      />

      <ModalDialog
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="导入本地方案 JSON"
        size="sm"
      >
        <JsonDropzone
          label="拖放方案 JSON 文件到此处，或点击选择"
          hint="支持本工作台导出的方案集或单个报告方案 JSON"
          onJsonFile={async (file) => {
            try {
              await onImportPresetsFile(file);
              setImportModalOpen(false);
            } catch (err) {
              notify.error('导入方案失败', err instanceof Error ? err.message : String(err));
            }
          }}
          onError={(msg) => notify.error('无法导入文件', msg)}
        />
      </ModalDialog>
    </aside>
  );
}
