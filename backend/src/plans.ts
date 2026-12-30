export type PlanName = 'free' | 'paid';
export type ActionKind = 'summary' | 'question';

export interface Usage {
  summaries: number;
  questions: number;
}

/** What a plan allows per calendar month (UTC). A missing entry means no separate limit. */
export interface PlanLimits {
  summaries?: number;
  questions?: number;
  /** Summaries and questions together. */
  total?: number;
}

export const FREE_LIMITS = { summaries: 3, questions: 5 } satisfies PlanLimits;

/**
 * Summaries people can try before they sign in. The extension counts these, and
 * the API limits each address, so nothing about visitors has to be stored.
 */
export const GUEST_SUMMARIES = 3;

export function isAllowed(limits: PlanLimits, usage: Usage, kind: ActionKind): boolean {
  const ownUse = kind === 'summary' ? usage.summaries : usage.questions;
  const ownLimit = kind === 'summary' ? limits.summaries : limits.questions;
  if (ownLimit !== undefined && ownUse >= ownLimit) return false;
  return limits.total === undefined || usage.summaries + usage.questions < limits.total;
}

export function monthKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 7);
}

/** First moment of the next UTC month, when the counts start again. */
export function nextMonth(now = Date.now()): string {
  const date = new Date(now);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString();
}
