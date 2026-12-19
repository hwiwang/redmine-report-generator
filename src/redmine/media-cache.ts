import fs from 'node:fs/promises';
import path from 'node:path';

export interface MediaCacheCleanupOptions {
  /** Evict attachment cache entries not accessed/modified within this TTL (ms). 0 disables TTL eviction. */
  ttlMs?: number;
  /** Evict least-recently-used entries when total cache size exceeds this limit (bytes). 0 disables size eviction. */
  maxBytes?: number;
  /** Protect entries touched within this recent window (ms) to avoid deleting files being read by active exports. Default: 60_000. */
  activeGraceMs?: number;
  /** Override current timestamp (ms), primarily for deterministic unit testing. */
  nowMs?: number;
}

export interface MediaCacheCleanupResult {
  scannedEntries: number;
  totalBytesBefore: number;
  totalBytesAfter: number;
  removedByTtl: number;
  removedBySize: number;
  freedBytes: number;
  elapsedMs: number;
}

export interface MediaCacheSchedulerOptions extends MediaCacheCleanupOptions {
  /** Periodic cleanup interval in ms. 0 disables the scheduler. */
  intervalMs?: number;
  /** Delay before first automatic sweep after server startup (ms). Default: 30_000. */
  initialDelayMs?: number;
}

export interface MediaCacheSchedulerHandle {
  stop: () => void;
  runNow: () => Promise<MediaCacheCleanupResult>;
}

interface CacheEntryInfo {
  dirPath: string;
  sizeBytes: number;
  lastUsedMs: number;
}

const DEFAULT_TTL_DAYS = 14;
const DEFAULT_MAX_MB = 1024;
const DEFAULT_INTERVAL_MINUTES = 60;
const DEFAULT_ACTIVE_GRACE_MS = 60_000;
const DEFAULT_INITIAL_DELAY_MS = 30_000;

const activeCleanups = new Map<string, Promise<MediaCacheCleanupResult>>();

function parseNonNegativeNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function getMediaCacheCleanupConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env
): Required<Pick<MediaCacheSchedulerOptions, 'ttlMs' | 'maxBytes' | 'intervalMs'>> {
  const ttlDays = parseNonNegativeNumber(env.MEDIA_CACHE_TTL_DAYS, DEFAULT_TTL_DAYS);
  const maxMb = parseNonNegativeNumber(env.MEDIA_CACHE_MAX_MB, DEFAULT_MAX_MB);
  const intervalMin = parseNonNegativeNumber(
    env.MEDIA_CACHE_CLEANUP_INTERVAL_MINUTES,
    DEFAULT_INTERVAL_MINUTES
  );

  return {
    ttlMs: Math.round(ttlDays * 24 * 3600 * 1000),
    maxBytes: Math.round(maxMb * 1024 * 1024),
    intervalMs: Math.round(intervalMin * 60 * 1000),
  };
}

/**
 * Best-effort mtime update on cache hit so LRU eviction works reliably
 * even on filesystems mounted with noatime/relatime.
 */
export function touchCacheEntry(filePath: string): void {
  const now = new Date();
  void fs.utimes(filePath, now, now).catch(() => {
    // Ignore transient ENOENT / permission errors
  });
}

async function inspectAttachmentDir(dirPath: string): Promise<CacheEntryInfo | null> {
  try {
    const dirStat = await fs.stat(dirPath);
    if (!dirStat.isDirectory()) return null;

    const files = await fs.readdir(dirPath, { withFileTypes: true });
    let sizeBytes = 0;
    let lastUsedMs = dirStat.mtimeMs;

    for (const entry of files) {
      if (!entry.isFile()) continue;
      try {
        const st = await fs.stat(path.join(dirPath, entry.name));
        sizeBytes += st.size;
        if (st.mtimeMs > lastUsedMs) {
          lastUsedMs = st.mtimeMs;
        }
      } catch {
        // File may have been removed concurrently
      }
    }

    return { dirPath, sizeBytes, lastUsedMs };
  } catch {
    return null;
  }
}

async function collectCacheEntries(cacheDir: string): Promise<CacheEntryInfo[]> {
  const entries: CacheEntryInfo[] = [];

  let instanceDirs;
  try {
    instanceDirs = await fs.readdir(cacheDir, { withFileTypes: true });
  } catch {
    return entries;
  }

  for (const inst of instanceDirs) {
    if (!inst.isDirectory()) continue;
    const attachmentsRoot = path.join(cacheDir, inst.name, 'attachments');

    let attDirs;
    try {
      attDirs = await fs.readdir(attachmentsRoot, { withFileTypes: true });
    } catch {
      continue;
    }

    // Inspect attachment directories in bounded batches to avoid EMFILE
    const batchSize = 32;
    for (let i = 0; i < attDirs.length; i += batchSize) {
      const slice = attDirs.slice(i, i + batchSize).filter((d) => d.isDirectory());
      const inspected = await Promise.all(
        slice.map((d) => inspectAttachmentDir(path.join(attachmentsRoot, d.name)))
      );
      for (const info of inspected) {
        if (info) entries.push(info);
      }
    }
  }

  return entries;
}

async function runCleanupInternal(
  cacheDir: string,
  options?: MediaCacheCleanupOptions
): Promise<MediaCacheCleanupResult> {
  const t0 = Date.now();
  const envCfg = getMediaCacheCleanupConfigFromEnv();
  const ttlMs = options?.ttlMs ?? envCfg.ttlMs;
  const maxBytes = options?.maxBytes ?? envCfg.maxBytes;
  const activeGraceMs = options?.activeGraceMs ?? DEFAULT_ACTIVE_GRACE_MS;
  const nowMs = options?.nowMs ?? Date.now();

  if (ttlMs <= 0 && maxBytes <= 0) {
    return {
      scannedEntries: 0,
      totalBytesBefore: 0,
      totalBytesAfter: 0,
      removedByTtl: 0,
      removedBySize: 0,
      freedBytes: 0,
      elapsedMs: Date.now() - t0,
    };
  }

  const entries = await collectCacheEntries(cacheDir);
  const totalBytesBefore = entries.reduce((sum, e) => sum + e.sizeBytes, 0);

  let remainingBytes = totalBytesBefore;
  let removedByTtl = 0;
  let removedBySize = 0;
  let freedBytes = 0;

  const survivors: CacheEntryInfo[] = [];

  // Phase 1: TTL expiration
  for (const entry of entries) {
    const ageMs = nowMs - entry.lastUsedMs;
    const isProtected = activeGraceMs > 0 && ageMs < activeGraceMs;

    if (ttlMs > 0 && !isProtected && ageMs > ttlMs) {
      try {
        await fs.rm(entry.dirPath, { recursive: true, force: true });
        removedByTtl++;
        freedBytes += entry.sizeBytes;
        remainingBytes -= entry.sizeBytes;
        continue;
      } catch {
        // Keep in survivors if deletion failed
      }
    }
    survivors.push(entry);
  }

  // Phase 2: Max capacity LRU eviction (oldest lastUsedMs first)
  if (maxBytes > 0 && remainingBytes > maxBytes) {
    survivors.sort((a, b) => a.lastUsedMs - b.lastUsedMs);

    for (const entry of survivors) {
      if (remainingBytes <= maxBytes) break;
      const ageMs = nowMs - entry.lastUsedMs;
      if (activeGraceMs > 0 && ageMs < activeGraceMs) {
        continue;
      }
      try {
        await fs.rm(entry.dirPath, { recursive: true, force: true });
        removedBySize++;
        freedBytes += entry.sizeBytes;
        remainingBytes -= entry.sizeBytes;
      } catch {
        // Ignore deletion failure and continue
      }
    }
  }

  return {
    scannedEntries: entries.length,
    totalBytesBefore,
    totalBytesAfter: Math.max(0, remainingBytes),
    removedByTtl,
    removedBySize,
    freedBytes,
    elapsedMs: Date.now() - t0,
  };
}

/**
 * Cleans up expired (TTL) and excess (LRU by maxBytes) attachment directories under `cacheDir`.
 * Deduplicates concurrent runs targeting the same cacheDir.
 */
export function cleanupMediaCache(
  cacheDir: string,
  options?: MediaCacheCleanupOptions
): Promise<MediaCacheCleanupResult> {
  const key = path.resolve(cacheDir);
  const existing = activeCleanups.get(key);
  if (existing) return existing;

  const promise = runCleanupInternal(key, options).finally(() => {
    activeCleanups.delete(key);
  });
  activeCleanups.set(key, promise);
  return promise;
}

export function startMediaCacheCleanupScheduler(
  cacheDir: string,
  options?: MediaCacheSchedulerOptions
): MediaCacheSchedulerHandle {
  const envCfg = getMediaCacheCleanupConfigFromEnv();
  const intervalMs = options?.intervalMs ?? envCfg.intervalMs;
  const initialDelayMs = options?.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;

  const runNow = async (): Promise<MediaCacheCleanupResult> => {
    const result = await cleanupMediaCache(cacheDir, options);
    if (result.removedByTtl > 0 || result.removedBySize > 0) {
      const freedMb = (result.freedBytes / (1024 * 1024)).toFixed(2);
      const afterMb = (result.totalBytesAfter / (1024 * 1024)).toFixed(2);
      console.log(
        `[media-cache] Cleanup removed ${result.removedByTtl} expired + ${result.removedBySize} LRU entries, freed ${freedMb} MB (remaining ${afterMb} MB, ${result.elapsedMs}ms)`
      );
    }
    return result;
  };

  if (intervalMs <= 0) {
    return { stop: () => {}, runNow };
  }

  let intervalTimer: ReturnType<typeof setInterval> | null = null;
  let initialTimer: ReturnType<typeof setTimeout> | null = null;

  initialTimer = setTimeout(() => {
    void runNow().catch((err) => {
      console.error('[media-cache] Cleanup error:', err);
    });
  }, initialDelayMs);
  initialTimer.unref?.();

  intervalTimer = setInterval(() => {
    void runNow().catch((err) => {
      console.error('[media-cache] Cleanup error:', err);
    });
  }, intervalMs);
  intervalTimer.unref?.();

  return {
    stop: () => {
      if (initialTimer) clearTimeout(initialTimer);
      if (intervalTimer) clearInterval(intervalTimer);
    },
    runNow,
  };
}
