import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildConnectionDraft,
  commitLocalConnection,
  getScopedLocalPresets,
  hasConnectionCredentials,
  importLocalPresetsFromJson,
  loadLocalConnections,
  removeLocalConnection,
  saveLocalConnections,
} from './storage';
import { STORAGE_KEYS, type RedmineConnection } from './types';

describe('storage compatibility & security contracts', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('isolates sessionOnly credentials into sessionStorage and never persists them in localStorage', () => {
    const conn = buildConnectionDraft([], {
      name: 'Public PC Redmine',
      url: 'https://redmine.example.com/',
      authType: 'basic',
      username: 'manager1',
      password: 'top-secret-password',
      isDefault: true,
      sessionOnly: true,
    });

    saveLocalConnections([conn]);

    const rawLocal = localStorage.getItem(STORAGE_KEYS.connections) || '';
    expect(rawLocal).not.toContain('top-secret-password');

    const loaded = loadLocalConnections();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].password).toBe('top-secret-password');
    expect(hasConnectionCredentials(loaded[0])).toBe(true);

    // Simulate browser restart clearing sessionStorage
    sessionStorage.clear();
    const afterRestart = loadLocalConnections();
    expect(afterRestart[0].password).toBe('');
    expect(hasConnectionCredentials(afterRestart[0])).toBe(false);
  });

  it('deduplicates connections by normalized URL + authType + username and promotes default on removal', () => {
    const first: RedmineConnection = buildConnectionDraft([], {
      name: 'Prod A',
      url: 'https://REDMINE.example.com///',
      authType: 'apiKey',
      apiKey: 'key-123',
      isDefault: true,
      sessionOnly: false,
    });
    const { list: list1 } = commitLocalConnection([], first);

    const second = buildConnectionDraft(list1, {
      name: 'Prod A Renamed',
      url: 'https://redmine.example.com',
      authType: 'apiKey',
      apiKey: '',
      isDefault: true,
      sessionOnly: false,
    });
    const { list: list2 } = commitLocalConnection(list1, second);

    expect(list2).toHaveLength(1);
    expect(list2[0].name).toBe('Prod A Renamed');
    expect(list2[0].apiKey).toBe('key-123');

    const other = buildConnectionDraft(list2, {
      name: 'Staging',
      url: 'https://staging.example.com',
      authType: 'apiKey',
      apiKey: 'key-456',
      isDefault: false,
      sessionOnly: false,
    });
    const { list: list3 } = commitLocalConnection(list2, other);
    expect(list3).toHaveLength(2);

    const remaining = removeLocalConnection(list3, list2[0].id);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].isDefault).toBe(true);
  });

  it('imports both preset bundle JSON and single preset JSON and scopes by Redmine URL', () => {
    const bundleJson = JSON.stringify({
      version: 1,
      presets: [
        {
          id: 'p-1',
          name: '项目 A 周报',
          redmineUrl: 'https://redmine.a.com',
          options: { titleZh: '项目 A 周报' },
        },
        {
          id: 'p-2',
          name: '项目 B 周报',
          redmineUrl: 'https://redmine.b.com',
          options: { titleZh: '项目 B 周报' },
        },
      ],
    });

    const res1 = importLocalPresetsFromJson(bundleJson, 'https://redmine.a.com');
    expect(res1.importedCount).toBe(2);
    expect(res1.scopedPresets.map((p) => p.id)).toEqual(['p-1']);
    expect(getScopedLocalPresets('https://redmine.b.com').map((p) => p.id)).toEqual(['p-2']);

    // Single preset JSON (Redmine plugin preset_json interop)
    const singleJson = JSON.stringify({
      name: '单方案导入',
      options: { titleZh: '单方案标题' },
    });
    const res2 = importLocalPresetsFromJson(singleJson, 'https://redmine.a.com');
    expect(res2.importedCount).toBe(1);
    expect(res2.scopedPresets.some((p) => p.name === '单方案导入')).toBe(true);
  });
});
