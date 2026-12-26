import { ChevronDown, ChevronUp, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button, DateRangePicker, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { CustomFieldDef, FilterFormState, NamedId, RedmineMetadata } from '@/lib/types';

export interface FilterBarProps {
  metadata: RedmineMetadata | null;
  scopedTrackers: NamedId[];
  nonAttCustomFields: CustomFieldDef[];
  filters: FilterFormState;
  showAllFields: boolean;
  advancedOpen: boolean;
  autoRefresh: boolean;
  dirty: boolean;
  loading: boolean;
  totalMatched: number | null;
  isAdmin: boolean;
  onToggleAdvanced: () => void;
  onToggleShowAllFields: (checked: boolean) => void;
  onToggleAutoRefresh: (checked: boolean) => void;
  onChangeFilter: (patch: Partial<FilterFormState>, immediate?: boolean) => void;
  onChangeCustomField: (cfKey: string, value: string, immediate?: boolean) => void;
  onApply: () => void;
  onReset: () => void;
}

export function FilterBar({
  metadata,
  scopedTrackers,
  nonAttCustomFields,
  filters,
  showAllFields,
  advancedOpen,
  autoRefresh,
  dirty,
  loading,
  totalMatched,
  isAdmin,
  onToggleAdvanced,
  onToggleShowAllFields,
  onToggleAutoRefresh,
  onChangeFilter,
  onChangeCustomField,
  onApply,
  onReset,
}: FilterBarProps) {
  const cfNameMap = new Map(nonAttCustomFields.map((cf) => [`cf_${cf.id}`, cf.name]));

  const advancedActiveCount =
    Object.values(filters.customFieldFilters).filter((v) => v.trim()).length +
    (filters.createdFrom || filters.createdTo ? 1 : 0);

  const chips: Array<{ key: string; label: string; clear: () => void }> = [];

  if (filters.projectId) {
    const p = metadata?.projects.find(
      (x) => x.identifier === filters.projectId || String(x.id) === filters.projectId
    );
    chips.push({
      key: 'project',
      label: `项目: ${p ? `${p.name} (${p.identifier})` : filters.projectId}`,
      clear: () => onChangeFilter({ projectId: '', trackerId: '' }, true),
    });
  }
  if (filters.queryId) {
    const q = metadata?.queries.find((x) => String(x.id) === filters.queryId);
    chips.push({
      key: 'query',
      label: `预设查询: ${q ? `#${q.id} ${q.name}` : filters.queryId}`,
      clear: () => onChangeFilter({ queryId: '' }, true),
    });
  }
  if (filters.statusId && filters.statusId !== '*') {
    const labelMap: Record<string, string> = { open: '未关闭', closed: '已关闭' };
    const statusObj = metadata?.statuses.find((s) => String(s.id) === filters.statusId);
    chips.push({
      key: 'status',
      label: `状态: ${labelMap[filters.statusId] || statusObj?.name || filters.statusId}`,
      clear: () => onChangeFilter({ statusId: '*' }, true),
    });
  }
  if (filters.trackerId) {
    const t = scopedTrackers.find((x) => String(x.id) === filters.trackerId);
    chips.push({
      key: 'tracker',
      label: `类型: ${t?.name || filters.trackerId}`,
      clear: () => onChangeFilter({ trackerId: '' }, true),
    });
  }
  if (filters.priorityId) {
    const pr = metadata?.priorities.find((x) => String(x.id) === filters.priorityId);
    chips.push({
      key: 'priority',
      label: `等级: ${pr?.name || filters.priorityId}`,
      clear: () => onChangeFilter({ priorityId: '' }, true),
    });
  }
  if (filters.issueIdsRaw.trim()) {
    chips.push({
      key: 'issueIds',
      label: `编号: ${filters.issueIdsRaw.trim()}`,
      clear: () => onChangeFilter({ issueIdsRaw: '' }, true),
    });
  }
  Object.entries(filters.customFieldFilters).forEach(([k, v]) => {
    if (v.trim()) {
      chips.push({
        key: k,
        label: `${cfNameMap.get(k) || k}: ${v.trim()}`,
        clear: () => onChangeCustomField(k, '', true),
      });
    }
  });
  if (filters.createdFrom || filters.createdTo) {
    chips.push({
      key: 'dateRange',
      label: `日期: ${filters.createdFrom || '*'} ~ ${filters.createdTo || '*'}`,
      clear: () => onChangeFilter({ createdFrom: '', createdTo: '' }, true),
    });
  }

  const singleScopedProject = !isAdmin && (metadata?.projects.length ?? 0) === 1;

  return (
    <section
      aria-label="数据筛选"
      className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2 className="m-0 text-sm font-bold text-slate-800">数据筛选</h2>
          <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-900">
            匹配 {totalMatched === null ? '-' : totalMatched} 条
          </span>
          {loading ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand-900 border-t-transparent" />
              查询中...
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onToggleAdvanced}>
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {advancedOpen ? '收起高级筛选' : '高级筛选'}
              {advancedActiveCount > 0 ? ` (${advancedActiveCount})` : ''}
            </span>
            {advancedOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>

          <Tooltip content="开启后下拉选择立即查询，输入框停止输入 450ms 后自动查询">
            <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => onToggleAutoRefresh(e.target.checked)}
              />
              <span>自动刷新</span>
            </label>
          </Tooltip>

          <Button variant="outline" size="sm" onClick={onReset}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            重置
          </Button>
          <Button variant="apply" size="sm" onClick={onApply} className="relative">
            {dirty ? (
              <span
                className="h-2 w-2 rounded-full bg-amber-400"
                aria-label="筛选条件已变更"
              />
            ) : null}
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span>查询</span>
          </Button>
        </div>
      </div>

      {/* Primary filter row */}
      <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
        <div>
          <label htmlFor="projectSelect" className="eng-label">
            项目
          </label>
          <select
            id="projectSelect"
            className="eng-input"
            value={filters.projectId}
            onChange={(e) => onChangeFilter({ projectId: e.target.value }, true)}
          >
            {!singleScopedProject ? (
              <option value="">
                {isAdmin
                  ? '全部项目'
                  : `全部已授权项目 (${metadata?.projects.length ?? 0})`}
              </option>
            ) : null}
            {(metadata?.projects || []).map((p) => {
              const val = p.identifier || String(p.id);
              return (
                <option key={val} value={val}>
                  {p.name} ({p.identifier})
                </option>
              );
            })}
          </select>
        </div>

        <div>
          <label htmlFor="querySelect" className="eng-label">
            预设查询
          </label>
          <select
            id="querySelect"
            className="eng-input"
            value={filters.queryId}
            onChange={(e) => onChangeFilter({ queryId: e.target.value }, true)}
          >
            <option value="">不使用</option>
            {(metadata?.queries || []).map((q) => (
              <option key={q.id} value={String(q.id)}>
                #{q.id} {q.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="statusSelect" className="eng-label">
            状态
          </label>
          <select
            id="statusSelect"
            className="eng-input"
            value={filters.statusId}
            onChange={(e) => onChangeFilter({ statusId: e.target.value }, true)}
          >
            <option value="*">全部状态</option>
            <option value="open">未关闭</option>
            <option value="closed">已关闭</option>
            {(metadata?.statuses || []).map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="trackerSelect" className="eng-label">
            类型
          </label>
          <select
            id="trackerSelect"
            className="eng-input"
            value={filters.trackerId}
            onChange={(e) => onChangeFilter({ trackerId: e.target.value }, true)}
          >
            <option value="">全部</option>
            {scopedTrackers.map((t) => (
              <option key={t.id} value={String(t.id)}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="prioritySelect" className="eng-label">
            优先级
          </label>
          <select
            id="prioritySelect"
            className="eng-input"
            value={filters.priorityId}
            onChange={(e) => onChangeFilter({ priorityId: e.target.value }, true)}
          >
            <option value="">全部</option>
            {(metadata?.priorities || []).map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="issueIdsInput" className="eng-label">
            指定编号
          </label>
          <input
            id="issueIdsInput"
            type="text"
            className="eng-input"
            placeholder="如 934,932 或 17854"
            value={filters.issueIdsRaw}
            onChange={(e) => onChangeFilter({ issueIdsRaw: e.target.value }, false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onApply();
              }
            }}
          />
        </div>
      </div>

      {/* Collapsible Advanced Custom Fields + Date Range */}
      {advancedOpen ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">自定义字段与创建日期</span>
            <Tooltip content="勾选后显示当前实例所有项目的全部自定义字段，否则仅显示当前项目/类型启用的字段">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAllFields}
                  onChange={(e) => onToggleShowAllFields(e.target.checked)}
                />
                <span>显示全站字段</span>
              </label>
            </Tooltip>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
            {nonAttCustomFields.length === 0 ? (
              <div className="text-xs text-slate-400 col-span-full sm:col-span-2 flex items-center">
                当前项目未启用自定义文本/列表字段
              </div>
            ) : (
              nonAttCustomFields.map((cf) => {
                const key = `cf_${cf.id}`;
                const val = filters.customFieldFilters[key] || '';
                return (
                  <div key={key}>
                    <label htmlFor={`filter-${key}`} className="eng-label truncate">
                      {cf.name}
                    </label>
                    {cf.possible_values && cf.possible_values.length > 0 ? (
                      <select
                        id={`filter-${key}`}
                        className="eng-input"
                        value={val}
                        onChange={(e) => onChangeCustomField(key, e.target.value, true)}
                      >
                        <option value="">全部</option>
                        {cf.possible_values.map((pv) => (
                          <option key={pv.value} value={pv.value}>
                            {pv.label || pv.value}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`filter-${key}`}
                        type={cf.field_format === 'date' ? 'date' : 'text'}
                        className="eng-input"
                        placeholder={`按 ${cf.name} 筛选`}
                        value={val}
                        onChange={(e) =>
                          onChangeCustomField(key, e.target.value, cf.field_format === 'date')
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            onApply();
                          }
                        }}
                      />
                    )}
                  </div>
                );
              })
            )}

            <div className={cn(nonAttCustomFields.length > 0 ? 'lg:col-span-2' : 'sm:col-span-2')}>
              <span className="eng-label">创建日期范围</span>
              <DateRangePicker
                from={filters.createdFrom}
                to={filters.createdTo}
                onChange={({ from, to }) =>
                  onChangeFilter({ createdFrom: from, createdTo: to }, true)
                }
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* Active Filter Chips */}
      {chips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
          <span className="font-semibold text-slate-500">已生效:</span>
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1 rounded-full border border-brand-100 bg-brand-50 px-2.5 py-0.5 text-[11.5px] font-medium text-brand-900"
            >
              <span>{chip.label}</span>
              <button
                type="button"
                onClick={chip.clear}
                aria-label={`移除筛选条件 ${chip.label}`}
                className="rounded-full p-0.5 hover:bg-brand-100 cursor-pointer"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={onReset}
            className="ml-1 text-xs font-semibold text-brand-700 hover:underline cursor-pointer"
          >
            清空全部
          </button>
        </div>
      ) : null}
    </section>
  );
}
