import { SOLD_PLANS, type PlanId, type SoldPlan } from './plans.js';
import type { providers } from './providers.js';

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

export interface AppConfig {
  /** Follows from the model: OpenRouter's names are like "company/model", Google's have no slash. */
  aiProvider: keyof typeof providers;
  aiModel: string;
  aiApiKey: string;
  aiApiBase: string;
  /** Longest one AI call may take. */
  aiTimeoutMs: number;
  /** Longest a summary or answer may take, with all its calls. */
  aiRunTimeoutMs: number;
  /** How long the model may think first: none, minimal, low... Not every model takes every value. */
  aiEffort: string;
  /**
   * The most comments one AI call reads, in tokens. Longer threads are read in
   * several calls. It has to fit into what the model reads at once.
   */
  aiChunkTokens: number;
  extensionApiToken: string;
  /** Where accounts are kept. Without it there are no accounts, only limits per IP. */
  pocketBaseUrl: string;
  /** Token of a PocketBase superuser. */
  pocketBaseToken: string;
  /** Public address of the website, without a slash at the end. */
  siteUrl: string;
  /** Shown on the website: who sells this, and how to reach them. */
  sellerName: string;
  supportEmail: string;
  /** What the plan from before January 2027 costs the people who still have it. */
  planPrice: string;
  /** Address in the Chrome Web Store. Empty until it is published there. */
  storeUrl: string;
  /** Nobody can buy a plan until every Polar setting is there. */
  polarAccessToken: string;
  polarWebhookSecret: string;
  /** The product of each plan. Empty for a plan that is not for sale. */
  polarProducts: Record<Exclude<PlanId, 'free'>, string>;
  /** Empty when it is missing or has a typo in it: test and real sales must not be mixed up. */
  polarEnvironment: 'sandbox' | 'production' | '';
  polarApiBase: string;
  /** Requests one client may send per minute. */
  rateLimitPerMinute: number;
  /** Summaries and questions one client may run per UTC day. */
  dailyLimitPerClient: number;
  /** With accounts, summaries one address may get per UTC month without signing in. */
  guestSummariesPerAddress: number;
  /**
   * What the AI may cost per UTC month for one person on each plan, in US dollars.
   * People are never told the amount.
   */
  planAiUsd: Record<PlanId, number>;
  /** AI calls the whole service may make per UTC day. Infinity unless it is set. */
  dailyAiCallLimit: number;
  /** What the AI may cost the whole service per UTC month, in US dollars. Infinity unless it is set. */
  monthlyAiBudgetUsd: number;
  /**
   * US dollars per million tokens. What Gemini costs, so change them with the
   * Gemini model. With OpenRouter, the most it may cost.
   */
  aiInputPrice: number;
  aiOutputPrice: number;
  /** Proxies in front of this server that append to X-Forwarded-For. */
  trustedProxyHops: number;
  /** AI calls allowed to run at the same time. */
  aiMaxConcurrent: number;
  /** Pause between starting two AI calls. Gemini's free tier needs one, paid use does not. */
  aiRequestGapMs: number;
  /** Pause before a failed call is repeated. It doubles each time. */
  aiRetryDelayMs: number;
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

function webAddress(value: string | undefined): string {
  return (value?.trim() ?? '').replace(/\/+$/, '');
}

function polarEnvironment(value: string | undefined): AppConfig['polarEnvironment'] {
  const name = value?.trim().toLowerCase();
  return name === 'sandbox' || name === 'production' ? name : '';
}

export function readConfig(env: NodeJS.ProcessEnv): AppConfig {
  const wanted = env.AI_MODEL?.trim() || env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  const model = /^(?:[\w.-]+\/)?[\w.:-]+$/.test(wanted) ? wanted : DEFAULT_MODEL;
  const viaOpenRouter = model.includes('/');

  return {
    aiProvider: viaOpenRouter ? 'openrouter' : 'gemini',
    aiModel: model,
    aiApiKey: (viaOpenRouter ? env.OPENROUTER_API_KEY : env.GEMINI_API_KEY)?.trim() ?? '',
    aiApiBase: viaOpenRouter
      ? 'https://openrouter.ai/api/v1'
      : 'https://generativelanguage.googleapis.com/v1beta',
    aiTimeoutMs: 120_000,
    aiRunTimeoutMs: 15 * 60_000,
    aiEffort: env.AI_EFFORT?.trim().toLowerCase() || (viaOpenRouter ? 'none' : 'minimal'),
    aiChunkTokens: wholeNumber(env.AI_CHUNK_TOKENS, 150_000, 30_000),
    extensionApiToken: env.EXTENSION_API_TOKEN?.trim() ?? '',
    pocketBaseUrl: webAddress(env.POCKETBASE_URL),
    pocketBaseToken: env.POCKETBASE_TOKEN?.trim() ?? '',
    siteUrl: webAddress(env.SITE_URL),
    sellerName: env.SELLER_NAME?.trim() ?? '',
    supportEmail: env.SUPPORT_EMAIL?.trim() ?? '',
    planPrice: env.PLAN_PRICE?.trim() || '$7.99',
    storeUrl: webAddress(env.STORE_URL),
    polarAccessToken: env.POLAR_ACCESS_TOKEN?.trim() ?? '',
    polarWebhookSecret: env.POLAR_WEBHOOK_SECRET?.trim() ?? '',
    polarProducts: {
      starter: env.POLAR_PRODUCT_STARTER?.trim() ?? '',
      pro: env.POLAR_PRODUCT_PRO?.trim() ?? '',
      unlimited: env.POLAR_PRODUCT_UNLIMITED?.trim() ?? '',
      legacy: env.POLAR_PRODUCT_ID?.trim() ?? '',
    },
    // Tokens look the same in both, so this cannot be read from the token.
    polarEnvironment: polarEnvironment(env.POLAR_ENVIRONMENT),
    polarApiBase:
      polarEnvironment(env.POLAR_ENVIRONMENT) === 'production'
        ? 'https://api.polar.sh'
        : 'https://sandbox-api.polar.sh',
    rateLimitPerMinute: wholeNumber(env.RATE_LIMIT_PER_MINUTE, 5, 1),
    dailyLimitPerClient: wholeNumber(env.DAILY_LIMIT_PER_IP, 50, 1),
    guestSummariesPerAddress: wholeNumber(env.GUEST_SUMMARIES_PER_IP, 10, 0),
    // Each is below the price of its plan. 0 means the default, not "no cap".
    planAiUsd: {
      free: amount(env.FREE_MONTHLY_AI_USD, 0) || 0.5,
      starter: amount(env.STARTER_MONTHLY_AI_USD, 0) || 3,
      pro: amount(env.PRO_MONTHLY_AI_USD, 0) || 9,
      unlimited: amount(env.UNLIMITED_MONTHLY_AI_USD, 0) || 50,
      legacy: amount(env.LEGACY_MONTHLY_AI_USD, 0) || 5,
    },
    // Safety switches for the whole service. They are off when missing or 0.
    dailyAiCallLimit: wholeNumber(env.DAILY_AI_CALL_LIMIT, 0, 0) || Infinity,
    monthlyAiBudgetUsd: amount(env.MONTHLY_AI_BUDGET_USD, 0) || Infinity,
    aiInputPrice: amount(env.AI_INPUT_PRICE, 0.3),
    aiOutputPrice: amount(env.AI_OUTPUT_PRICE, 2.5),
    trustedProxyHops: wholeNumber(env.TRUSTED_PROXY_HOPS, 1, 0),
    aiMaxConcurrent: wholeNumber(env.AI_MAX_CONCURRENT, 4, 1),
    aiRequestGapMs: wholeNumber(env.AI_REQUEST_GAP_MS, 4_000, 0),
    aiRetryDelayMs: 1_000,
    aiMaxQueue: 20,
    aiMaxWaitMs: 20_000,
  };
}

export function missingKeyMessage(config: AppConfig): string {
  const name = config.aiProvider === 'openrouter' ? 'OPENROUTER_API_KEY' : 'GEMINI_API_KEY';
  return `${name} is missing, and ${config.aiModel} needs it.`;
}

// The terms name the seller, so nothing is sold without that page.
const POLAR_SETTINGS = {
  SITE_URL: 'siteUrl',
  SELLER_NAME: 'sellerName',
  SUPPORT_EMAIL: 'supportEmail',
  POLAR_ENVIRONMENT: 'polarEnvironment',
  POLAR_ACCESS_TOKEN: 'polarAccessToken',
  POLAR_WEBHOOK_SECRET: 'polarWebhookSecret',
} as const satisfies Record<string, keyof AppConfig>;

/** Names of the settings that selling any plan still needs. */
export function missingPolarSettings(config: AppConfig): string[] {
  return Object.entries(POLAR_SETTINGS).flatMap(([name, key]) => (config[key] ? [] : [name]));
}

/** The plans people can buy now: each needs its own product. */
export function plansForSale(config: AppConfig): SoldPlan[] {
  if (missingPolarSettings(config).length > 0) return [];
  return SOLD_PLANS.filter((plan) => config.polarProducts[plan]);
}
