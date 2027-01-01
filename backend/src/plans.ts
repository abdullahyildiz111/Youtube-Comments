import { createHash } from 'node:crypto';

/** `legacy` is the one paid plan that was sold before January 2027. It has what Pro has. */
export type PlanId = 'free' | 'starter' | 'pro' | 'unlimited' | 'legacy';

export const SOLD_PLANS = ['starter', 'pro', 'unlimited'] as const;
export type SoldPlan = (typeof SOLD_PLANS)[number];

export interface Plan {
  name: string;
  /** US dollars a month. Only text and order here: Polar decides what is charged. */
  price: number;
  /** Videos that can be summarized per calendar month (UTC). Null means no limit. */
  videos: number | null;
  canExport: boolean;
}

export const PLANS: Record<PlanId, Plan> = {
  free: { name: 'Free', price: 0, videos: 5, canExport: false },
  starter: { name: 'Starter', price: 5, videos: 300, canExport: false },
  pro: { name: 'Pro', price: 15, videos: 3_000, canExport: true },
  unlimited: { name: 'Unlimited', price: 75, videos: null, canExport: true },
  legacy: { name: 'Pro', price: 7.99, videos: 3_000, canExport: true },
};

/** Where people ask for more than the plans have. */
export const ENTERPRISE_EMAIL = 'support@youtubemore.com';

/**
 * Summaries people can try before they sign in. The extension counts these, and
 * the API limits each address, so nothing about visitors has to be stored.
 */
export const GUEST_SUMMARIES = 3;

export function isSoldPlan(value: unknown): value is SoldPlan {
  return (SOLD_PLANS as readonly unknown[]).includes(value);
}

/**
 * Stands for one video in the list of what a person summarized in a month. It is
 * enough to count each video once, and does not say which video it was.
 */
export function videoCode(userId: string, month: string, videoId: string): string {
  return createHash('sha256')
    .update([userId, month, videoId].join(':'))
    .digest('base64url')
    .slice(0, 12);
}

export function monthKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 7);
}

/** First moment of the next UTC month, when the counts start again. */
export function nextMonth(now = Date.now()): string {
  const date = new Date(now);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString();
}
