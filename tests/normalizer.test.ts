import { describe, expect, it } from 'vitest';
import { buildReportDataset, splitDatasetByGroup } from '../src/redmine/normalizer.js';
import { RedmineIssue, RedmineMetadata, ReportOptions } from '../src/redmine/types.js';

const mockMetadata: RedmineMetadata = {
  user: { id: 7, login: 'engineer01', name: 'Engineer' },
  projects: [{ id: 1, identifier: 'demo-project', name: 'Punch' }],
  trackers: [{ id: 1, name: 'FWD Punch' }],
  statuses: [
    { id: 1, name: 'New', is_closed: false },
    { id: 5, name: 'Closed', is_closed: true },
  ],
  priorities: [
    { id: 3, name: 'C' },
    { id: 4, name: 'B' },
  ],
  queries: [],
  customFields: [
    { id: 1, name: 'Sub Sys No.', field_format: 'list' },
    { id: 3, name: 'Area', field_format: 'list' },
    { id: 10, name: 'As-found picture', field_format: 'attachment' },
    { id: 9, name: 'Closed picture', field_format: 'attachment' },
  ],
};

const sampleIssues: RedmineIssue[] = [
  {
    id: 2,
    project: { id: 1, name: 'Punch' },
    tracker: { id: 1, name: 'FWD Punch' },
    status: { id: 1, name: 'New', is_closed: false },
    priority: { id: 4, name: 'B' },
    author: { id: 1, name: 'A' },
    subject: 'Issue 2',
    created_on: '2026-11-20T08:00:00Z',
    updated_on: '2026-11-20T08:00:00Z',
    custom_fields: [
      { id: 1, name: 'Sub Sys No.', value: '1.1.10' },
      { id: 3, name: 'Area', value: 'Area-200 Process' },
      { id: 10, name: 'As-found picture', value: '100' },
      { id: 9, name: 'Closed picture', value: '' },
    ],
  },
  {
    id: 1,
    project: { id: 1, name: 'Punch' },
    tracker: { id: 1, name: 'FWD Punch' },
    status: { id: 5, name: 'Closed', is_closed: true },
    priority: { id: 3, name: 'C' },
    author: { id: 1, name: 'A' },
    subject: 'Issue 1',
    created_on: '2026-11-20T08:00:00Z',
    updated_on: '2026-11-20T08:00:00Z',
    custom_fields: [
      { id: 1, name: 'Sub Sys No.', value: '1.1.02' },
      { id: 3, name: 'Area', value: 'Area-100 Loading' },
    ],
  },
];

describe('normalizer', () => {
  it('computes dynamic breakdowns, sorts groups naturally, discovers attachment slots, and splits cleanly', () => {
    const options: ReportOptions = {
      titleZh: '通用测试报告',
      titleEn: 'Universal Test Report',
      groupBy: 'cf_1',
      splitByGroup: true,
      includeJournals: false,
      formats: ['xlsx'],
      columns: [
        { key: 'id', labelZh: '编号', labelEn: 'ID' },
        { key: 'cf_1', labelZh: 'Sub Sys No.', labelEn: 'Sub Sys No.' },
      ],
    };

    const dataset = buildReportDataset(sampleIssues, new Map(), mockMetadata, options, 'https://redmine.example.com');

    expect(dataset.stats.total).toBe(2);
    expect(dataset.stats.openCount).toBe(1);
    expect(dataset.stats.closedCount).toBe(1);
    expect(dataset.stats.closureRate).toBe('50.0%');

    // Dynamic breakdown should automatically pick Area (cf_3) since Sub Sys No. (cf_1) is groupBy
    expect(dataset.stats.customBreakdowns).toHaveLength(1);
    expect(dataset.stats.customBreakdowns[0].key).toBe('cf_3');

    // Dynamic media slots should discover cf_10 (As-found) and cf_9 (Closed)
    expect(dataset.mediaSlotDefs.map((s) => s.key)).toEqual(['cf_10', 'cf_9']);

    // Natural sort: 1.1.02 before 1.1.10
    expect(dataset.groups.map((g) => g.key)).toEqual(['1.1.02', '1.1.10']);
    // Attachment CF (id=10) should not appear in text customFieldsList
    expect(dataset.issues[0].customFieldsList.some((c) => c.id === 10)).toBe(false);

    const splits = splitDatasetByGroup(dataset, 'cf_1');
    expect(splits).toHaveLength(2);
    expect(splits[0].dataset.stats.total).toBe(1);
    expect(splits[0].dataset.stats.closureRate).toBe('100.0%');
    expect(splits[0].dataset.stats.customBreakdowns).toHaveLength(1);
    expect(splits[1].dataset.stats.closureRate).toBe('0.0%');
  });

  it('dynamically binds subtitle to selected field (Unit / Sub Sys No.) and humanizes filterSummary without cf_ID or Project/Status noise', () => {
    const unitOptions: ReportOptions = {
      titleZh: 'Unit 绑定测试',
      titleEn: 'Unit Binding Test',
      subtitle: '默认手动说明',
      subtitleField: 'cf_3',
      groupBy: 'cf_3',
      splitByGroup: true,
      includeJournals: false,
      formats: ['xlsx'],
      columns: [{ key: 'id', labelZh: '编号', labelEn: 'ID' }],
      filterSummary: 'cf_3=Area-200 Process',
    };

    const unitDataset = buildReportDataset(sampleIssues, new Map(), mockMetadata, unitOptions, 'https://redmine.example.com');
    expect(unitDataset.subtitle).toBe('Area：Area-100 Loading / Area-200 Process');
    expect(unitDataset.filterSummary).toBe('Area：Area-200 Process');

    const splits = splitDatasetByGroup(unitDataset, 'cf_3');
    expect(splits[0].dataset.subtitle).toBe('Area：Area-100 Loading');
    expect(splits[1].dataset.subtitle).toBe('Area：Area-200 Process');

    const subSysDataset = buildReportDataset(
      [sampleIssues[0]],
      new Map(),
      mockMetadata,
      {
        ...unitOptions,
        subtitleField: 'cf_1',
        filterSummary: '',
      },
      'https://redmine.example.com'
    );
    expect(subSysDataset.subtitle).toBe('Sub Sys No.：1.1.10');
    expect(subSysDataset.filterSummary).toBe('Sub Sys No.：1.1.10');
  });
});
