import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ReportFilter, ReportOptions } from '../redmine/types.js';
import { getDataDir } from './runtime-paths.js';

export interface ReportPreset {
  id: string;
  name: string;
  description?: string;
  connectionId?: string;
  projectId?: string;
  filter: Partial<ReportFilter>;
  options: Partial<ReportOptions>;
  updatedAt: string;
}

export interface UpsertPresetInput {
  id?: string;
  name: string;
  description?: string;
  connectionId?: string;
  projectId?: string;
  filter: Partial<ReportFilter>;
  options: Partial<ReportOptions>;
}

function getPresetsFilePath(): string {
  return path.join(getDataDir(), 'presets.json');
}

function slugifyId(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || `preset-${crypto.randomUUID().slice(0, 6)}`;
}

async function readPresetsRaw(): Promise<ReportPreset[]> {
  try {
    const raw = await fs.readFile(getPresetsFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as { presets?: ReportPreset[] };
    return Array.isArray(parsed.presets) ? parsed.presets : [];
  } catch {
    return [];
  }
}

async function writePresetsRaw(presets: ReportPreset[]): Promise<void> {
  const filePath = getPresetsFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify({ presets }, null, 2), 'utf8');
}

export async function listPresets(connectionId?: string): Promise<ReportPreset[]> {
  const all = await readPresetsRaw();
  if (!connectionId) return all;
  return all.filter((p) => !p.connectionId || p.connectionId === connectionId);
}

export async function getPresetById(id: string): Promise<ReportPreset | null> {
  const all = await readPresetsRaw();
  return all.find((p) => p.id === id) ?? null;
}

export async function upsertPreset(input: UpsertPresetInput): Promise<ReportPreset> {
  const all = await readPresetsRaw();
  const id = input.id?.trim() || slugifyId(input.name);
  const record: ReportPreset = {
    id,
    name: input.name.trim(),
    description: input.description?.trim() || '',
    connectionId: input.connectionId?.trim() || undefined,
    projectId: input.projectId?.trim() || undefined,
    filter: input.filter ?? {},
    options: input.options ?? {},
    updatedAt: new Date().toISOString(),
  };

  const idx = all.findIndex((p) => p.id === id);
  if (idx >= 0) {
    all[idx] = record;
  } else {
    all.push(record);
  }
  await writePresetsRaw(all);
  return record;
}

export async function deletePreset(id: string): Promise<void> {
  const all = await readPresetsRaw();
  const filtered = all.filter((p) => p.id !== id);
  if (filtered.length === all.length) {
    throw new Error(`Preset '${id}' not found.`);
  }
  await writePresetsRaw(filtered);
}
