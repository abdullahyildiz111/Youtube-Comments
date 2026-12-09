import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import {
  anyProviderConfigured,
  assertAllowedModelId,
  listAvailableModels,
  resolveDefaultModelId,
} from './providers/catalog.js';
import { requestChat, requestSummary } from './summarize.js';
import {
  AiRequestError,
  type ChatRequest,
  type ChatTurn,
  type IncomingComment,
  type SummaryRequest,
} from './types.js';

function loadLocalEnv(): void {
  if (process.env.NODE_ENV === 'production') return;

  try {
    const envFile = readFileSync(resolve(process.cwd(), '.env'), 'utf8');
    for (const line of envFile.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const separator = trimmed.indexOf('=');
      if (separator === -1) continue;

      const key = trimmed.slice(0, separator).trim();
      const value = trimmed
        .slice(separator + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');

      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch {
    // Local .env is optional.
  }
}

loadLocalEnv();

const MAX_REQUEST_CHARACTERS = 24_000_000;
const MAX_COMMENTS = 200_000;
const MAX_COMMENT_CHARACTERS = 10_000;
const MAX_QUESTION_CHARACTERS = 800;
const MAX_HISTORY_TURNS = 12;
const MAX_TURN_CHARACTERS = 2_000;
const RATE_LIMIT_WINDOW_MS = 60_000;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const port = Number(process.env.PORT) || 3000;
const rateLimitPerMinute = Math.max(
  1,
  Number(process.env.RATE_LIMIT_PER_MINUTE) || 5,
);
const extensionApiToken = process.env.EXTENSION_API_TOKEN?.trim() ?? '';
const rateLimitBuckets = new Map<string, RateLimitBucket>();

export const app = new Hono();

app.use(
  '*',
  cors({
    origin: '*',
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
    models: 'GET /models',
    summarize: 'POST /summarize',
    chat: 'POST /chat',
    defaultModel: resolveDefaultModelId(),
    providersConfigured: listAvailableModels().map((model) => model.provider),
  }),
);

app.get('/health', (context) =>
  context.json({
    ok: true,
    service: 'youtube-comment-summary-api',
  }),
);

app.get('/models', (context) => {
  const blocked = rejectUnauthorized(context, { requireProvider: false });
  if (blocked) return blocked;

  const models = listAvailableModels();
  return context.json({
    defaultModel: resolveDefaultModelId(),
    models: models.map((model) => ({
      id: model.id,
      provider: model.provider,
      label: model.label,
      description: model.description,
    })),
  });
});

app.post(
  '/summarize',
  bodyLimit({
    maxSize: MAX_REQUEST_CHARACTERS * 2,
    onError: (context) =>
      context.json({ error: 'Request body is too large.', code: 'TOO_LARGE' }, 413),
  }),
  async (context) => {
    const blocked = rejectUnauthorized(context);
    if (blocked) return blocked;

    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return context.json({ error: 'Request body must be valid JSON.' }, 400);
    }

    const validatedRequest = validateRequest(body);
    if (typeof validatedRequest === 'string') {
      return context.json({ error: validatedRequest }, 400);
    }

    try {
      const result = await requestSummary(validatedRequest);
      return context.json({
        summary: result.summary,
        commentCount: validatedRequest.comments.length,
        usedComments: result.usedComments,
        model: result.model,
      });
    } catch (error) {
      return aiErrorResponse(context, error, 'summary');
    }
  },
);

app.post(
  '/chat',
  bodyLimit({
    maxSize: MAX_REQUEST_CHARACTERS * 2,
    onError: (context) =>
      context.json({ error: 'Request body is too large.', code: 'TOO_LARGE' }, 413),
  }),
  async (context) => {
    const blocked = rejectUnauthorized(context);
    if (blocked) return blocked;

    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return context.json({ error: 'Request body must be valid JSON.' }, 400);
    }

    const validatedRequest = validateChatRequest(body);
    if (typeof validatedRequest === 'string') {
      return context.json({ error: validatedRequest }, 400);
    }

    try {
      const result = await requestChat(validatedRequest);
      return context.json({
        answer: result.answer,
        commentCount: validatedRequest.comments.length,
        usedComments: result.usedComments,
        model: result.model,
      });
    } catch (error) {
      return aiErrorResponse(context, error, 'chat');
    }
  },
);

app.notFound((context) => context.json({ error: 'Not found.' }, 404));

function getClientIp(forwardedFor: string | undefined): string {
  const firstHop = forwardedFor?.split(',')[0]?.trim();
  return firstHop || 'unknown';
}

function allowRequest(key: string): boolean {
  const now = Date.now();
  const existing = rateLimitBuckets.get(key);

  if (!existing || existing.resetAt <= now) {
    rateLimitBuckets.set(key, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
    return true;
  }

  if (existing.count >= rateLimitPerMinute) {
    return false;
  }

  existing.count += 1;
  return true;
}

function rejectUnauthorized(
  context: Context,
  options: { requireProvider?: boolean } = {},
) {
  const requireProvider = options.requireProvider !== false;

  if (requireProvider && !anyProviderConfigured()) {
    console.error('No AI provider API keys are configured.');
    return context.json(
      { error: 'Summary service is not configured.', code: 'NOT_CONFIGURED' },
      503,
    );
  }

  if (extensionApiToken) {
    const authorization = context.req.header('Authorization') ?? '';
    const providedToken = authorization.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length).trim()
      : '';

    if (providedToken !== extensionApiToken) {
      return context.json({ error: 'Unauthorized.', code: 'UNAUTHORIZED' }, 401);
    }
  }

  if (requireProvider) {
    const clientIp = getClientIp(context.req.header('X-Forwarded-For'));
    if (!allowRequest(clientIp)) {
      return context.json(
        {
          error: 'Too many summary requests. Please wait a minute.',
          code: 'RATE_LIMITED',
        },
        429,
      );
    }
  }

  return null;
}

function aiErrorResponse(
  context: Context,
  error: unknown,
  kind: 'summary' | 'chat',
) {
  if (error instanceof AiRequestError) {
    if (error.code === 'DAILY_QUOTA') {
      return context.json(
        {
          error:
            'The AI quota for today is used up. Please try again tomorrow or switch models in settings.',
          code: error.code,
        },
        429,
      );
    }

    if (error.code === 'RATE_LIMITED') {
      return context.json(
        {
          error:
            'The AI service is rate-limited. Please wait a minute and try again, or switch models in settings.',
          code: error.code,
        },
        429,
      );
    }

    if (error.code === 'TIMEOUT') {
      return context.json(
        { error: 'The AI service took too long to respond.', code: error.code },
        504,
      );
    }

    if (error.code === 'CONTEXT_TOO_LARGE') {
      return context.json(
        {
          error:
            'The comment set is too large for the selected model. Try again — the service will sample top comments automatically.',
          code: error.code,
        },
        413,
      );
    }

    if (error.code === 'EMPTY_RESPONSE') {
      return context.json(
        {
          error:
            kind === 'chat'
              ? 'The AI service returned an empty answer. Please try again.'
              : 'The AI service returned an empty summary. Please try again.',
          code: error.code,
        },
        502,
      );
    }

    if (error.code === 'NETWORK') {
      return context.json(
        {
          error: 'The AI provider could not be reached. Check the server network egress.',
          code: error.code,
        },
        502,
      );
    }

    console.error(kind === 'chat' ? 'Chat request failed' : 'Summary request failed', error);
    const fallback =
      kind === 'chat'
        ? 'The AI service could not answer that question.'
        : 'The AI service could not create a summary.';
    return context.json(
      {
        error: error.detail ? `${fallback} ${error.detail}` : fallback,
        code: error.code,
      },
      502,
    );
  }

  console.error(kind === 'chat' ? 'Chat request failed' : 'Summary request failed', error);
  const fallback =
    kind === 'chat'
      ? 'The AI service could not answer that question.'
      : 'The AI service could not create a summary.';
  const detail =
    error instanceof Error && error.message ? error.message.slice(0, 220) : '';
  return context.json(
    { error: detail ? `${fallback} ${detail}` : fallback, code: 'PROVIDER_ERROR' },
    502,
  );
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

function readReplyLanguage(value: unknown): { code: string; name: string } | string {
  const code = value == null || value === '' ? 'en' : value;
  if (typeof code !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z]{4})?(?:-[A-Za-z]{2})?$/.test(code)) {
    return 'Choose a supported language.';
  }

  let name: string | undefined;
  try {
    name = languageNames.of(code);
  } catch {
    return 'Choose a supported language.';
  }

  if (!name || name.toLowerCase() === code.toLowerCase()) {
    return 'Choose a supported language.';
  }

  return { code, name };
}

function validateRequest(value: unknown): SummaryRequest | string {
  if (!value || typeof value !== 'object') {
    return 'The request body must be an object.';
  }

  const candidate = value as Partial<SummaryRequest> & { model?: unknown };

  if (
    typeof candidate.videoId !== 'string' ||
    !/^[\w-]{6,20}$/.test(candidate.videoId)
  ) {
    return 'A valid YouTube video ID is required.';
  }

  if (
    typeof candidate.videoTitle !== 'string' ||
    candidate.videoTitle.length > 500
  ) {
    return 'A valid video title is required.';
  }

  if (
    !Array.isArray(candidate.comments) ||
    candidate.comments.length === 0 ||
    candidate.comments.length > MAX_COMMENTS
  ) {
    return `Between 1 and ${MAX_COMMENTS} comments are required.`;
  }

  let totalCharacters = candidate.videoTitle.length;
  const comments: IncomingComment[] = [];

  for (const comment of candidate.comments) {
    if (
      !comment ||
      typeof comment !== 'object' ||
      typeof comment.text !== 'string'
    ) {
      return 'Every comment must contain text.';
    }

    const text = comment.text.trim();
    if (!text || text.length > MAX_COMMENT_CHARACTERS) {
      return `Each comment must contain 1-${MAX_COMMENT_CHARACTERS} characters.`;
    }

    totalCharacters += text.length;
    if (totalCharacters > MAX_REQUEST_CHARACTERS) {
      return 'The captured comments are too large for one summary request.';
    }

    const likeCount =
      typeof comment.likeCount === 'string' || comment.likeCount == null
        ? comment.likeCount ?? null
        : null;

    comments.push({
      text,
      isReply: comment.isReply === true,
      likeCount,
    });
  }

  const language = readReplyLanguage(
    (candidate as { language?: unknown }).language,
  );
  if (typeof language === 'string') return language;

  const modelIdRaw =
    typeof candidate.modelId === 'string'
      ? candidate.modelId
      : typeof candidate.model === 'string'
        ? candidate.model
        : undefined;
  const model = assertAllowedModelId(modelIdRaw);
  if (typeof model === 'string') return model;

  return {
    videoId: candidate.videoId,
    videoTitle: candidate.videoTitle.trim(),
    comments,
    language: language.code,
    languageName: language.name,
    modelId: model.id,
  };
}

function validateChatRequest(value: unknown): ChatRequest | string {
  if (!value || typeof value !== 'object') {
    return 'The request body must be an object.';
  }

  const candidate = value as Partial<ChatRequest> & { model?: unknown };
  const base = validateRequest({
    videoId: candidate.videoId,
    videoTitle: candidate.videoTitle,
    comments: candidate.comments,
    language: candidate.language,
    modelId: candidate.modelId,
    model: candidate.model,
  });
  if (typeof base === 'string') return base;

  if (
    typeof candidate.question !== 'string' ||
    !candidate.question.trim() ||
    candidate.question.length > MAX_QUESTION_CHARACTERS
  ) {
    return `A question of 1-${MAX_QUESTION_CHARACTERS} characters is required.`;
  }

  const history: ChatTurn[] = [];
  if (candidate.history != null) {
    if (!Array.isArray(candidate.history) || candidate.history.length > MAX_HISTORY_TURNS) {
      return `Chat history must contain at most ${MAX_HISTORY_TURNS} messages.`;
    }

    for (const turn of candidate.history) {
      if (
        !turn ||
        typeof turn !== 'object' ||
        (turn.role !== 'user' && turn.role !== 'assistant') ||
        typeof turn.text !== 'string'
      ) {
        return 'Each chat message must include a role and text.';
      }

      const text = turn.text.trim();
      if (!text || text.length > MAX_TURN_CHARACTERS) {
        return `Each chat message must contain 1-${MAX_TURN_CHARACTERS} characters.`;
      }

      history.push({ role: turn.role, text });
    }
  }

  return {
    ...base,
    question: candidate.question.trim(),
    history,
  };
}

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateLimitBuckets) {
    if (bucket.resetAt <= now) {
      rateLimitBuckets.delete(key);
    }
  }
}, RATE_LIMIT_WINDOW_MS).unref();

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fileURLToPath(import.meta.url) === resolve(entry);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  serve(
    {
      fetch: app.fetch,
      port,
      hostname: '0.0.0.0',
    },
    (info) => {
      console.log(`Summary API listening on http://localhost:${info.port}`);
      if (!anyProviderConfigured()) {
        console.warn(
          'No AI provider keys are set. POST /summarize and /chat will return 503.',
        );
      }
    },
  );
}
