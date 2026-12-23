import type { AiGate } from './ai-gate.js';
import type { AppConfig } from './config.js';
import { AiError } from './errors.js';
import type { DailyCounter } from './limits.js';
import { buildSystemText } from './prompts.js';
import type { AnswerFormat } from './types.js';

// A paragraph or a short answer is a few hundred tokens. Thought tokens count
// against this too, so it leaves room for them, and it bounds what one call can
// cost: output is about eight times the price of input.
const MAX_OUTPUT_TOKENS = 2_048;
const MAX_ATTEMPTS = 2;

interface GeminiResponse {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

interface GeminiDependencies {
  config: AppConfig;
  gate: AiGate;
  dailyCalls: DailyCounter;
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

function quotedRetryDelayMs(response: Response, body: string): number | null {
  const header = Number(response.headers.get('retry-after'));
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

/** One Gemini call, repeated once if Gemini was briefly busy or returned nothing. */
export async function generateText(
  { config, gate, dailyCalls }: GeminiDependencies,
  prompt: string,
  languageName: string,
  format: AnswerFormat,
  signal?: AbortSignal,
): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    // Being turned away by the gate is final. Only a call Gemini answered
    // badly is worth repeating.
    let reachedGemini = false;
    try {
      return await gate.run(async () => {
        if (!dailyCalls.take('all')) {
          console.error('DAILY_AI_CALL_LIMIT reached. No more AI calls until midnight UTC.');
          throw new AiError('DAILY_LIMIT');
        }
        reachedGemini = true;
        try {
          return await callGemini(config, prompt, languageName, format, signal);
        } catch (error) {
          if (error instanceof AiError && error.code === 'BUSY') gate.pause(error.retryAfterMs);
          throw error;
        }
      }, signal);
    } catch (error) {
      const canRetry =
        reachedGemini &&
        error instanceof AiError &&
        (error.code === 'BUSY' || error.code === 'EMPTY');
      if (!canRetry || attempt >= MAX_ATTEMPTS) throw error;
    }
  }
}

async function callGemini(
  config: AppConfig,
  prompt: string,
  languageName: string,
  format: AnswerFormat,
  signal?: AbortSignal,
): Promise<string> {
  const timeout = AbortSignal.timeout(config.geminiTimeoutMs);

  try {
    const response = await fetch(
      `${config.geminiApiBase}/${encodeURIComponent(config.geminiModel)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.geminiApiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: buildSystemText(format, languageName) }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            temperature: format === 'answer' ? 0.5 : 0.4,
            thinkingConfig: { thinkingLevel: 'MINIMAL' },
          },
        }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      },
    );

    if (!response.ok) {
      const body = await response.text();
      console.error('Gemini request failed', response.status, body.slice(0, 500));

      if (response.status === 429 || response.status === 503) {
        const delayMs = quotedRetryDelayMs(response, body);
        if (response.status === 429 && isDailyQuota(body, delayMs)) throw new AiError('DAILY_LIMIT');
        throw new AiError('BUSY', '', delayMs ?? (response.status === 503 ? 3_000 : 15_000));
      }
      throw new AiError('FAILED', errorDetail(body));
    }

    const payload = (await response.json()) as GeminiResponse;
    // Token counts only. What people wrote is never logged.
    console.log(
      JSON.stringify({
        event: 'ai_call',
        format,
        model: config.geminiModel,
        promptTokens: payload.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: payload.usageMetadata?.candidatesTokenCount ?? 0,
        thoughtTokens: payload.usageMetadata?.thoughtsTokenCount ?? 0,
      }),
    );

    const parts = payload.candidates?.[0]?.content?.parts ?? [];
    const visible = parts.filter((part) => part.thought !== true);
    const raw = (visible.length > 0 ? visible : parts).map((part) => part.text ?? '').join(' ');
    const text = format === 'answer' ? normalizeAnswer(raw) : normalizeParagraph(raw);
    if (!text) {
      console.error(
        'Gemini returned no text',
        payload.candidates?.[0]?.finishReason ?? payload.promptFeedback?.blockReason ?? '',
      );
      throw new AiError('EMPTY');
    }
    return text;
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (signal?.aborted) throw new AiError('CANCELLED');
    if (timeout.aborted) throw new AiError('TIMEOUT');
    console.error('Gemini could not be reached', error);
    throw new AiError('FAILED');
  }
}
