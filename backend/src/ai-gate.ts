import { AiError, stopError } from './errors.js';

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

export interface CallOptions {
  signal?: AbortSignal;
  /**
   * For the many calls that read a long thread. They wait as long as it takes,
   * and always leave a slot to the requests that are a single call.
   */
  patient?: boolean;
}

/**
 * Decides when an AI call may start. Requests wait their turn in order, and
 * one that could not start soon is turned away at once instead of holding the
 * user, and everybody behind them, for minutes.
 */
export class AiGate {
  private active = 0;
  private activePatient = 0;
  private nextStartAt = 0;
  private waiting: Waiter[] = [];
  private patient: Waiter[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: AiGateOptions) {}

  async run<T>(
    task: () => Promise<T>,
    { signal, patient = false }: CallOptions = {},
  ): Promise<T> {
    await this.enter(patient, signal);
    try {
      return await task();
    } finally {
      this.active -= 1;
      if (patient) this.activePatient -= 1;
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

  private enter(patient: boolean, signal?: AbortSignal): Promise<void> {
    const { gapMs, maxQueue, maxWaitMs } = this.options;
    const now = Date.now();
    const earliestStart =
      Math.max(now, this.nextStartAt) + this.waiting.length * gapMs;

    if (signal?.aborted) return Promise.reject(stopError(signal));
    if (!patient && (this.waiting.length >= maxQueue || earliestStart - now > maxWaitMs)) {
      return Promise.reject(this.busy());
    }

    return new Promise((resolve, reject) => {
      const queue = patient ? this.patient : this.waiting;
      const leave = () => {
        signal?.removeEventListener('abort', cancel);
        const place = queue.indexOf(waiter);
        if (place >= 0) queue.splice(place, 1);
      };
      const cancel = () => waiter.fail(stopError(signal!));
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
      queue.push(waiter);
      this.advance();
    });
  }

  /** The next call that may take a free slot. */
  private next(): Waiter | undefined {
    const { maxConcurrent } = this.options;
    if (this.active >= maxConcurrent) return undefined;
    if (this.waiting[0]) return this.waiting[0];
    return this.activePatient < Math.max(1, maxConcurrent - 1) ? this.patient[0] : undefined;
  }

  private advance(): void {
    clearTimeout(this.timer);
    const now = Date.now();

    for (const waiter of [...this.waiting]) {
      if (waiter.deadline < Math.max(now, this.nextStartAt)) waiter.fail(this.busy());
    }

    let next = this.next();
    while (next && this.nextStartAt <= Date.now()) {
      this.active += 1;
      if (next === this.patient[0]) this.activePatient += 1;
      this.nextStartAt = Date.now() + this.options.gapMs;
      next.start();
      next = this.next();
    }

    const wakeAt = Math.min(
      next ? this.nextStartAt : Infinity,
      this.waiting[0] ? this.waiting[0].deadline + 1 : Infinity,
    );
    if (wakeAt === Infinity) return;
    this.timer = setTimeout(() => this.advance(), Math.max(1, wakeAt - Date.now()));
  }
}
