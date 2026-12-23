import type { AiGate } from './ai-gate.js';
import type { MonthlyBudget } from './budget.js';
import type { AppConfig } from './config.js';
import { AiError } from './errors.js';
import type { DailyCounter } from './limits.js';
import type { Prompt } from './prompts.js';
import { providers, type AiCall } from './providers.js';
import type { AnswerFormat } from './types.js';

// A paragraph or a short answer is a few hundred tokens. Thought tokens count
// against this too, so it leaves room for them, and it bounds what one call can
// cost: output is several times the price of input.
const MAX_OUTPUT_TOKENS = 2_048;
const MAX_ATTEMPTS = 2;
// No common alphabet comes close to this many tokens for its bytes.
const FEWEST_BYTES_PER_TOKEN = 2;

interface AiDependencies {
  config: AppConfig;
  gate: AiGate;
  dailyCalls: DailyCounter;
  budget: MonthlyBudget;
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

function failure(status: number, headers: Headers, body: string): AiError {
  console.error('AI request failed', status, body.slice(0, 500));
  if (status === 429 || status === 502 || status === 503) {
    const delayMs = quotedRetryDelayMs(headers, body);
    if (status === 429 && isDailyQuota(body, delayMs)) return new AiError('DAILY_LIMIT');
    return new AiError('BUSY', '', delayMs ?? (status === 429 ? 15_000 : 3_000));
  }
  // A wrong key or an empty balance is ours to fix, not something to show people.
  const isOurs = status === 401 || status === 402 || status === 403;
  return new AiError('FAILED', isOurs ? '' : errorDetail(body));
}

/** The most a call should cost, in millionths of a dollar. */
export function priceCeiling(config: AppConfig, prompt: Prompt): number {
  const bytes = Buffer.byteLength(prompt.system + prompt.shared + prompt.task);
  return (
    (bytes / FEWEST_BYTES_PER_TOKEN) * config.aiInputPrice +
    MAX_OUTPUT_TOKENS * config.aiOutputPrice
  );
}

/** One AI call, repeated once if the service was briefly busy or returned nothing. */
export async function generateText(
  { config, gate, dailyCalls, budget }: AiDependencies,
  prompt: Prompt,
  format: AnswerFormat,
  signal?: AbortSignal,
): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    // Being turned away by the gate is final. Only a call the service answered
    // badly is worth repeating.
    let reachedAi = false;
    try {
      return await gate.run(async () => {
        const settle = await budget.reserve(priceCeiling(config, prompt));
        if (!dailyCalls.take('all')) {
          settle(0);
          console.error('DAILY_AI_CALL_LIMIT reached. No more AI calls until midnight UTC.');
          throw new AiError('DAILY_LIMIT');
        }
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
      }, signal);
    } catch (error) {
      const canRetry =
        reachedAi &&
        error instanceof AiError &&
        (error.code === 'BUSY' || error.code === 'EMPTY');
      if (!canRetry || attempt >= MAX_ATTEMPTS) throw error;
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
  const call: AiCall = {
    prompt,
    temperature: format === 'answer' ? 0.5 : 0.4,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  };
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

    const text = format === 'answer' ? normalizeAnswer(raw) : normalizeParagraph(raw);
    if (!text) {
      console.error('The AI service returned no text', stopReason);
      throw new AiError('EMPTY');
    }
    return text;
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (signal?.aborted) throw new AiError('CANCELLED');
    if (timeout.aborted) throw new AiError('TIMEOUT');
    console.error('The AI service could not be reached', error);
    throw new AiError('FAILED');
  }
}
