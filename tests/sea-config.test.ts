import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listExcelTemplates } from '../src/config/excel-templates.js';
import { listMaskedConnections } from '../src/config/connections.js';

describe('runtime-paths & keyless starter seeding', () => {
  const origHome = process.env.REDMINE_STUDIO_HOME;
  const origApiKey = process.env.REDMINE_API_KEY;
  let tmpHome = '';

  afterEach(async () => {
    if (origHome === undefined) delete process.env.REDMINE_STUDIO_HOME;
    else process.env.REDMINE_STUDIO_HOME = origHome;
    if (origApiKey === undefined) delete process.env.REDMINE_API_KEY;
    else process.env.REDMINE_API_KEY = origApiKey;

    if (tmpHome) {
      await fs.rm(tmpHome, { recursive: true, force: true });
      tmpHome = '';
    }
  });

  it('seeds keyless starter connections without exposing secrets when user data dir is fresh', async () => {
    tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'redmine-sea-home-'));
    process.env.REDMINE_STUDIO_HOME = tmpHome;
    delete process.env.REDMINE_API_KEY;

    const conns = await listMaskedConnections();
    expect(conns.length).toBeGreaterThanOrEqual(2);
    expect(conns.every((c) => c.hasApiKey === false && c.apiKeyMasked === '')).toBe(true);
    expect(conns.some((c) => c.url.includes('redmine.example.com'))).toBe(true);

    const templates = await listExcelTemplates();
    expect(templates.some((t) => t.id === 'sancha-siding')).toBe(true);
  });
});

