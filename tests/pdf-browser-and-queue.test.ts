import { EventEmitter } from 'node:events';
import type { Browser, Page } from 'puppeteer-core';
import { describe, expect, it, vi } from 'vitest';
import { PdfBrowserPool } from '../src/generators/pdf-browser.js';
import { ReportJobQueue } from '../src/server/job-queue.js';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeBrowser() {
  const emitter = new EventEmitter();
  let connected = true;
  let closedCount = 0;
  let pagesCreated = 0;
  let pagesClosed = 0;

  const browser = {
    get connected() {
      return connected;
    },
    once: (event: string, listener: (...args: unknown[]) => void) => {
      emitter.once(event, listener);
      return browser;
    },
    newPage: async () => {
      pagesCreated++;
      const pageId = pagesCreated;
      return {
        pageId,
        close: async () => {
          pagesClosed++;
        },
      } as unknown as Page;
    },
    close: async () => {
      if (!connected) return;
      connected = false;
      closedCount++;
      emitter.emit('disconnected');
    },
    simulateCrash: () => {
      connected = false;
      emitter.emit('disconnected');
    },
    getMetrics: () => ({ connected, closedCount, pagesCreated, pagesClosed }),
  };

  return browser;
}

describe('PdfBrowserPool', () => {
  it('reuses a single browser across concurrent renders and enforces maxConcurrentPages', async () => {
    const fakeBrowsers: Array<ReturnType<typeof createFakeBrowser>> = [];
    const launcher = vi.fn(async () => {
      const b = createFakeBrowser();
      fakeBrowsers.push(b);
      return b as unknown as Browser;
    });

    const pool = new PdfBrowserPool({
      idleTimeoutMs: 5000,
      maxUses: 50,
      maxConcurrentPages: 2,
      launcher,
    });

    const d1 = createDeferred();
    const d2 = createDeferred();
    const d3 = createDeferred();

    let inFlight = 0;
    let peakInFlight = 0;
    const order: string[] = [];

    const runTask = (name: string, gate: ReturnType<typeof createDeferred<void>>) =>
      pool.withPage('/fake/chrome', async () => {
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        order.push(`start:${name}`);
        await gate.promise;
        inFlight--;
        order.push(`end:${name}`);
        return name;
      });

    const p1 = runTask('t1', d1);
    const p2 = runTask('t2', d2);
    const p3 = runTask('t3', d3);

    // Wait a tick for t1 and t2 to enter while t3 queues
    await new Promise((r) => setTimeout(r, 20));
    expect(launcher).toHaveBeenCalledTimes(1);
    expect(pool.getStats().activePages).toBe(2);
    expect(pool.getStats().queuedPages).toBe(1);

    d1.resolve();
    await p1;
    await new Promise((r) => setTimeout(r, 20));
    expect(pool.getStats().activePages).toBe(2);
    expect(pool.getStats().queuedPages).toBe(0);

    d2.resolve();
    d3.resolve();
    const [r2, r3] = await Promise.all([p2, p3]);
    expect([r2, r3]).toEqual(['t2', 't3']);
    expect(peakInFlight).toBe(2);
    expect(launcher).toHaveBeenCalledTimes(1);
    expect(fakeBrowsers[0].getMetrics().pagesCreated).toBe(3);
    expect(fakeBrowsers[0].getMetrics().pagesClosed).toBe(3);
    expect(order.indexOf('start:t3')).toBeGreaterThan(order.indexOf('end:t1'));

    await pool.close();
    expect(fakeBrowsers[0].getMetrics().closedCount).toBe(1);
  });

  it('recycles browser after maxUses and closes automatically after idleTimeoutMs', async () => {
    const fakeBrowsers: Array<ReturnType<typeof createFakeBrowser>> = [];
    const launcher = vi.fn(async () => {
      const b = createFakeBrowser();
      fakeBrowsers.push(b);
      return b as unknown as Browser;
    });

    const pool = new PdfBrowserPool({
      idleTimeoutMs: 60,
      maxUses: 2,
      maxConcurrentPages: 2,
      launcher,
    });

    await pool.withPage('/fake/chrome', async () => 'r1');
    await pool.withPage('/fake/chrome', async () => 'r2');
    // After 2nd render (maxUses=2), browser should be recycled
    await new Promise((r) => setTimeout(r, 15));
    expect(fakeBrowsers[0].getMetrics().closedCount).toBe(1);

    // 3rd render should launch a fresh browser instance
    await pool.withPage('/fake/chrome', async () => 'r3');
    expect(launcher).toHaveBeenCalledTimes(2);
    expect(pool.getStats().connected).toBe(true);

    // Wait past idleTimeoutMs -> 2nd browser closes automatically
    await new Promise((r) => setTimeout(r, 100));
    expect(fakeBrowsers[1].getMetrics().closedCount).toBe(1);
    expect(pool.getStats().connected).toBe(false);
  });

  it('recovers cleanly when the shared browser disconnects unexpectedly', async () => {
    const fakeBrowsers: Array<ReturnType<typeof createFakeBrowser>> = [];
    const launcher = vi.fn(async () => {
      const b = createFakeBrowser();
      fakeBrowsers.push(b);
      return b as unknown as Browser;
    });

    const pool = new PdfBrowserPool({
      idleTimeoutMs: 5000,
      maxUses: 50,
      maxConcurrentPages: 2,
      launcher,
    });

    await pool.withPage('/fake/chrome', async () => 'ok1');
    fakeBrowsers[0].simulateCrash();
    expect(pool.getStats().connected).toBe(false);

    await pool.withPage('/fake/chrome', async () => 'ok2');
    expect(launcher).toHaveBeenCalledTimes(2);
    expect(pool.getStats().connected).toBe(true);

    await pool.close();
  });
});

describe('ReportJobQueue', () => {
  it('enforces maxConcurrency, queues overflow in FIFO order, updates positions, and rejects when full', async () => {
    const queue = new ReportJobQueue({ maxConcurrency: 2, maxQueue: 2 });

    const gates = [createDeferred(), createDeferred(), createDeferred(), createDeferred()];
    const started: string[] = [];
    const posUpdates: Array<{ job: string; position: number }> = [];

    const makeTask = (idx: number) => async () => {
      await gates[idx].promise;
    };

    const r1 = queue.enqueue(makeTask(0), { onStart: () => started.push('j1') });
    const r2 = queue.enqueue(makeTask(1), { onStart: () => started.push('j2') });
    const r3 = queue.enqueue(makeTask(2), {
      onStart: () => started.push('j3'),
      onQueuePositionChange: (position) => posUpdates.push({ job: 'j3', position }),
    });
    const r4 = queue.enqueue(makeTask(3), {
      onStart: () => started.push('j4'),
      onQueuePositionChange: (position) => posUpdates.push({ job: 'j4', position }),
    });
    const r5 = queue.enqueue(async () => {});

    expect(r1.accepted && r1.startedImmediately && r1.queuePosition === 0).toBe(true);
    expect(r2.accepted && r2.startedImmediately && r2.queuePosition === 0).toBe(true);
    expect(r3.accepted && !r3.startedImmediately && r3.queuePosition === 1).toBe(true);
    expect(r4.accepted && !r4.startedImmediately && r4.queuePosition === 2).toBe(true);
    expect(r5.accepted).toBe(false);
    expect(r5.queuePosition).toBe(-1);
    expect(queue.getStats()).toEqual({ running: 2, queued: 2, maxConcurrency: 2, maxQueue: 2 });

    // Finish j1 -> j3 starts, j4 moves from position 2 to position 1
    gates[0].resolve();
    await new Promise((r) => setTimeout(r, 20));
    expect(started).toEqual(['j1', 'j2', 'j3']);
    expect(posUpdates).toEqual([{ job: 'j4', position: 1 }]);
    expect(queue.getStats()).toEqual({ running: 2, queued: 1, maxConcurrency: 2, maxQueue: 2 });

    // Finish j2 -> j4 starts
    gates[1].resolve();
    await new Promise((r) => setTimeout(r, 20));
    expect(started).toEqual(['j1', 'j2', 'j3', 'j4']);
    expect(queue.getStats()).toEqual({ running: 2, queued: 0, maxConcurrency: 2, maxQueue: 2 });

    // Finish remaining tasks -> idle
    gates[2].resolve();
    gates[3].resolve();
    await new Promise((r) => setTimeout(r, 20));
    expect(queue.getStats()).toEqual({ running: 0, queued: 0, maxConcurrency: 2, maxQueue: 2 });
  });

  it('releases slot even when a running task throws an unhandled error', async () => {
    const queue = new ReportJobQueue({ maxConcurrency: 1, maxQueue: 2 });
    let secondStarted = false;

    queue.enqueue(async () => {
      throw new Error('boom');
    });
    queue.enqueue(
      async () => {
        secondStarted = true;
      },
      {}
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(secondStarted).toBe(true);
    expect(queue.getStats().running).toBe(0);
  });
});
