import { AiRequestError, type GenerateTextOptions, type ProviderId } from '../types.js';
import { readProviderApiKey } from './catalog.js';

interface ChatCompletionResponse {
  choices?: Array<{
    message?: { content?: string | Array<{ type?: string; text?: string }> };
    finish_reason?: string;
  }>;
  error?: { message?: string };
}

const BASE_URLS: Record<Exclude<ProviderId, 'gemini'>, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  deepseek: 'https://api.deepseek.com',
  groq: 'https://api.groq.com/openai/v1',
  openai: 'https://api.openai.com/v1',
};

function providerBaseUrl(provider: Exclude<ProviderId, 'gemini'>): string {
  const override = process.env[`${provider.toUpperCase()}_BASE_URL`]?.trim();
  return override || BASE_URLS[provider];
}

function extractContent(
  content: string | Array<{ type?: string; text?: string }> | undefined,
): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'object' && part && 'text' in part ? part.text ?? '' : ''))
      .join(' ')
      .trim();
  }
  return '';
}

function isDailyQuota(body: string): boolean {
  return /quota|billing|insufficient|exceeded.*day|daily/i.test(body);
}

function isRateLimited(status: number, body: string): boolean {
  return status === 429 || /rate limit|too many requests|tokens per minute/i.test(body);
}

function isContextTooLarge(status: number, body: string): boolean {
  return (
    status === 400 &&
    /context|maximum context|too many tokens|token limit|context_length/i.test(body)
  );
}

export async function generateOpenAiCompatibleText(
  provider: Exclude<ProviderId, 'gemini'>,
  options: GenerateTextOptions,
): Promise<string> {
  const apiKey = readProviderApiKey(provider);
  if (!apiKey) {
    throw new AiRequestError(
      'PROVIDER_ERROR',
      `${provider} API key is not configured.`,
    );
  }

  const timeoutMs = Math.min(
    180_000,
    Math.max(60_000, Math.ceil(options.prompt.length / 50_000) * 12_000),
  );
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };

  if (provider === 'openrouter') {
    headers['HTTP-Referer'] =
      process.env.OPENROUTER_SITE_URL?.trim() || 'https://github.com/comment-catcher';
    headers['X-Title'] = process.env.OPENROUTER_APP_NAME?.trim() || 'Comment Catcher';
  }

  try {
    const response = await fetch(`${providerBaseUrl(provider)}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: options.model,
        temperature: options.format === 'answer' ? 0.5 : 0.4,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: options.systemText },
          { role: 'user', content: options.prompt },
        ],
      }),
      signal: controller.signal,
    });

    const rawBody = await response.text();
    let payload: ChatCompletionResponse = {};
    try {
      payload = JSON.parse(rawBody) as ChatCompletionResponse;
    } catch {
      // Non-JSON error bodies still map through status checks below.
    }

    if (!response.ok) {
      const detail =
        payload.error?.message?.replace(/\s+/g, ' ').trim().slice(0, 220) ||
        rawBody.replace(/\s+/g, ' ').trim().slice(0, 220) ||
        `${provider} HTTP ${response.status}`;
      console.error(`${provider} request failed`, response.status, detail);

      if (isDailyQuota(detail)) {
        throw new AiRequestError('DAILY_QUOTA', detail, {
          retryable: false,
          status: response.status,
        });
      }
      if (isRateLimited(response.status, detail)) {
        throw new AiRequestError('RATE_LIMITED', detail, {
          retryable: true,
          status: response.status,
        });
      }
      if (isContextTooLarge(response.status, detail)) {
        throw new AiRequestError('CONTEXT_TOO_LARGE', detail, {
          retryable: false,
          status: response.status,
        });
      }
      throw new AiRequestError('PROVIDER_ERROR', detail, {
        retryable: response.status >= 500,
        status: response.status,
      });
    }

    const text = extractContent(payload.choices?.[0]?.message?.content);
    if (!text) {
      throw new AiRequestError(
        'EMPTY_RESPONSE',
        payload.choices?.[0]?.finish_reason || 'no text',
        { retryable: true },
      );
    }
    return text;
  } catch (error) {
    if (error instanceof AiRequestError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AiRequestError('TIMEOUT', `${provider} request timed out.`, {
        retryable: true,
      });
    }
    throw new AiRequestError(
      'NETWORK',
      error instanceof Error ? error.message : `${provider} network error`,
      { retryable: true },
    );
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onAbort);
  }
}
