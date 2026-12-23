const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

export interface AppConfig {
  geminiApiKey: string;
  geminiModel: string;
  geminiApiBase: string;
  geminiTimeoutMs: number;
  extensionApiToken: string;
  /** Where accounts are kept. Without it there are no accounts, only limits per IP. */
  pocketBaseUrl: string;
  /** Token of a PocketBase superuser. */
  pocketBaseToken: string;
  /** Requests one client may send per minute. */
  rateLimitPerMinute: number;
  /** Summaries and questions one client may run per UTC day. */
  dailyLimitPerClient: number;
  /** Gemini calls the whole service may make per UTC day. */
  dailyAiCallLimit: number;
  /** What Gemini may cost per calendar month, in US dollars. This is the spending cap. */
  monthlyAiBudgetUsd: number;
  /** Gemini prices in US dollars per million tokens. Change them with the model. */
  aiInputPrice: number;
  aiOutputPrice: number;
  /** Proxies in front of this server that append to X-Forwarded-For. */
  trustedProxyHops: number;
  /** Gemini calls allowed to run at the same time. */
  aiMaxConcurrent: number;
  /** Pause between starting two Gemini calls. The free tier needs one, paid does not. */
  aiRequestGapMs: number;
  /** Requests allowed to wait for a free slot before the rest are turned away. */
  aiMaxQueue: number;
  /** Longest a request waits for a slot. */
  aiMaxWaitMs: number;
}

function wholeNumber(value: string | undefined, fallback: number, minimum: number): number {
  if (value == null || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= minimum ? parsed : fallback;
}

function amount(value: string | undefined, fallback: number): number {
  if (value == null || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function readConfig(env: NodeJS.ProcessEnv): AppConfig {
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;

  return {
    geminiApiKey: env.GEMINI_API_KEY?.trim() ?? '',
    geminiModel: /^[a-zA-Z0-9._-]+$/.test(model) ? model : DEFAULT_MODEL,
    geminiApiBase: 'https://generativelanguage.googleapis.com/v1beta/models',
    geminiTimeoutMs: 60_000,
    extensionApiToken: env.EXTENSION_API_TOKEN?.trim() ?? '',
    pocketBaseUrl: (env.POCKETBASE_URL?.trim() ?? '').replace(/\/+$/, ''),
    pocketBaseToken: env.POCKETBASE_TOKEN?.trim() ?? '',
    rateLimitPerMinute: wholeNumber(env.RATE_LIMIT_PER_MINUTE, 5, 1),
    dailyLimitPerClient: wholeNumber(env.DAILY_LIMIT_PER_IP, 50, 1),
    dailyAiCallLimit: wholeNumber(env.DAILY_AI_CALL_LIMIT, 500, 0),
    monthlyAiBudgetUsd: amount(env.MONTHLY_AI_BUDGET_USD, 5),
    aiInputPrice: amount(env.AI_INPUT_PRICE, 0.3),
    aiOutputPrice: amount(env.AI_OUTPUT_PRICE, 2.5),
    trustedProxyHops: wholeNumber(env.TRUSTED_PROXY_HOPS, 1, 0),
    aiMaxConcurrent: wholeNumber(env.AI_MAX_CONCURRENT, 4, 1),
    aiRequestGapMs: wholeNumber(env.AI_REQUEST_GAP_MS, 4_000, 0),
    aiMaxQueue: 20,
    aiMaxWaitMs: 20_000,
  };
}
