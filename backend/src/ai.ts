import { setTimeout as sleep } from 'node:timers/promises';
import type { AiGate, CallOptions } from './ai-gate.js';
import type { Allowance } from './allowance.js';
import { FEWEST_BYTES_PER_TOKEN } from './chunks.js';
import type { AppConfig } from './config.js';
import { AiError, stopError } from './errors.js';
import { parseNotes } from './notes.js';
import type { Prompt } from './prompts.js';
import { providers, type AiCall } from './providers.js';
import type { AnswerFormat } from './types.js';

// One of many calls that read a long thread is worth more patience than a
// request somebody is waiting for, which can simply be sent again.
const MAX_ATTEMPTS = 2;
const MAX_PATIENT_ATTEMPTS = 5;
const MAX_RETRY_DELAY_MS = 30_000;

interface FormatSettings {
  temperature: number;
  /**
   * Thought tokens count against this too, so it leaves room for them. It also
   * bounds what one call can cost: output is several times the price of input.
   */
  maxOutputTokens: number;
  /** Tidies up what the model wrote. Empty if it is of no use. */
  clean: (raw: string) => string;
}

const FORMATS: Record<AnswerFormat, FormatSettings> = {
  paragraph: { temperature: 0.4, maxOutputTokens: 2_048, clean: normalizeParagraph },
  answer: { temperature: 0.5, maxOutputTokens: 2_048, clean: normalizeAnswer },
  notes: {
    temperature: 0.2,
    maxOutputTokens: 4_096,
    clean: (raw) => (parseNotes(raw, 0) ? raw.trim() : ''),
  },
};

export interface AiDependencies {
  config: AppConfig;
  gate: AiGate;
}

function normalizeParagraph(value: string): string {
  return value
    .replace(/^\s*(?:summary:|#+)\s*/i, '')
    .replace(/^\s*[-*•]\s*/gm, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeAnswer(value: string): string {
  return value
    .replace(/^\s*(?:answer:|#+)\s*/i, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function quotedRetryDelayMs(headers: Headers, body: string): number | null {
  const header = Number(headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return Math.round(header * 1_000);
  const seconds = Number(body.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/)?.[1]);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1_000) : null;
}

function isDailyQuota(body: string, delayMs: number | null): boolean {
  if (/PerDay|per day|daily quota/i.test(body)) return true;
  return delayMs != null && delayMs >= 120_000;
}

function errorDetail(body: string): string {
  let message = body;
  try {
    message = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? '';
  } catch {
    // Not JSON, so use the body as it is.
  }
  return message.replace(/\s+/g, ' ').trim().slice(0, 180);
}

// How the services say that a model reads less than it was given.
const TOO_LONG =
  /context[ _](?:length|window)|maximum context|input token count|too many tokens|(?:prompt|input) is too long/i;

function failure(status: number, headers: Headers, body: string): AiError {
  console.error('AI request failed', status, body.slice(0, 500));
  if (status === 429 || status === 502 || status === 503 || status === 529) {
    const delayMs = quotedRetryDelayMs(headers, body);
    if (status === 429 && isDailyQuota(body, delayMs)) return new AiError('DAILY_LIMIT');
    return new AiError('BUSY', '', delayMs ?? (status === 429 ? 15_000 : 3_000));
  }
  if ((status === 400 || status === 413) && TOO_LONG.test(body)) return new AiError('TOO_LONG');
  // A wrong key or an empty balance is ours to fix, not something to show people.
  const isOurs = status === 401 || status === 402 || status === 403;
  const canPass = status >= 500 || status === 408;
  return new AiError('FAILED', isOurs ? '' : errorDetail(body), canPass ? 1_000 : 0);
}

/** The most one call should cost for a prompt of this size, in millionths of a dollar. */
export function priceCeiling(config: AppConfig, promptBytes: number, format: AnswerFormat): number {
  return (
    (promptBytes / FEWEST_BYTES_PER_TOKEN) * config.aiInputPrice +
    FORMATS[format].maxOutputTokens * config.aiOutputPrice
  );
}

export const promptBytes = ({ system, shared, task }: Prompt) =>
  Buffer.byteLength(system) + Buffer.byteLength(shared) + Buffer.byteLength(task);

function isWorthRepeating(error: unknown, attempt: number, patient: boolean): boolean {
  if (!(error instanceof AiError)) return false;
  switch (error.code) {
    case 'BUSY':
      break;
    case 'FAILED':
      if (error.retryAfterMs === 0) return false;
      break;
    case 'TIMEOUT':
      if (!patient) return false;
      break;
    case 'EMPTY':
      // The model did read all of it, and that is what costs money.
      return attempt < MAX_ATTEMPTS;
    default:
      return false;
  }
  return attempt < (patient ? MAX_PATIENT_ATTEMPTS : MAX_ATTEMPTS);
}

/** One AI call, repeated if the service was briefly busy or returned nothing useful. */
export async function generateText(
  { config, gate }: AiDependencies,
  allowance: Allowance,
  prompt: Prompt,
  format: AnswerFormat,
  options: CallOptions = {},
): Promise<string> {
  const { signal, patient = false } = options;
  const ceiling = priceCeiling(config, promptBytes(prompt), format);

  for (let attempt = 1; ; attempt += 1) {
    // Being turned away by the gate is final. Only a call the service answered
    // badly is worth repeating.
    let reachedAi = false;
    try {
      return await gate.run(async () => {
        const settle = await allowance.startCall(ceiling);
        reachedAi = true;
        // Stays unknown when a call is cut off. The service may still bill for it.
        let cost: number | undefined;
        try {
          return await callAi(config, prompt, format, signal, (microUsd) => {
            cost = microUsd;
          });
        } catch (error) {
          if (error instanceof AiError && error.code === 'BUSY') gate.pause(error.retryAfterMs);
          throw error;
        } finally {
          settle(cost);
        }
      }, options);
    } catch (error) {
      if (!reachedAi || signal?.aborted || !isWorthRepeating(error, attempt, patient)) throw error;
      // The gate already waits as long as a busy service asked for. Somebody who
      // waits for a single call should not have to wait for more than that.
      const { code } = error as AiError;
      if (code === 'EMPTY' || (code === 'BUSY' && !patient)) continue;
      const delay = Math.min(config.aiRetryDelayMs * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
      // Not all at the same moment, or calls that failed together fail together again.
      await sleep(delay * (0.5 + Math.random()), undefined, { signal }).catch(() => {
        throw stopError(signal!);
      });
    }
  }
}

async function callAi(
  config: AppConfig,
  prompt: Prompt,
  format: AnswerFormat,
  signal: AbortSignal | undefined,
  reportCost: (microUsd: number) => void,
): Promise<string> {
  const provider = providers[config.aiProvider];
  const { temperature, maxOutputTokens, clean } = FORMATS[format];
  const call: AiCall = { prompt, temperature, maxOutputTokens };
  const timeout = AbortSignal.timeout(config.aiTimeoutMs);
  const startedAt = Date.now();

  try {
    const { url, headers, body } = provider.request(config, call);
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });

    if (!response.ok) {
      reportCost(0);
      throw failure(response.status, response.headers, await response.text());
    }

    const { text: raw, stopReason, error, microUsd, ...tokens } = provider.read(
      await response.json(),
      config,
    );
    if (microUsd != null) reportCost(microUsd);
    // Numbers only. What people wrote is never logged.
    console.log(
      JSON.stringify({
        event: 'ai_call',
        format,
        model: config.aiModel,
        ...tokens,
        usd: microUsd == null ? null : microUsd / 1_000_000,
        ms: Date.now() - startedAt,
      }),
    );
    if (error) {
      if (microUsd == null) reportCost(0);
      throw failure(error.status, response.headers, error.message);
    }

    const text = clean(raw);
    if (!text) {
      console.error('The AI service returned nothing useful', stopReason);
      throw new AiError('EMPTY');
    }
    return text;
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (signal?.aborted) throw stopError(signal);
    if (timeout.aborted) throw new AiError('TIMEOUT');
    console.error('The AI service could not be reached', error);
    throw new AiError('FAILED', '', 1_000);
  }
}
