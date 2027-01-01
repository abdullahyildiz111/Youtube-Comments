import { timingSafeEqual } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode, StatusCode } from 'hono/utils/http-status';
import {
  Accounts,
  isRunning,
  type AccountStatus,
  type Admission,
  type Session,
  type User,
} from './accounts.js';
import { AiGate } from './ai-gate.js';
import { BodyReader, MAX_BODY_BYTES } from './body.js';
import { AccountBudgets, MonthlyBudget, pocketBaseSpendStore } from './budget.js';
import { CheckoutLinks, addCheckout } from './checkout.js';
import { clientKey, resolveClientIp } from './client-ip.js';
import {
  missingKeyMessage,
  missingPolarSettings,
  plansForSale,
  type AppConfig,
} from './config.js';
import { AiError } from './errors.js';
import { MinuteLimiter, UsageCounter } from './limits.js';
import { PocketBase } from './pocketbase.js';
import { Polar, PolarError } from './polar.js';
import { PROGRESS_TYPE, streamProgress, type Outcome } from './progress.js';
import type { ThreadRequest } from './prompts.js';
import { planReading, readThread, type ReadingPlan } from './reading.js';
import { addSite } from './site.js';
import {
  validateChatRequest,
  validateCheckout,
  validateSignInFinish,
  validateSignInStart,
  validateSummaryRequest,
} from './validation.js';

// Several people can share one address, so with accounts this only stops floods.
const REQUESTS_PER_ADDRESS_PER_MINUTE = 60;

// People who have not signed in can use this part of the AI's daily calls and
// monthly money at most. Whoever abuses that cannot take the AI from the others.
// Half of no limit is no limit, so then only the limit per address is left.
const GUEST_SHARE = 0.5;

type ActionKind = 'summary' | 'question';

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
const SIGN_IN: Outcome = {
  status: 401,
  body: { error: 'Sign in to use the AI features.', code: 'SIGN_IN' },
};

const TOO_MANY: Outcome = {
  status: 429,
  body: { error: 'Too many summary requests. Please wait a minute.' },
};

function limitReached(account: AccountStatus): Outcome {
  return {
    status: 402,
    body: {
      error: 'You have used all your videos for this month.',
      code: 'PLAN_LIMIT',
      account,
    },
  };
}

function accountsUnavailable(error: unknown): Outcome {
  console.error('PocketBase request failed', error);
  return {
    status: 503,
    body: { error: 'Accounts are unavailable right now. Please try again shortly.' },
  };
}

function aiProblem(error: unknown, kind: ActionKind): Outcome {
  const isQuestion = kind === 'question';
  const problem = (status: number, message: string): Outcome => ({
    status,
    body: { error: message },
  });

  switch (error instanceof AiError ? error.code : 'FAILED') {
    case 'DAILY_LIMIT':
      return problem(429, 'The AI limit for today has been reached. Please try again tomorrow.');
    case 'MONTHLY_BUDGET':
      return problem(
        503,
        'The AI service has reached its limit for this month. Please try again later.',
      );
    case 'ACCOUNT_BUDGET':
      return {
        status: 402,
        body: {
          error: 'You have reached the fair-use limit of your plan for this month. It resets next month.',
          code: 'FAIR_USE',
        },
      };
    case 'BUSY':
      return {
        ...problem(429, 'The AI service is busy. Please try again shortly.'),
        retryAfterSeconds: Math.max(1, Math.ceil((error as AiError).retryAfterMs / 1_000)),
      };
    case 'TIMEOUT':
      return problem(504, 'The AI service took too long to respond.');
    case 'EMPTY':
      return problem(
        502,
        `The AI service returned an empty ${isQuestion ? 'answer' : 'summary'}. Please try again.`,
      );
    case 'CANCELLED':
      // The browser has gone, so nobody reads this.
      return { status: 408, body: null };
    case 'TOO_LONG':
    case 'FAILED': {
      if (!(error instanceof AiError)) console.error('Unexpected error', error);
      const fallback = isQuestion
        ? 'The AI service could not answer that question.'
        : 'The AI service could not create a summary.';
      const detail = error instanceof AiError ? error.detail : '';
      return problem(502, detail ? `${fallback} ${detail}` : fallback);
    }
  }
}

function send(context: Context, { status, body, retryAfterSeconds }: Outcome): Response {
  if (retryAfterSeconds) context.header('Retry-After', String(retryAfterSeconds));
  return body
    ? context.json(body, status as ContentfulStatusCode)
    : context.body(null, status as StatusCode);
}

/** Tests can name another owner. It cannot be set from the environment. */
export function createApp(config: AppConfig, ownerEmailHash?: string) {
  const app = new Hono();
  const minuteLimiter = new MinuteLimiter(config.rateLimitPerMinute);
  const dailyRequests = new UsageCounter(config.dailyLimitPerClient);
  const addressLimiter = new MinuteLimiter(REQUESTS_PER_ADDRESS_PER_MINUTE);
  const guestSummaries = new UsageCounter(config.guestSummariesPerAddress, 'month');
  const guestCalls = new UsageCounter(config.dailyAiCallLimit * GUEST_SHARE);
  const pocketBase =
    config.pocketBaseUrl && config.pocketBaseToken
      ? new PocketBase(config.pocketBaseUrl, config.pocketBaseToken)
      : null;
  const polar =
    pocketBase && missingPolarSettings(config).length === 0
      ? new Polar({
          accessToken: config.polarAccessToken,
          apiBase: config.polarApiBase,
          webhookSecret: config.polarWebhookSecret,
          products: config.polarProducts,
        })
      : null;
  const provider = config.polarEnvironment === 'sandbox' ? 'polar-sandbox' : 'polar';
  const forSale = plansForSale(config);
  const accounts =
    pocketBase &&
    new Accounts(pocketBase, {
      provider: polar && provider,
      forSale: forSale.length > 0,
      ownerEmailHash,
    });
  const accountBudgets =
    accounts && new AccountBudgets((userId) => accounts.spendStore(userId));
  // Anyone could make links with an empty key, but without Polar there are none.
  const checkoutLinks = new CheckoutLinks(config.siteUrl, config.polarAccessToken);
  accounts?.ready().catch((error: unknown) => {
    console.error('PocketBase is not ready. The next request tries again.', error);
  });

  const ai = {
    config,
    dailyCalls: new UsageCounter(config.dailyAiCallLimit),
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
  const bodies = new BodyReader();

  app.use(
    '*',
    cors({
      origin: (origin) => (EXTENSION_ORIGIN.test(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Content-Encoding', 'Accept', 'Authorization'],
      maxAge: 86_400,
    }),
  );

  const site = addSite(app, config);
  if (site) {
    addCheckout(app, site, {
      config,
      accounts,
      polar,
      links: checkoutLinks,
      allow: (context) => addressLimiter.allow(clientOf(context)),
    });
  }

  // The website takes '/' once it is set up.
  app.on('GET', ['/', '/info'], (context) =>
    context.json({
      ok: true,
      service: 'youtube-comment-summary-api',
      health: '/health',
      summarize: 'POST /summarize',
      chat: 'POST /chat',
      aiConfigured: Boolean(config.aiApiKey),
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

  function reject(context: Context, client: string) {
    if (!config.aiApiKey) {
      console.error(missingKeyMessage(config));
      return context.json({ error: 'Summary service is not configured.' }, 503);
    }

    const wrongOrigin = rejectOrigin(context);
    if (wrongOrigin) return wrongOrigin;

    // With accounts, the Authorization header carries the person's own token.
    if (accounts) return addressLimiter.allow(client) ? null : send(context, TOO_MANY);

    if (config.extensionApiToken && !sameText(bearerToken(context), config.extensionApiToken)) {
      return context.json({ error: 'Unauthorized.' }, 401);
    }

    return minuteLimiter.allow(client) ? null : send(context, TOO_MANY);
  }

  /** Counts a summary for someone without an account. False if they have to sign in now. */
  async function takeGuestSummary(client: string, plan: ReadingPlan): Promise<boolean> {
    if (!(await ai.budget.isBelow(GUEST_SHARE, plan.ceiling)) || !guestSummaries.take(client)) {
      return false;
    }
    if (guestCalls.take('all', plan.calls)) return true;
    guestSummaries.refund(client);
    return false;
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
      if (!addressLimiter.allow(clientOf(context))) return send(context, TOO_MANY);
      try {
        await accounts.ready();
        return await handle(context, accounts);
      } catch (error) {
        return send(context, accountsUnavailable(error));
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

  /** An account route for people who are signed in. */
  function memberRoute(
    method: 'GET' | 'POST',
    path: string,
    handle: (context: Context, session: Session, accounts: Accounts) => Promise<Response>,
  ): void {
    accountRoute(method, path, async (context, accounts) => {
      const token = bearerToken(context);
      const session = token ? await accounts.verify(token) : null;
      return session ? handle(context, session, accounts) : send(context, SIGN_IN);
    });
  }

  memberRoute('GET', '/account', async (context, { token, user }, accounts) =>
    // The fresh token keeps people who use the extension signed in.
    context.json({ token, account: await accounts.status(user) }),
  );

  memberRoute('POST', '/account/delete', async (context, { user }, accounts) => {
    const subscription = await accounts.subscription(user.id);
    if (isRunning(subscription)) {
      try {
        if (!polar) throw new PolarError(0, 'Polar is not set up.');
        await polar.revoke(subscription.provider_id!);
      } catch (error) {
        // Never delete the account of someone who would go on paying.
        console.error('A subscription could not be cancelled', error);
        return context.json(
          { error: 'Your subscription could not be cancelled, so nothing was deleted. Please try again later.' },
          502,
        );
      }
    }
    // Nobody is charged any more, so a problem at Polar does not have to stop this.
    await polar?.deleteCustomer(user.id).catch((error: unknown) => {
      console.error(`Delete the customer with the external ID ${user.id} in Polar`, error);
    });
    await accounts.deleteUser(user);
    return context.json({ ok: true });
  });

  /** Answers with the address of a page at Polar. */
  function billingRoute(
    path: string,
    findUrl: (
      polar: Polar,
      user: User,
      accounts: Accounts,
      context: Context,
    ) => Promise<string | { problem: string } | null>,
  ): void {
    memberRoute('POST', path, async (context, { user }, accounts) => {
      if (!polar) return context.json({ error: 'Not found.' }, 404);
      try {
        const url = await findUrl(polar, user, accounts, context);
        if (!url) return context.json({ error: 'Not found.' }, 404);
        return typeof url === 'string'
          ? context.json({ url })
          : context.json({ error: url.problem }, 400);
      } catch (error) {
        if (!(error instanceof PolarError)) throw error;
        console.error('Polar request failed', error);
        return context.json(
          { error: 'Payments are unavailable right now. Please try again shortly.' },
          502,
        );
      }
    });
  }

  /**
   * With a plan, the page at Polar where it is paid. Without one, our page where
   * people choose. Whoever has a subscription always gets our page, which changes
   * that one, because nobody should pay twice.
   */
  billingRoute('/billing/checkout', async (polar, user, accounts, context) => {
    const wanted = validateCheckout(await context.req.json().catch(() => null));
    if (typeof wanted === 'string') return { problem: wanted };
    const { plan } = wanted;
    const isSubscribed = isRunning(await accounts.subscription(user.id));
    // The owner has everything already, and there may be nothing to change to.
    if (forSale.length === 0 || (await accounts.isUnlimited(user))) {
      return isSubscribed ? polar.createPortalSession(user.id, config.siteUrl) : null;
    }
    if (plan && !forSale.includes(plan)) return null;
    return plan && !isSubscribed
      ? polar.createCheckout(user, config.siteUrl, plan)
      : checkoutLinks.make(user.id, plan);
  });

  billingRoute('/billing/portal', async (polar, user, accounts) => {
    const current = await accounts.subscription(user.id);
    return current?.provider_id ? polar.createPortalSession(user.id, config.siteUrl) : null;
  });

  // Polar calls this. It repeats a message up to ten times, until the answer is 200.
  app.post('/billing/webhook', bodyLimit({ maxSize: 200_000 }), async (context) => {
    if (!polar || !accounts) return context.json({ error: 'Not found.' }, 404);
    const rawBody = await context.req.text();
    const signed = polar.isSigned(rawBody, {
      id: context.req.header('webhook-id') ?? '',
      timestamp: context.req.header('webhook-timestamp') ?? '',
      signature: context.req.header('webhook-signature') ?? '',
    });
    if (!signed) return context.json({ error: 'Unauthorized.' }, 403);
    try {
      const change = polar.readChange(rawBody);
      if (change) {
        await accounts.ready();
        await accounts.saveSubscription(change);
      }
      return context.json({ ok: true });
    } catch (error) {
      console.error('A message from Polar could not be handled', error);
      return context.json({ error: 'Please send this again.' }, 500);
    }
  });

  interface Payer {
    client: string;
    user: User | null;
    account?: AccountStatus;
    /** What the AI may cost for this person. Nobody is told about it. */
    budget?: MonthlyBudget;
    /** The owner, who no limit stops. */
    unlimited?: boolean;
    counted?: Admission['counted'];
  }

  /** Checks who asks and whether their plan has room for it. */
  async function admit(
    context: Context,
    client: string,
    kind: ActionKind,
    videoId: string,
    plan: ReadingPlan,
  ): Promise<Payer | Outcome> {
    if (!accounts) {
      return dailyRequests.take(client)
        ? { client, user: null }
        : aiProblem(new AiError('DAILY_LIMIT'), kind);
    }
    try {
      await accounts.ready();
      const token = bearerToken(context);
      if (!token) {
        return kind === 'summary' && (await takeGuestSummary(client, plan))
          ? { client, user: null }
          : SIGN_IN;
      }
      const user = (await accounts.verify(token))?.user;
      if (!user) return SIGN_IN;
      const unlimited = await accounts.isUnlimited(user);
      if (!unlimited && !minuteLimiter.allow(user.id)) return TOO_MANY;
      const { allowed, status, counted } = await accounts.admit(user, videoId, kind, unlimited);
      if (!allowed) return limitReached(status);
      const budget = accountBudgets?.of(user.id, config.planAiUsd[status.planId] * 1_000_000);
      return { client, user, account: status, budget, unlimited, counted };
    } catch (error) {
      return accountsUnavailable(error);
    }
  }

  async function giveBack({ client, user, counted }: Payer, error: unknown): Promise<void> {
    const code = error instanceof AiError ? error.code : 'FAILED';
    if (!accounts) {
      if (code === 'BUSY') dailyRequests.refund(client);
      return;
    }
    // Videos only count with a summary. Closing the browser halfway still
    // counts, or it would be a way around the limit.
    if (code === 'CANCELLED') return;
    if (!user) {
      guestSummaries.refund(client);
      return;
    }
    if (!counted) return;
    await accounts.refund(user, counted).catch((refundError: unknown) => {
      console.error('A video could not be taken off the count', refundError);
    });
  }

  function aiRoute(
    path: string,
    kind: ActionKind,
    validate: (body: unknown) => ThreadRequest | string,
  ): void {
    const limit = bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (context) => context.json({ error: 'Request body is too large.' }, 413),
    });

    app.post(path, limit, async (context) => {
      const client = clientOf(context);
      const rejected = reject(context, client);
      if (rejected) return rejected;

      const body = await bodies.read(context);
      if ('problem' in body) {
        switch (body.problem) {
          case 'busy':
            return send(context, aiProblem(new AiError('BUSY', '', 10_000), kind));
          case 'too large':
            return context.json({ error: 'Request body is too large.' }, 413);
          case 'invalid':
            return context.json({ error: 'Request body must be valid JSON.' }, 400);
        }
      }

      // Set once the work has taken over, because it can outlive this function.
      let working = false;
      try {
        const request = validate(body.value);
        if (typeof request === 'string') return context.json({ error: request }, 400);

        const plan = planReading(config, request);
        const payer = await admit(context, client, kind, request.videoId, plan);
        if ('status' in payer) return send(context, payer);

        const work = async (
          signal: AbortSignal,
          onProgress: (done: number, total: number) => void = () => {},
        ): Promise<Outcome> => {
          try {
            const sources = { ...ai, accountBudget: payer.budget, unlimited: payer.unlimited === true };
            const reading = await readThread(sources, request, plan, { signal, onProgress });
            return {
              status: 200,
              body: {
                [kind === 'summary' ? 'summary' : 'answer']: reading.text,
                commentCount: request.comments.length,
                usedComments: reading.used,
                notes: reading.notes,
                account: payer.account,
              },
            };
          } catch (error) {
            await giveBack(payer, error);
            return aiProblem(error, kind);
          } finally {
            body.release();
          }
        };

        working = true;
        return context.req.header('Accept')?.includes(PROGRESS_TYPE)
          ? streamProgress(context, work)
          : send(context, await work(context.req.raw.signal));
      } finally {
        if (!working) body.release();
      }
    });
  }

  aiRoute('/summarize', 'summary', validateSummaryRequest);
  aiRoute('/chat', 'question', validateChatRequest);

  app.notFound((context) => context.json({ error: 'Not found.' }, 404));

  setInterval(() => {
    minuteLimiter.prune();
    addressLimiter.prune();
  }, 60_000).unref();

  return app;
}
