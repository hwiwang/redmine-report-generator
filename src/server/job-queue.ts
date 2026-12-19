export interface ReportJobQueueOptions {
  /** Max concurrently executing report jobs (default: REPORT_MAX_CONCURRENCY or 2, min 1) */
  maxConcurrency?: number;
  /** Max waiting jobs in queue (default: REPORT_MAX_QUEUE or 20, min 0) */
  maxQueue?: number;
}

export interface ReportJobQueueStats {
  running: number;
  queued: number;
  maxConcurrency: number;
  maxQueue: number;
}

export interface EnqueueTaskHooks {
  /** Called when a queued task moves up in the queue (1-based position) */
  onQueuePositionChange?: (position: number, running: number) => void;
  /** Called right before the task begins executing */
  onStart?: () => void;
}

export interface EnqueueResult {
  accepted: boolean;
  startedImmediately: boolean;
  /** 0 if started immediately; 1-based position if queued; -1 if rejected */
  queuePosition: number;
  stats: ReportJobQueueStats;
}

interface QueuedEntry {
  task: () => Promise<void>;
  hooks?: EnqueueTaskHooks;
}

const DEFAULT_MAX_CONCURRENCY = 2;
const DEFAULT_MAX_QUEUE = 20;

function parseIntEnv(raw: string | undefined, fallback: number, min: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
}

export class ReportJobQueue {
  public readonly maxConcurrency: number;
  public readonly maxQueue: number;
  private running = 0;
  private readonly queue: QueuedEntry[] = [];

  constructor(options?: ReportJobQueueOptions) {
    this.maxConcurrency = Math.max(
      1,
      options?.maxConcurrency ??
        parseIntEnv(process.env.REPORT_MAX_CONCURRENCY, DEFAULT_MAX_CONCURRENCY, 1)
    );
    this.maxQueue = Math.max(
      0,
      options?.maxQueue ?? parseIntEnv(process.env.REPORT_MAX_QUEUE, DEFAULT_MAX_QUEUE, 0)
    );
  }

  public getStats(): ReportJobQueueStats {
    return {
      running: this.running,
      queued: this.queue.length,
      maxConcurrency: this.maxConcurrency,
      maxQueue: this.maxQueue,
    };
  }

  public enqueue(task: () => Promise<void>, hooks?: EnqueueTaskHooks): EnqueueResult {
    if (this.running < this.maxConcurrency) {
      this.startEntry({ task, hooks });
      return {
        accepted: true,
        startedImmediately: true,
        queuePosition: 0,
        stats: this.getStats(),
      };
    }

    if (this.queue.length >= this.maxQueue) {
      return {
        accepted: false,
        startedImmediately: false,
        queuePosition: -1,
        stats: this.getStats(),
      };
    }

    this.queue.push({ task, hooks });
    const queuePosition = this.queue.length;
    return {
      accepted: true,
      startedImmediately: false,
      queuePosition,
      stats: this.getStats(),
    };
  }

  private startEntry(entry: QueuedEntry): void {
    this.running++;
    try {
      entry.hooks?.onStart?.();
    } catch {
      // Ignore hook errors
    }

    Promise.resolve()
      .then(() => entry.task())
      .catch(() => {
        // Task is responsible for its own error handling
      })
      .finally(() => {
        this.running = Math.max(0, this.running - 1);
        this.drainNext();
      });
  }

  private drainNext(): void {
    if (this.running >= this.maxConcurrency || this.queue.length === 0) {
      return;
    }

    const next = this.queue.shift()!;
    // Notify remaining queued tasks of their updated position
    for (let i = 0; i < this.queue.length; i++) {
      try {
        this.queue[i].hooks?.onQueuePositionChange?.(i + 1, this.running + 1);
      } catch {
        // Ignore hook errors
      }
    }

    this.startEntry(next);
  }
}
