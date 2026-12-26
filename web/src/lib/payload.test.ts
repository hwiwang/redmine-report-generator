import { describe, expect, it } from 'vitest';
import { buildStarterLayout } from './designer-model';
import { buildAutoColumns, collectReportPayload, parseIssueIds } from './payload';
import {
  DEFAULT_COVER_SIGNATURES,
  type CustomFieldDef,
  type FilterFormState,
  type RedmineMetadata,
  type WorkbenchOptionsState,
} from './types';

const META: RedmineMetadata = {
  projects: [{ id: 1, name: 'Plant A', identifier: 'plant-a' }],
  trackers: [{ id: 2, name: 'Finding' }],
  statuses: [{ id: 3, name: 'Open' }],
  priorities: [{ id: 4, name: 'High' }],
  queries: [{ id: 5, name: 'Weekly Open' }],
  customFields: [{ id: 10, name: 'Unit', field_format: 'list' }],
};

describe('payload builder & filter contracts', () => {
  it('parses comma/space/Chinese-comma separated issue IDs safely', () => {
    expect(parseIssueIds('934, 932，17854  abc -1 0')).toEqual([934, 932, 17854]);
    expect(parseIssueIds('   ')).toBeUndefined();
  });

  it('builds report payload with overrideIssueIds and fallback cover signatures', () => {
    const cfs: CustomFieldDef[] = [{ id: 10, name: 'Unit', field_format: 'list' }];
    const filters: FilterFormState = {
      projectId: 'plant-a',
      queryId: '5',
      statusId: 'open',
      trackerId: '2',
      priorityId: '4',
      issueIdsRaw: '100,101',
      createdFrom: '2026-01-01',
      createdTo: '2026-01-31',
      customFieldFilters: { cf_10: '101' },
    };
    const options: WorkbenchOptionsState = {
      titleZh: '工程问题周报',
      titleEn: 'Weekly Report',
      subtitle: '',
      subtitleField: 'cf_10',
      groupBy: 'cf_10',
      splitByGroup: true,
      includeJournals: true,
      formats: ['xlsx', 'pdf'],
      excelTemplate: 'sancha-siding',
      unitProjectName: '101',
      coverSignatures: ['', '审核', ''],
      coverSignAutoFillFirst: true,
    };

    const payload = collectReportPayload({
      metadata: META,
      scopedCustomFields: cfs,
      filters,
      options,
      activePresetId: '__auto__',
      columns: buildAutoColumns(cfs, 'plant-a'),
      selectedMediaSlots: [{ key: '__attachments', label: '其他附件图' }],
      selectedStatDims: [{ key: 'cf_10', label: 'Unit' }],
      designerEnabled: false,
      designerLayout: buildStarterLayout('standard', cfs),
      overrideIssueIds: [901, 902],
    });

    expect(payload.filter.issueIds).toEqual([901, 902]);
    expect(payload.filter.createdFrom).toBe('2026-01-01');
    expect(payload.filter.customFieldFilters).toEqual({ cf_10: '101' });
    expect(payload.options.coverSignatures).toEqual([
      DEFAULT_COVER_SIGNATURES[0],
      '审核',
      DEFAULT_COVER_SIGNATURES[2],
    ]);
    expect(payload.options.templateLayout).toBeUndefined();
    expect(payload.options.filterSummary).toContain('编号：901,902');
    expect(payload.options.filterSummary).toContain('Unit：101');
  });
});
