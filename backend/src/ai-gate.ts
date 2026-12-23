import { AiError } from './errors.js';

interface Waiter {
  start: () => void;
  fail: (error: AiError) => void;
  deadline: number;
}

export interface AiGateOptions {
  maxConcurrent: number;
  /** Time between two starts. */
  gapMs: number;
  maxQueue: number;
  maxWaitMs: number;
}

/**
 * Decides when an AI call may start. Requests wait their turn in order, and
 * one that could not start soon is turned away at once instead of holding the
 * user, and everybody behind them, for minutes.
 */
export class AiGate {
  private active = 0;
  private nextStartAt = 0;
  private waiting: Waiter[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: AiGateOptions) {}

  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.enter(signal);
    try {
      return await task();
    } finally {
      this.active -= 1;
      this.advance();
    }
  }

  /** The AI service returned a rate limit, so nothing may start for a while. */
  pause(ms: number): void {
    this.nextStartAt = Math.max(this.nextStartAt, Date.now() + ms);
    this.advance();
  }

  private busy(): AiError {
    return new AiError('BUSY', '', Math.max(1_000, this.nextStartAt - Date.now()));
  }

  private enter(signal?: AbortSignal): Promise<void> {
    const { gapMs, maxQueue, maxWaitMs } = this.options;
    const now = Date.now();
    const earliestStart =
      Math.max(now, this.nextStartAt) + this.waiting.length * gapMs;

    if (signal?.aborted) return Promise.reject(new AiError('CANCELLED'));
    if (this.waiting.length >= maxQueue || earliestStart - now > maxWaitMs) {
      return Promise.reject(this.busy());
    }

    return new Promise((resolve, reject) => {
      const leave = () => {
        signal?.removeEventListener('abort', cancel);
        this.waiting = this.waiting.filter((other) => other !== waiter);
      };
      const cancel = () => waiter.fail(new AiError('CANCELLED'));
      const waiter: Waiter = {
        start: () => {
          leave();
          resolve();
        },
        fail: (error) => {
          leave();
          reject(error);
        },
        deadline: now + maxWaitMs,
      };
      signal?.addEventListener('abort', cancel, { once: true });
      this.waiting.push(waiter);
      this.advance();
    });
  }

  private advance(): void {
    clearTimeout(this.timer);
    const now = Date.now();

    for (const waiter of [...this.waiting]) {
      if (waiter.deadline < Math.max(now, this.nextStartAt)) waiter.fail(this.busy());
    }

    while (this.waiting.length > 0 && this.active < this.options.maxConcurrent) {
      if (this.nextStartAt > Date.now()) break;
      this.active += 1;
      this.nextStartAt = Date.now() + this.options.gapMs;
      this.waiting[0]?.start();
    }

    const next = this.waiting[0];
    if (!next) return;
    const wakeAt =
      this.active < this.options.maxConcurrent
        ? Math.min(this.nextStartAt, next.deadline + 1)
        : next.deadline + 1;
    this.timer = setTimeout(() => this.advance(), Math.max(1, wakeAt - Date.now()));
  }
}
