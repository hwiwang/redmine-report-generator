import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDataDir } from './runtime-paths.js';

export interface RedmineConnection {
  id: string;
  name: string;
  url: string;
  apiKey: string;
  companyName?: string;
  projectTitle?: string;
  isDefault?: boolean;
}

export interface MaskedRedmineConnection {
  id: string;
  name: string;
  url: string;
  apiKeyMasked: string;
  hasApiKey: boolean;
  companyName?: string;
  projectTitle?: string;
  isDefault?: boolean;
}

export interface UpsertConnectionInput {
  id?: string;
  name: string;
  url: string;
  apiKey?: string;
  companyName?: string;
  projectTitle?: string;
  isDefault?: boolean;
}

function getConnectionsFilePath(): string {
  return path.join(getDataDir(), 'connections.json');
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function toMaskedConnection(conn: RedmineConnection): MaskedRedmineConnection {
  return {
    id: conn.id,
    name: conn.name,
    url: conn.url,
    apiKeyMasked: maskApiKey(conn.apiKey),
    hasApiKey: Boolean(conn.apiKey?.trim()),
    companyName: conn.companyName,
    projectTitle: conn.projectTitle,
    isDefault: conn.isDefault,
  };
}

function slugifyId(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || `conn-${crypto.randomUUID().slice(0, 6)}`;
}

async function readConnectionsRaw(): Promise<RedmineConnection[]> {
  const filePath = getConnectionsFilePath();
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as { connections?: RedmineConnection[] };
    if (Array.isArray(parsed.connections) && parsed.connections.length > 0) {
      return parsed.connections;
    }
  } catch {
    // Seed starter sites below
  }

  const envUrl = (process.env.REDMINE_URL || 'https://redmine.example.com').replace(/\/+$/, '');
  const envKey = (process.env.REDMINE_API_KEY || '').trim();
  const seeded: RedmineConnection[] = envKey
    ? [
        {
          id: 'default',
          name: process.env.PROJECT_TITLE || 'Default Redmine',
          url: envUrl,
          apiKey: envKey,
          companyName: process.env.COMPANY_NAME || 'Engineering Co.',
          projectTitle: process.env.PROJECT_TITLE || 'Engineering Project',
          isDefault: true,
        },
      ]
    : [
        {
          id: 'primary',
          name: 'Primary Redmine',
          url: 'https://redmine.example.com',
          apiKey: '',
          companyName: 'Engineering Co.',
          projectTitle: 'Engineering Project',
          isDefault: true,
        },
        {
          id: 'secondary',
          name: 'Secondary Redmine',
          url: 'https://redmine-secondary.example.com',
          apiKey: '',
          companyName: 'Engineering Co.',
          projectTitle: 'Secondary Project',
          isDefault: false,
        },
      ];

  await writeConnectionsRaw(seeded);
  return seeded;
}

async function writeConnectionsRaw(connections: RedmineConnection[]): Promise<void> {
  const filePath = getConnectionsFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify({ connections }, null, 2), 'utf8');
}

export async function listConnections(): Promise<RedmineConnection[]> {
  return readConnectionsRaw();
}

export async function listMaskedConnections(): Promise<MaskedRedmineConnection[]> {
  const list = await readConnectionsRaw();
  return list.map(toMaskedConnection);
}

export async function getConnectionById(id: string): Promise<RedmineConnection | null> {
  const list = await readConnectionsRaw();
  return list.find((c) => c.id === id) ?? null;
}

export async function getDefaultConnection(): Promise<RedmineConnection | null> {
  const list = await readConnectionsRaw();
  return list.find((c) => c.isDefault) ?? list[0] ?? null;
}

export async function upsertConnection(input: UpsertConnectionInput): Promise<MaskedRedmineConnection> {
  const list = await readConnectionsRaw();
  const cleanUrl = input.url.trim().replace(/\/+$/, '');
  const id = input.id?.trim() || slugifyId(input.name);
  const existingIdx = list.findIndex((c) => c.id === id);

  let nextApiKey = input.apiKey?.trim() ?? '';
  if (!nextApiKey && existingIdx >= 0) {
    nextApiKey = list[existingIdx].apiKey;
  }
  if (!nextApiKey) {
    throw new Error('API Key is required for a new Redmine connection.');
  }

  const record: RedmineConnection = {
    id,
    name: input.name.trim(),
    url: cleanUrl,
    apiKey: nextApiKey,
    companyName: input.companyName?.trim() || 'Engineering Co.',
    projectTitle: input.projectTitle?.trim() || input.name.trim(),
    isDefault: Boolean(input.isDefault),
  };

  if (record.isDefault) {
    for (const c of list) c.isDefault = false;
  }

  if (existingIdx >= 0) {
    list[existingIdx] = record;
  } else {
    if (list.length === 0) record.isDefault = true;
    list.push(record);
  }

  await writeConnectionsRaw(list);
  return toMaskedConnection(record);
}

export async function deleteConnection(id: string): Promise<void> {
  const list = await readConnectionsRaw();
  const filtered = list.filter((c) => c.id !== id);
  if (filtered.length === list.length) {
    throw new Error(`Connection '${id}' not found.`);
  }
  if (filtered.length > 0 && !filtered.some((c) => c.isDefault)) {
    filtered[0].isDefault = true;
  }
  await writeConnectionsRaw(filtered);
}
