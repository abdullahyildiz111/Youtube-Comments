const MINUTE_MS = 60_000;

/** Fixed one-minute windows, one per client. */
export class MinuteLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly limit: number) {}

  allow(key: string, now = Date.now()): boolean {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + MINUTE_MS });
      return true;
    }
    if (bucket.count >= this.limit) return false;
    bucket.count += 1;
    return true;
  }

  prune(now = Date.now()): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}

// How much of an ISO date names the period.
const PERIODS = { day: 10, month: 7 };

/** Counts per UTC day or month. Held in memory, so a restart starts again. */
export class UsageCounter {
  private period = '';
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly limit: number,
    private readonly per: keyof typeof PERIODS = 'day',
  ) {}

  private roll(now: number): void {
    const period = new Date(now).toISOString().slice(0, PERIODS[this.per]);
    if (period === this.period) return;
    this.period = period;
    this.counts.clear();
  }

  /** Counts all of `amount` or, when that would pass the limit, none of it. */
  take(key: string, amount = 1, now = Date.now()): boolean {
    this.roll(now);
    const used = this.counts.get(key) ?? 0;
    if (used + amount > this.limit) return false;
    this.counts.set(key, used + amount);
    return true;
  }

  /** Counts calls of the owner's account, which no limit stops. */
  takeUnlimited(key: string, amount = 1, now = Date.now()): void {
    this.roll(now);
    this.counts.set(key, (this.counts.get(key) ?? 0) + amount);
  }

  /** Gives back what was not used after all. */
  refund(key: string, amount = 1, now = Date.now()): void {
    this.roll(now);
    const used = this.counts.get(key) ?? 0;
    if (used > 0) this.counts.set(key, Math.max(0, used - amount));
  }
}
