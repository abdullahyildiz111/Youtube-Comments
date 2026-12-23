import { timingSafeEqual } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { Accounts, type AccountStatus, type User } from './accounts.js';
import { generateText } from './ai.js';
import { AiGate } from './ai-gate.js';
import { MonthlyBudget, pocketBaseSpendStore } from './budget.js';
import { clientKey, resolveClientIp } from './client-ip.js';
import { missingKeyMessage, type AppConfig } from './config.js';
import { AiError } from './errors.js';
import { DailyCounter, MinuteLimiter } from './limits.js';
import type { ActionKind } from './plans.js';
import { PocketBase } from './pocketbase.js';
import { buildChatPrompt, buildSummaryPrompt, type Prompt } from './prompts.js';
import type { AnswerFormat, SummaryRequest } from './types.js';
import {
  validateChatRequest,
  validateSignInFinish,
  validateSignInStart,
  validateSummaryRequest,
} from './validation.js';

// JSON quoting can double the size of short comments, and the chat history comes
// on top.
const maxBodyBytes = (commentBytes: number) => Math.max(1_000_000, commentBytes * 2 + 100_000);

// Several people can share one address, so with accounts this only stops floods.
const REQUESTS_PER_ADDRESS_PER_MINUTE = 60;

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

function bearerToken(context: Context): string {
  return context.req.header('Authorization')?.match(/^Bearer\s+(.+)$/)?.[1]?.trim() ?? '';
}

/** `code` tells the extension what to offer next, whatever the wording. */
function signInRequired(context: Context) {
  return context.json(
    { error: 'Sign in to use AI summaries and questions.', code: 'SIGN_IN' },
    401,
  );
}

function limitReached(context: Context, kind: ActionKind, account: AccountStatus) {
  const what =
    account.plan === 'paid'
      ? 'AI actions'
      : `free ${kind === 'summary' ? 'summaries' : 'questions'}`;
  return context.json(
    { error: `You have used all your ${what} for this month.`, code: 'PLAN_LIMIT', account },
    402,
  );
}

function accountsUnavailable(context: Context, error: unknown) {
  console.error('PocketBase request failed', error);
  return context.json(
    { error: 'Accounts are unavailable right now. Please try again shortly.' },
    503,
  );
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
    case 'MONTHLY_BUDGET':
      return context.json(
        { error: 'The AI service has reached its limit for this month. Please try again later.' },
        503,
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
  const addressLimiter = new MinuteLimiter(REQUESTS_PER_ADDRESS_PER_MINUTE);
  const pocketBase =
    config.pocketBaseUrl && config.pocketBaseToken
      ? new PocketBase(config.pocketBaseUrl, config.pocketBaseToken)
      : null;
  const accounts = pocketBase && new Accounts(pocketBase);
  accounts?.ready().catch((error: unknown) => {
    console.error('PocketBase is not ready. The next request tries again.', error);
  });

  const ai = {
    config,
    dailyCalls: new DailyCounter(config.dailyAiCallLimit),
    budget: new MonthlyBudget(
      config.monthlyAiBudgetUsd * 1_000_000,
      pocketBase ? pocketBaseSpendStore(pocketBase) : undefined,
    ),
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
      aiConfigured: Boolean(config.aiApiKey),
      model: config.aiModel,
      // Tells the extension how much to send.
      commentBytes: config.commentBytes,
      accounts: Boolean(accounts),
    }),
  );

  app.get('/health', (context) =>
    context.json({ ok: true, service: 'youtube-comment-summary-api' }),
  );

  function clientOf(context: Context): string {
    return clientKey(
      resolveClientIp(
        socketAddress(context),
        context.req.header('X-Forwarded-For'),
        config.trustedProxyHops,
      ),
    );
  }

  function rejectOrigin(context: Context) {
    // Browsers always name the page a cross-site POST came from. Without this,
    // any website could spend the quota through its visitors, each of them a
    // different client to the limits below.
    const origin = context.req.header('Origin');
    return origin && !EXTENSION_ORIGIN.test(origin)
      ? context.json({ error: 'Unauthorized.' }, 403)
      : null;
  }

  function tooMany(context: Context) {
    return context.json({ error: 'Too many summary requests. Please wait a minute.' }, 429);
  }

  function reject(context: Context, client: string) {
    if (!config.aiApiKey) {
      console.error(missingKeyMessage(config));
      return context.json({ error: 'Summary service is not configured.' }, 503);
    }

    const wrongOrigin = rejectOrigin(context);
    if (wrongOrigin) return wrongOrigin;

    // With accounts, the Authorization header carries the person's own token.
    if (accounts) return addressLimiter.allow(client) ? null : tooMany(context);

    if (config.extensionApiToken && !sameText(bearerToken(context), config.extensionApiToken)) {
      return context.json({ error: 'Unauthorized.' }, 401);
    }

    return minuteLimiter.allow(client) ? null : tooMany(context);
  }

  /** Routes about the account itself. They answer 404 while accounts are off. */
  function accountRoute(
    method: 'GET' | 'POST',
    path: string,
    handle: (context: Context, accounts: Accounts) => Promise<Response>,
  ): void {
    app.on(method, path, bodyLimit({ maxSize: 10_000 }), async (context) => {
      if (!accounts) return context.json({ error: 'Not found.' }, 404);
      const wrongOrigin = rejectOrigin(context);
      if (wrongOrigin) return wrongOrigin;
      if (!addressLimiter.allow(clientOf(context))) return tooMany(context);
      try {
        await accounts.ready();
        return await handle(context, accounts);
      } catch (error) {
        return accountsUnavailable(context, error);
      }
    });
  }

  accountRoute('POST', '/auth/start', async (context, accounts) => {
    const request = validateSignInStart(await context.req.json().catch(() => null));
    if (typeof request === 'string') return context.json({ error: request }, 400);
    const start = await accounts.startSignIn(request.redirectUrl);
    if (start) return context.json(start);
    console.error('Google sign-in is not set up for the PocketBase users collection.');
    return context.json({ error: 'Sign-in is not set up yet.' }, 503);
  });

  accountRoute('POST', '/auth/finish', async (context, accounts) => {
    const request = validateSignInFinish(await context.req.json().catch(() => null));
    if (typeof request === 'string') return context.json({ error: request }, 400);
    const session = await accounts.finishSignIn(
      request.code,
      request.codeVerifier,
      request.redirectUrl,
    );
    if (!session) return context.json({ error: 'Sign-in failed. Please try again.' }, 401);
    return context.json({
      token: session.token,
      account: await accounts.status(session.user),
    });
  });

  accountRoute('GET', '/account', async (context, accounts) => {
    const token = bearerToken(context);
    const session = token ? await accounts.verify(token) : null;
    if (!session) return signInRequired(context);
    // The fresh token keeps people who use the extension signed in.
    return context.json({
      token: session.token,
      account: await accounts.status(session.user),
    });
  });

  function aiRoute<T extends SummaryRequest>(
    path: string,
    format: AnswerFormat,
    validate: (body: unknown, commentBytes: number) => T | string,
    buildPrompt: (request: T) => Prompt,
    resultKey: 'summary' | 'answer',
  ): void {
    const kind: ActionKind = resultKey === 'summary' ? 'summary' : 'question';

    app.post(
      path,
      bodyLimit({
        maxSize: maxBodyBytes(config.commentBytes),
        onError: (context) => context.json({ error: 'Request body is too large.' }, 413),
      }),
      async (context) => {
        const client = clientOf(context);
        const rejected = reject(context, client);
        if (rejected) return rejected;

        let body: unknown;
        try {
          body = await context.req.json();
        } catch {
          return context.json({ error: 'Request body must be valid JSON.' }, 400);
        }

        const request = validate(body, config.commentBytes);
        if (typeof request === 'string') return context.json({ error: request }, 400);

        let user: User | null = null;
        let account: AccountStatus | undefined;
        if (accounts) {
          try {
            await accounts.ready();
            const token = bearerToken(context);
            user = (token ? await accounts.verify(token) : null)?.user ?? null;
            if (!user) return signInRequired(context);
            if (!minuteLimiter.allow(user.id)) return tooMany(context);
            const taken = await accounts.take(user, kind);
            if (!taken.allowed) return limitReached(context, kind, taken.status);
            account = taken.status;
          } catch (error) {
            return accountsUnavailable(context, error);
          }
        } else if (!dailyRequests.take(client)) {
          return errorResponse(context, new AiError('DAILY_LIMIT'), format);
        }

        try {
          const text = await generateText(
            ai,
            buildPrompt(request),
            format,
            context.req.raw.signal,
          );
          return context.json({
            [resultKey]: text,
            commentCount: request.totalComments,
            usedComments: request.comments.length,
            model: config.aiModel,
            account,
          });
        } catch (error) {
          const code = error instanceof AiError ? error.code : 'FAILED';
          if (accounts && user) {
            // People only pay for answers they got. Closing the browser halfway
            // still counts, or it would be a way around the limit.
            if (code !== 'CANCELLED') {
              await accounts.refund(user, kind).catch((refundError: unknown) => {
                console.error('An AI action could not be given back', refundError);
              });
            }
          } else if (code === 'BUSY') {
            dailyRequests.refund(client);
          }
          return errorResponse(context, error, format);
        }
      },
    );
  }

  aiRoute('/summarize', 'paragraph', validateSummaryRequest, buildSummaryPrompt, 'summary');
  aiRoute('/chat', 'answer', validateChatRequest, buildChatPrompt, 'answer');

  app.notFound((context) => context.json({ error: 'Not found.' }, 404));

  setInterval(() => {
    minuteLimiter.prune();
    addressLimiter.prune();
  }, 60_000).unref();

  return app;
}
