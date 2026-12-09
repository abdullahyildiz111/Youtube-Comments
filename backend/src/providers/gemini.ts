import { AiRequestError, type GenerateTextOptions } from '../types.js';
import { readProviderApiKey } from './catalog.js';

const GEMINI_API_BASE =
  'https://generativelanguage.googleapis.com/v1beta/models';

interface GeminiResponse {
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
  promptFeedback?: { blockReason?: string };
}

function quotedRetryDelayMs(response: Response, body: string): number | null {
  const header = Number(response.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return Math.round(header * 1_000);
  const match = body.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  if (!match?.[1]) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1_000) : null;
}

function geminiDailyQuota(body: string, delayMs: number | null): boolean {
  if (/PerDay|per day|daily quota|requests per day/i.test(body)) return true;
  return delayMs != null && delayMs >= 120_000;
}

function geminiErrorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    const message = parsed.error?.message?.replace(/\s+/g, ' ').trim();
    if (message) return message.slice(0, 220);
  } catch {
    const plain = body.replace(/\s+/g, ' ').trim();
    if (plain) return plain.slice(0, 220);
  }
  return '';
}

function isContextTooLarge(body: string): boolean {
  return /token|context|too (?:long|large)|maximum|limit/i.test(body);
}

export async function generateGeminiText(
  options: GenerateTextOptions,
): Promise<string> {
  const apiKey = readProviderApiKey('gemini');
  if (!apiKey) {
    throw new AiRequestError('PROVIDER_ERROR', 'GEMINI_API_KEY is not configured.');
  }

  const timeoutMs = Math.min(
    180_000,
    Math.max(60_000, Math.ceil(options.prompt.length / 50_000) * 12_000),
  );
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const response = await fetch(
      `${GEMINI_API_BASE}/${encodeURIComponent(options.model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: options.systemText }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: options.prompt }],
            },
          ],
          generationConfig: {
            maxOutputTokens: 8192,
            temperature: options.format === 'answer' ? 0.5 : 0.4,
            thinkingConfig: {
              thinkingLevel: 'MINIMAL',
            },
          },
        }),
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      const details = await response.text();
      console.error('Gemini request failed', response.status);
      if (details) console.error(details.slice(0, 500));

      const delayMs = quotedRetryDelayMs(response, details);
      const detail = geminiErrorDetail(details);

      if (response.status === 429 || response.status === 503) {
        if (geminiDailyQuota(details, delayMs)) {
          throw new AiRequestError('DAILY_QUOTA', detail, {
            retryable: false,
            status: response.status,
          });
        }
        throw new AiRequestError('RATE_LIMITED', detail || 'Gemini rate limit', {
          retryable: true,
          status: response.status,
        });
      }

      if (response.status === 400 && isContextTooLarge(details)) {
        throw new AiRequestError('CONTEXT_TOO_LARGE', detail, {
          retryable: false,
          status: 400,
        });
      }

      throw new AiRequestError('PROVIDER_ERROR', detail || `Gemini HTTP ${response.status}`, {
        retryable: response.status >= 500,
        status: response.status,
      });
    }

    const payload = (await response.json()) as GeminiResponse;
    const parts = payload.candidates?.[0]?.content?.parts ?? [];
    const visible = parts.filter((part) => part.thought !== true);
    const raw = (visible.length > 0 ? visible : parts)
      .map((part) => part.text ?? '')
      .join(' ')
      .trim();

    if (!raw) {
      const reason =
        payload.candidates?.[0]?.finishReason ||
        payload.promptFeedback?.blockReason ||
        'no text';
      console.error('Gemini returned no text', reason);
      throw new AiRequestError('EMPTY_RESPONSE', reason, { retryable: true });
    }

    return raw;
  } catch (error) {
    if (error instanceof AiRequestError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AiRequestError('TIMEOUT', 'Gemini request timed out.', {
        retryable: true,
      });
    }
    throw new AiRequestError(
      'NETWORK',
      error instanceof Error ? error.message : 'Gemini network error',
      { retryable: true },
    );
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onAbort);
  }
}
