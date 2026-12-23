import { createHash } from 'node:crypto';
import type { AppConfig } from './config.js';
import type { Prompt } from './prompts.js';

export interface AiCall {
  prompt: Prompt;
  temperature: number;
  maxOutputTokens: number;
}

export interface AiReply {
  text: string;
  /** Why the text ended, for the log. */
  stopReason: string;
  promptTokens: number;
  /** The part of promptTokens that was cheap because the service had just read it. */
  cachedTokens: number;
  /** Everything billed as output, thinking included. */
  outputTokens: number;
  /** What the call cost, or undefined if the service did not say. */
  microUsd?: number;
  /** A failure reported inside a successful response. */
  error?: { status: number; message: string };
}

/** What differs between AI services. Sending, limits and retries are in ai.ts. */
export interface Provider {
  request(
    config: AppConfig,
    call: AiCall,
  ): { url: string; headers: Record<string, string>; body: unknown };
  read(payload: unknown, config: AppConfig): AiReply;
}

interface GeminiPayload {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    cachedContentTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

// Google charges a tenth for input it recognises from a moment ago.
const GEMINI_CACHED_SHARE = 0.1;

const gemini: Provider = {
  request: (config, { prompt, temperature, maxOutputTokens }) => ({
    url: `${config.aiApiBase}/models/${encodeURIComponent(config.aiModel)}:generateContent`,
    headers: { 'x-goog-api-key': config.aiApiKey },
    body: {
      systemInstruction: { parts: [{ text: prompt.system }] },
      contents: [{ role: 'user', parts: [{ text: prompt.shared }, { text: prompt.task }] }],
      generationConfig: {
        maxOutputTokens,
        temperature,
        thinkingConfig: { thinkingLevel: config.aiEffort.toUpperCase() },
      },
    },
  }),

  read(payload, config) {
    const { candidates, promptFeedback, usageMetadata: usage } = payload as GeminiPayload;
    const parts = candidates?.[0]?.content?.parts ?? [];
    const visible = parts.filter((part) => part.thought !== true);
    const promptTokens = usage?.promptTokenCount ?? 0;
    const cachedTokens = usage?.cachedContentTokenCount ?? 0;
    const outputTokens = (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
    return {
      text: (visible.length > 0 ? visible : parts).map((part) => part.text ?? '').join(' '),
      stopReason: candidates?.[0]?.finishReason ?? promptFeedback?.blockReason ?? '',
      promptTokens,
      cachedTokens,
      outputTokens,
      // Dollars per million tokens is the same as millionths of a dollar per token.
      microUsd: usage && (
        (promptTokens - cachedTokens * (1 - GEMINI_CACHED_SHARE)) * config.aiInputPrice +
        outputTokens * config.aiOutputPrice
      ),
    };
  },
};

interface OpenRouterPayload {
  error?: { code?: number; message?: string };
  choices?: Array<{
    finish_reason?: string;
    message?: { content?: string | null };
    error?: { code?: number; message?: string };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    cost?: number;
  };
}

/** One key for the models of many companies. https://openrouter.ai/docs */
const openRouter: Provider = {
  request: (config, { prompt, temperature, maxOutputTokens }) => ({
    url: `${config.aiApiBase}/chat/completions`,
    headers: { Authorization: `Bearer ${config.aiApiKey}` },
    body: {
      model: config.aiModel,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: `${prompt.shared}\n\n${prompt.task}` },
      ],
      max_tokens: maxOutputTokens,
      temperature,
      reasoning: { effort: config.aiEffort, exclude: true },
      provider: {
        // Only companies that do not collect the text or train on it. Some still keep
        // it for a while to detect abuse, which the privacy policy says.
        data_collection: 'deny',
        max_price: { prompt: config.aiInputPrice, completion: config.aiOutputPrice },
      },
      // Sends questions about the same comments to the company that just read them.
      session_id: createHash('sha256').update(prompt.shared).digest('hex'),
    },
  }),

  read(payload) {
    const { choices, usage, error } = payload as OpenRouterPayload;
    const choice = choices?.[0];
    const failure = error ?? choice?.error;
    return {
      text: choice?.message?.content ?? '',
      stopReason: choice?.finish_reason ?? '',
      promptTokens: usage?.prompt_tokens ?? 0,
      cachedTokens: usage?.prompt_tokens_details?.cached_tokens ?? 0,
      outputTokens: usage?.completion_tokens ?? 0,
      microUsd: usage?.cost == null ? undefined : usage.cost * 1_000_000,
      error: failure && { status: failure.code ?? 500, message: failure.message ?? '' },
    };
  },
};

export const providers = { gemini, openrouter: openRouter };
