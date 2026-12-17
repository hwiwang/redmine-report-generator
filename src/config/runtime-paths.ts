import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as sea from 'node:sea';

export function isSeaRuntime(): boolean {
  try {
    return sea.isSea();
  } catch {
    return false;
  }
}

export function getUserDataDir(): string {
  const override = process.env.REDMINE_STUDIO_HOME?.trim();
  if (override) {
    return path.resolve(override);
  }
  if (isSeaRuntime()) {
    const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'RedmineReportStudio');
  }
  return process.cwd();
}

export function getDataDir(): string {
  return path.join(getUserDataDir(), 'data');
}

export function getCacheDir(): string {
  const envCache = process.env.CACHE_DIR?.trim();
  if (envCache && !isSeaRuntime()) {
    return path.resolve(process.cwd(), envCache);
  }
  return path.join(getUserDataDir(), isSeaRuntime() ? 'cache' : envCache || '.cache');
}

export function getOutputDir(): string {
  const envOut = process.env.OUTPUT_DIR?.trim();
  if (envOut && !isSeaRuntime()) {
    return path.resolve(process.cwd(), envOut);
  }
  return path.join(getUserDataDir(), envOut || 'output');
}

function normalizeAssetKey(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

export function hasAsset(relPath: string): boolean {
  const key = normalizeAssetKey(relPath);
  if (isSeaRuntime()) {
    const overridePath = path.join(getUserDataDir(), key);
    if (existsSync(overridePath)) return true;
    return sea.getAssetKeys().includes(key);
  }
  return existsSync(path.resolve(process.cwd(), key));
}

export async function readAssetText(relPath: string): Promise<string> {
  const key = normalizeAssetKey(relPath);
  if (isSeaRuntime()) {
    const overridePath = path.join(getUserDataDir(), key);
    try {
      return await fs.readFile(overridePath, 'utf8');
    } catch {
      return sea.getAsset(key, 'utf8');
    }
  }
  return fs.readFile(path.resolve(process.cwd(), key), 'utf8');
}

export async function readAssetBuffer(relPath: string): Promise<Buffer> {
  const key = normalizeAssetKey(relPath);
  if (isSeaRuntime()) {
    const overridePath = path.join(getUserDataDir(), key);
    try {
      return await fs.readFile(overridePath);
    } catch {
      return Buffer.from(new Uint8Array(sea.getAsset(key)));
    }
  }
  return fs.readFile(path.resolve(process.cwd(), key));
}

export async function listAssetsUnder(prefixDir: string): Promise<string[]> {
  const normPrefix = `${normalizeAssetKey(prefixDir).replace(/\/+$/, '')}/`;
  const names = new Set<string>();

  if (isSeaRuntime()) {
    for (const key of sea.getAssetKeys()) {
      if (key.startsWith(normPrefix)) {
        const rest = key.slice(normPrefix.length);
        if (rest && !rest.includes('/')) {
          names.add(rest);
        }
      }
    }
    try {
      const localEntries = await fs.readdir(path.join(getUserDataDir(), normPrefix));
      for (const e of localEntries) names.add(e);
    } catch {
      // Optional user override directory does not exist
    }
  } else {
    try {
      const localEntries = await fs.readdir(path.resolve(process.cwd(), normPrefix));
      for (const e of localEntries) names.add(e);
    } catch {
      // Directory does not exist
    }
  }

  return Array.from(names).sort();
}

export async function extractSeaNativeAssets(): Promise<string | null> {
  if (!isSeaRuntime()) return null;

  const keys = sea.getAssetKeys();
  const nativePrefix = 'native/win32-x64/';
  const nativeKeys = keys.filter((k) => k.startsWith(nativePrefix));
  if (nativeKeys.length === 0) return null;

  let buildId = 'v1';
  if (keys.includes('native/build-id.txt')) {
    buildId = sea.getAsset('native/build-id.txt', 'utf8').trim() || 'v1';
  }

  const nativeDir = path.join(getUserDataDir(), 'native', buildId);
  await fs.mkdir(nativeDir, { recursive: true });

  for (const key of nativeKeys) {
    const filename = key.slice(nativePrefix.length);
    if (!filename || filename.includes('/')) continue;
    const dest = path.join(nativeDir, filename);
    const raw = Buffer.from(sea.getRawAsset(key));
    let needsWrite = true;
    try {
      const st = await fs.stat(dest);
      if (st.size === raw.length) needsWrite = false;
    } catch {
      needsWrite = true;
    }
    if (needsWrite) {
      await fs.writeFile(dest, raw);
    }
  }

  const currentPath = process.env.PATH || '';
  if (!currentPath.split(path.delimiter).includes(nativeDir)) {
    process.env.PATH = `${nativeDir}${path.delimiter}${currentPath}`;
  }

  const sharpNodePath = path.join(nativeDir, 'sharp-win32-x64.node');
  (globalThis as Record<string, unknown>).__REDMINE_SHARP_NATIVE_PATH__ = sharpNodePath;
  return nativeDir;
}

