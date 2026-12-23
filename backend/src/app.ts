import { timingSafeEqual } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { AiGate } from './ai-gate.js';
import { clientKey, resolveClientIp } from './client-ip.js';
import type { AppConfig } from './config.js';
import { AiError } from './errors.js';
import { generateText } from './gemini.js';
import { DailyCounter, MinuteLimiter } from './limits.js';
import { buildChatPrompt, buildSummaryPrompt } from './prompts.js';
import type { AnswerFormat, SummaryRequest } from './types.js';
import { validateChatRequest, validateSummaryRequest } from './validation.js';

// The extension sends at most 120,000 bytes of comments. JSON quoting can
// double that, and the chat history comes on top.
const MAX_BODY_BYTES = 1_000_000;

const EXTENSION_ORIGIN = /^(?:chrome|moz|safari-web)-extension:\/\//;

function sameText(first: string, second: string): boolean {
  const left = Buffer.from(first);
  const right = Buffer.from(second);
  return left.length === right.length && timingSafeEqual(left, right);
}

function socketAddress(context: Context): string | undefined {
  try {
    return getConnInfo(context).remote.address;
  } catch {
    return undefined;
  }
}

function errorResponse(context: Context, error: unknown, format: AnswerFormat) {
  const isChat = format === 'answer';
  const code = error instanceof AiError ? error.code : 'FAILED';

  switch (code) {
    case 'DAILY_LIMIT':
      return context.json(
        { error: 'The free AI quota for today is used up. Please try again tomorrow.' },
        429,
      );
    case 'BUSY': {
      const seconds = Math.ceil((error as AiError).retryAfterMs / 1_000);
      context.header('Retry-After', String(Math.max(1, seconds)));
      return context.json(
        { error: 'The free AI service is busy. Please try again shortly.' },
        429,
      );
    }
    case 'TIMEOUT':
      return context.json({ error: 'The AI service took too long to respond.' }, 504);
    case 'EMPTY':
      return context.json(
        {
          error: `The AI service returned an empty ${isChat ? 'answer' : 'summary'}. Please try again.`,
        },
        502,
      );
    case 'CANCELLED':
      // The browser has gone, so nobody reads this.
      return context.body(null, 408);
    case 'FAILED': {
      if (!(error instanceof AiError)) console.error('Unexpected error', error);
      const fallback = isChat
        ? 'The AI service could not answer that question.'
        : 'The AI service could not create a summary.';
      const detail = error instanceof AiError ? error.detail : '';
      return context.json({ error: detail ? `${fallback} ${detail}` : fallback }, 502);
    }
  }
}

export function createApp(config: AppConfig) {
  const app = new Hono();
  const minuteLimiter = new MinuteLimiter(config.rateLimitPerMinute);
  const dailyRequests = new DailyCounter(config.dailyLimitPerClient);
  const ai = {
    config,
    dailyCalls: new DailyCounter(config.dailyAiCallLimit),
    gate: new AiGate({
      maxConcurrent: config.aiMaxConcurrent,
      gapMs: config.aiRequestGapMs,
      maxQueue: config.aiMaxQueue,
      maxWaitMs: config.aiMaxWaitMs,
    }),
  };

  app.use(
    '*',
    cors({
      origin: (origin) => (EXTENSION_ORIGIN.test(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      maxAge: 86_400,
    }),
  );

  app.get('/', (context) =>
    context.json({
      ok: true,
      service: 'youtube-comment-summary-api',
      health: '/health',
      summarize: 'POST /summarize',
      chat: 'POST /chat',
      geminiConfigured: Boolean(config.geminiApiKey),
    }),
  );

  app.get('/health', (context) =>
    context.json({ ok: true, service: 'youtube-comment-summary-api' }),
  );

  function reject(context: Context, client: string) {
    if (!config.geminiApiKey) {
      console.error('GEMINI_API_KEY is not configured.');
      return context.json({ error: 'Summary service is not configured.' }, 503);
    }

    // Browsers always name the page a cross-site POST came from. Without this,
    // any website could spend the quota through its visitors, each of them a
    // different client to the limits below.
    const origin = context.req.header('Origin');
    if (origin && !EXTENSION_ORIGIN.test(origin)) {
      return context.json({ error: 'Unauthorized.' }, 403);
    }

    if (config.extensionApiToken) {
      const provided = context.req.header('Authorization')?.match(/^Bearer\s+(.+)$/)?.[1] ?? '';
      if (!sameText(provided.trim(), config.extensionApiToken)) {
        return context.json({ error: 'Unauthorized.' }, 401);
      }
    }

    if (!minuteLimiter.allow(client)) {
      return context.json(
        { error: 'Too many summary requests. Please wait a minute.' },
        429,
      );
    }

    return null;
  }

  function aiRoute<T extends SummaryRequest>(
    path: string,
    format: AnswerFormat,
    validate: (body: unknown) => T | string,
    buildPrompt: (request: T) => string,
    resultKey: 'summary' | 'answer',
  ): void {
    app.post(
      path,
      bodyLimit({
        maxSize: MAX_BODY_BYTES,
        onError: (context) => context.json({ error: 'Request body is too large.' }, 413),
      }),
      async (context) => {
        const client = clientKey(
          resolveClientIp(
            socketAddress(context),
            context.req.header('X-Forwarded-For'),
            config.trustedProxyHops,
          ),
        );
        const rejected = reject(context, client);
        if (rejected) return rejected;

        let body: unknown;
        try {
          body = await context.req.json();
        } catch {
          return context.json({ error: 'Request body must be valid JSON.' }, 400);
        }

        const request = validate(body);
        if (typeof request === 'string') return context.json({ error: request }, 400);

        if (!dailyRequests.take(client)) {
          return errorResponse(context, new AiError('DAILY_LIMIT'), format);
        }

        try {
          const text = await generateText(
            ai,
            buildPrompt(request),
            request.languageName,
            format,
            context.req.raw.signal,
          );
          return context.json({
            [resultKey]: text,
            commentCount: request.totalComments,
            usedComments: request.comments.length,
            model: config.geminiModel,
          });
        } catch (error) {
          if (error instanceof AiError && error.code === 'BUSY') dailyRequests.refund(client);
          return errorResponse(context, error, format);
        }
      },
    );
  }

  aiRoute('/summarize', 'paragraph', validateSummaryRequest, buildSummaryPrompt, 'summary');
  aiRoute('/chat', 'answer', validateChatRequest, buildChatPrompt, 'answer');

  app.notFound((context) => context.json({ error: 'Not found.' }, 404));

  setInterval(() => minuteLimiter.prune(), 60_000).unref();

  return app;
}
