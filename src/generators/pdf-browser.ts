import puppeteer, { Browser, Page } from 'puppeteer-core';

export interface PdfBrowserPoolOptions {
  /** Close idle browser after this many ms with 0 active pages (default: PDF_BROWSER_IDLE_MS or 120000; 0 closes immediately) */
  idleTimeoutMs?: number;
  /** Recycle browser after this many completed renders to curb Chromium memory growth (default: PDF_BROWSER_MAX_USES or 50; 0 disables) */
  maxUses?: number;
  /** Max concurrent pages rendering PDFs at once (default: PDF_MAX_CONCURRENT_PAGES or 2) */
  maxConcurrentPages?: number;
  /** Custom launcher (primarily for unit tests) */
  launcher?: (executablePath: string) => Promise<Browser>;
}

export interface PdfBrowserStats {
  connected: boolean;
  activePages: number;
  queuedPages: number;
  completedRenders: number;
  launchCount: number;
  maxConcurrentPages: number;
}

const DEFAULT_IDLE_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_USES = 50;
const DEFAULT_MAX_CONCURRENT_PAGES = 2;

function parseNonNegativeIntEnv(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function defaultLaunchBrowser(executablePath: string): Promise<Browser> {
  return puppeteer.launch({
    executablePath,
    headless: true,
    protocolTimeout: 300_000,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-extensions',
      '--font-render-hinting=none',
      '--allow-file-access-from-files',
    ],
  });
}

export class PdfBrowserPool {
  private browser: Browser | null = null;
  private executablePath: string | null = null;
  private launchPromise: Promise<Browser> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private activePages = 0;
  private completedRenders = 0;
  private launchCount = 0;
  private recyclePending = false;
  private readonly waiters: Array<() => void> = [];

  private readonly idleTimeoutMs: number;
  private readonly maxUses: number;
  private readonly maxConcurrentPages: number;
  private readonly launcher: (executablePath: string) => Promise<Browser>;

  constructor(options?: PdfBrowserPoolOptions) {
    this.idleTimeoutMs =
      options?.idleTimeoutMs ??
      parseNonNegativeIntEnv(process.env.PDF_BROWSER_IDLE_MS, DEFAULT_IDLE_TIMEOUT_MS);
    this.maxUses =
      options?.maxUses ??
      parseNonNegativeIntEnv(process.env.PDF_BROWSER_MAX_USES, DEFAULT_MAX_USES);
    this.maxConcurrentPages = Math.max(
      1,
      options?.maxConcurrentPages ??
        parseNonNegativeIntEnv(process.env.PDF_MAX_CONCURRENT_PAGES, DEFAULT_MAX_CONCURRENT_PAGES)
    );
    this.launcher = options?.launcher ?? defaultLaunchBrowser;
  }

  public getStats(): PdfBrowserStats {
    return {
      connected: Boolean(this.browser?.connected),
      activePages: this.activePages,
      queuedPages: this.waiters.length,
      completedRenders: this.completedRenders,
      launchCount: this.launchCount,
      maxConcurrentPages: this.maxConcurrentPages,
    };
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleClose(): void {
    this.clearIdleTimer();
    if (this.activePages > 0 || !this.browser) return;

    if (this.idleTimeoutMs === 0) {
      void this.close();
      return;
    }

    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.activePages === 0 && this.waiters.length === 0) {
        void this.close();
      }
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  private acquireSlot(): Promise<void> {
    if (this.activePages < this.maxConcurrentPages) {
      this.activePages++;
      this.clearIdleTimer();
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.activePages++;
        this.clearIdleTimer();
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    this.activePages = Math.max(0, this.activePages - 1);

    if (this.activePages === 0 && this.recyclePending) {
      this.recyclePending = false;
      void this.close().finally(() => {
        this.drainWaiters();
      });
      return;
    }

    this.drainWaiters();

    if (this.activePages === 0 && this.waiters.length === 0) {
      this.scheduleIdleClose();
    }
  }

  private drainWaiters(): void {
    while (this.activePages < this.maxConcurrentPages && this.waiters.length > 0) {
      const next = this.waiters.shift()!;
      next();
    }
  }

  private async getOrLaunchBrowser(executablePath: string): Promise<Browser> {
    if (
      this.browser &&
      this.browser.connected &&
      this.executablePath === executablePath &&
      !this.recyclePending
    ) {
      return this.browser;
    }

    if (this.launchPromise && this.executablePath === executablePath) {
      return this.launchPromise;
    }

    // Close stale browser if executable path changed or disconnected
    if (this.browser && (!this.browser.connected || this.executablePath !== executablePath)) {
      await this.close();
    }

    this.executablePath = executablePath;
    const launching = this.launcher(executablePath)
      .then((b) => {
        this.browser = b;
        this.completedRenders = 0;
        this.launchCount++;
        b.once('disconnected', () => {
          if (this.browser === b) {
            this.browser = null;
            this.clearIdleTimer();
          }
        });
        return b;
      })
      .finally(() => {
        if (this.launchPromise === launching) {
          this.launchPromise = null;
        }
      });

    this.launchPromise = launching;
    return launching;
  }

  public async withPage<T>(executablePath: string, fn: (page: Page) => Promise<T>): Promise<T> {
    await this.acquireSlot();
    let page: Page | null = null;
    let browserBroken = false;

    try {
      const browser = await this.getOrLaunchBrowser(executablePath);
      page = await browser.newPage();
      const result = await fn(page);
      this.completedRenders++;
      if (this.maxUses > 0 && this.completedRenders >= this.maxUses) {
        this.recyclePending = true;
      }
      return result;
    } catch (err) {
      if (!this.browser?.connected) {
        browserBroken = true;
      }
      throw err;
    } finally {
      if (page) {
        await page.close().catch(() => {});
      }
      if (browserBroken) {
        this.browser = null;
      }
      this.releaseSlot();
    }
  }

  public async close(): Promise<void> {
    this.clearIdleTimer();
    const pendingLaunch = this.launchPromise;
    if (pendingLaunch) {
      try {
        const b = await pendingLaunch;
        if (this.browser === b) {
          this.browser = null;
        }
        await b.close().catch(() => {});
      } catch {
        // Launch already failed
      }
      return;
    }

    const current = this.browser;
    this.browser = null;
    if (current) {
      await current.close().catch(() => {});
    }
  }
}

let defaultPool: PdfBrowserPool | null = null;

function getDefaultPool(): PdfBrowserPool {
  if (!defaultPool) {
    defaultPool = new PdfBrowserPool();
  }
  return defaultPool;
}

export function withPdfPage<T>(executablePath: string, fn: (page: Page) => Promise<T>): Promise<T> {
  return getDefaultPool().withPage(executablePath, fn);
}

export function closeSharedPdfBrowser(): Promise<void> {
  if (!defaultPool) return Promise.resolve();
  return defaultPool.close();
}

export function getPdfBrowserStats(): PdfBrowserStats {
  return getDefaultPool().getStats();
}
