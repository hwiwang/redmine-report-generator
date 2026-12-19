import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanupMediaCache,
  getMediaCacheCleanupConfigFromEnv,
  touchCacheEntry,
} from '../src/redmine/media-cache.js';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function createFakeCacheEntry(
  cacheDir: string,
  instanceKey: string,
  attachmentId: number,
  sizeBytes: number,
  mtimeMs: number
): Promise<string> {
  const attDir = path.join(cacheDir, instanceKey, 'attachments', String(attachmentId));
  await fs.mkdir(attDir, { recursive: true });
  const rawPath = path.join(attDir, 'raw.bin');
  const metaPath = path.join(attDir, 'meta.json');
  const payloadSize = Math.max(0, sizeBytes - 16);
  await fs.writeFile(rawPath, Buffer.alloc(payloadSize, 1));
  await fs.writeFile(metaPath, '{"id":123456789}');

  const ts = new Date(mtimeMs);
  await fs.utimes(rawPath, ts, ts);
  await fs.utimes(metaPath, ts, ts);
  await fs.utimes(attDir, ts, ts);
  return attDir;
}

async function dirExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

describe('Media Disk Cache Cleanup (TTL + Max Capacity LRU)', () => {
  it('evicts entries older than ttlMs while preserving recent and active-grace entries', async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'redmine-cache-ttl-'));
    tempDirs.push(cacheDir);

    const now = Date.now();
    const dayMs = 24 * 3600 * 1000;

    const oldDir = await createFakeCacheEntry(cacheDir, 'inst-a', 101, 4096, now - 20 * dayMs);
    const freshDir = await createFakeCacheEntry(cacheDir, 'inst-a', 102, 4096, now - 2 * dayMs);
    const activeDir = await createFakeCacheEntry(cacheDir, 'inst-b', 103, 4096, now - 5_000);

    const result = await cleanupMediaCache(cacheDir, {
      ttlMs: 14 * dayMs,
      maxBytes: 0,
      activeGraceMs: 60_000,
      nowMs: now,
    });

    expect(result.scannedEntries).toBe(3);
    expect(result.removedByTtl).toBe(1);
    expect(result.removedBySize).toBe(0);
    expect(result.freedBytes).toBeGreaterThanOrEqual(4000);
    expect(await dirExists(oldDir)).toBe(false);
    expect(await dirExists(freshDir)).toBe(true);
    expect(await dirExists(activeDir)).toBe(true);
  });

  it('evicts least-recently-used entries first when total size exceeds maxBytes', async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'redmine-cache-lru-'));
    tempDirs.push(cacheDir);

    const now = Date.now();
    const hourMs = 3600 * 1000;

    // 3 entries of ~10KB each across two instances (total ~30KB)
    const oldestDir = await createFakeCacheEntry(cacheDir, 'inst-a', 201, 10_000, now - 10 * hourMs);
    const middleDir = await createFakeCacheEntry(cacheDir, 'inst-b', 202, 10_000, now - 5 * hourMs);
    const newestDir = await createFakeCacheEntry(cacheDir, 'inst-a', 203, 10_000, now - 1 * hourMs);

    // Limit to 15KB -> oldest (201) and middle (202) should be evicted, newest (203) kept
    const result = await cleanupMediaCache(cacheDir, {
      ttlMs: 0,
      maxBytes: 15_000,
      activeGraceMs: 60_000,
      nowMs: now,
    });

    expect(result.scannedEntries).toBe(3);
    expect(result.removedByTtl).toBe(0);
    expect(result.removedBySize).toBe(2);
    expect(result.totalBytesAfter).toBeLessThanOrEqual(15_000);
    expect(await dirExists(oldestDir)).toBe(false);
    expect(await dirExists(middleDir)).toBe(false);
    expect(await dirExists(newestDir)).toBe(true);
  });

  it('respects activeGraceMs and touchCacheEntry to protect recently accessed items', async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'redmine-cache-touch-'));
    tempDirs.push(cacheDir);

    const now = Date.now();
    const hourMs = 3600 * 1000;

    const touchedDir = await createFakeCacheEntry(cacheDir, 'inst-a', 301, 10_000, now - 20 * hourMs);
    const untouchedDir = await createFakeCacheEntry(cacheDir, 'inst-a', 302, 10_000, now - 5 * hourMs);

    // Touch 301's meta.json to simulate a fresh cache hit
    touchCacheEntry(path.join(touchedDir, 'meta.json'));
    await new Promise((r) => setTimeout(r, 30));

    const result = await cleanupMediaCache(cacheDir, {
      ttlMs: 0,
      maxBytes: 12_000,
      activeGraceMs: 60_000,
    });

    expect(result.removedBySize).toBe(1);
    expect(await dirExists(touchedDir)).toBe(true);
    expect(await dirExists(untouchedDir)).toBe(false);
  });

  it('parses environment configuration with sensible defaults and zero-disable support', () => {
    const defaults = getMediaCacheCleanupConfigFromEnv({});
    expect(defaults.ttlMs).toBe(14 * 24 * 3600 * 1000);
    expect(defaults.maxBytes).toBe(1024 * 1024 * 1024);
    expect(defaults.intervalMs).toBe(60 * 60 * 1000);

    const custom = getMediaCacheCleanupConfigFromEnv({
      MEDIA_CACHE_TTL_DAYS: '7',
      MEDIA_CACHE_MAX_MB: '512',
      MEDIA_CACHE_CLEANUP_INTERVAL_MINUTES: '0',
    });
    expect(custom.ttlMs).toBe(7 * 24 * 3600 * 1000);
    expect(custom.maxBytes).toBe(512 * 1024 * 1024);
    expect(custom.intervalMs).toBe(0);
  });
});
