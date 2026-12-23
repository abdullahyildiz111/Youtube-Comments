export type AiErrorCode =
  /** Too many people at once, or the AI service asked us to slow down. */
  | 'BUSY'
  /** Our own daily cap, or the AI service's daily quota. */
  | 'DAILY_LIMIT'
  /** The service has spent what it may spend this month. */
  | 'MONTHLY_BUDGET'
  | 'TIMEOUT'
  | 'EMPTY'
  | 'CANCELLED'
  | 'FAILED';

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    readonly detail = '',
    readonly retryAfterMs = 0,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'AiError';
  }
}
