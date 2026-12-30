export type AiErrorCode =
  /** Too many people at once, or the AI service asked us to slow down. */
  | 'BUSY'
  /** Our own daily cap, or the AI service's daily quota. */
  | 'DAILY_LIMIT'
  /** The service has spent what it may spend this month. */
  | 'MONTHLY_BUDGET'
  /** One account has cost what it may cost this month. */
  | 'ACCOUNT_BUDGET'
  | 'TIMEOUT'
  | 'EMPTY'
  /** The model reads less text at once than it was given. */
  | 'TOO_LONG'
  | 'CANCELLED'
  | 'FAILED';

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    readonly detail = '',
    /** 0 when trying again would not help, or would not have to wait. */
    readonly retryAfterMs = 0,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'AiError';
  }
}

/** Why a signal stopped the work: its time was up, or the person has gone. */
export function stopError(signal: AbortSignal): AiError {
  const timedOut = (signal.reason as { name?: string } | undefined)?.name === 'TimeoutError';
  return new AiError(timedOut ? 'TIMEOUT' : 'CANCELLED');
}
