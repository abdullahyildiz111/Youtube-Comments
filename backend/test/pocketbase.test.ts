// Runs against a real PocketBase. Point POCKETBASE_BIN at the program:
//   POCKETBASE_BIN=/path/to/pocketbase npm test
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { serve, type ServerType } from '@hono/node-server';
import { Accounts, type AccountStatus } from '../src/accounts.js';
import { PocketBase } from '../src/pocketbase.js';
import { createApp } from '../src/app.js';
import { readConfig, type AppConfig } from '../src/config.js';

const BIN = process.env.POCKETBASE_BIN;
const REDIRECT = `https://${'a'.repeat(32)}.chromiumapp.org/`;
const thread = { videoId: 'dQw4w9WgXcQ', videoTitle: 'Test', comments: [{ text: 'Nice', isReply: false }] };

interface Reply {
  status: number;
  body: {
    error?: string;
    code?: string;
    token: string;
    account: AccountStatus;
    url: string;
    state: string;
    codeVerifier: string;
    items: unknown[];
  };
}

async function send(method: string, url: string, body?: unknown, authorization = ''): Promise<Reply> {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
}

async function listen(server: Server | ServerType): Promise<string> {
  if (!server.listening) await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('accounts on PocketBase', { skip: BIN ? false : 'POCKETBASE_BIN is not set' }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'pocketbase-test-'));
  const servers: Array<Server | ServerType> = [];
  let pocketBase: ChildProcess;
  let pocketBaseUrl = '';
  let serviceToken = '';
  let geminiUrl = '';
  let geminiFails = false;
  let paddleUrl = '';
  let paddleFails = false;
  const paddleCalls: Array<{ path: string; body: any }> = [];

  async function startApi(overrides: Partial<AppConfig> = {}, ownerEmailHash?: string): Promise<string> {
    const app = createApp({
      ...readConfig({ GEMINI_API_KEY: 'test' }),
      aiApiBase: geminiUrl,
      aiRequestGapMs: 0,
      rateLimitPerMinute: 1_000,
      pocketBaseUrl,
      pocketBaseToken: serviceToken,
      ...overrides,
    }, ownerEmailHash);
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
    servers.push(server);
    return listen(server);
  }

  /** The code is the name of the Google account that signs in. */
  async function signIn(api: string, name: string): Promise<Reply> {
    const start = await send('POST', `${api}/auth/start`, { redirectUrl: REDIRECT });
    return send('POST', `${api}/auth/finish`, {
      redirectUrl: REDIRECT,
      code: name,
      codeVerifier: start.body.codeVerifier,
    });
  }

  const summarize = (api: string, token: string) =>
    send('POST', `${api}/summarize`, thread, `Bearer ${token}`);
  const ask = (api: string, token: string) =>
    send('POST', `${api}/chat`, { ...thread, question: 'Is it good?' }, `Bearer ${token}`);
  const account = async (api: string, token: string) =>
    (await send('GET', `${api}/account`, undefined, `Bearer ${token}`)).body.account;

  const itemsOf = async (collection: string, filter = '') =>
    (
      await send(
        'GET',
        `${pocketBaseUrl}/api/collections/${collection}/records${filter && `?filter=(${filter})`}`,
        undefined,
        serviceToken,
      )
    ).body.items as Array<Record<string, any>>;

  /** Signs in someone new, with the paid plan. */
  async function signInPaid(api: string, name: string): Promise<{ token: string; userId: string }> {
    const { token } = (await signIn(api, name)).body;
    const userId: string = (await itemsOf('users', `email='${name}@example.com'`))[0]!.id;
    const plan = { user: userId, paid_until: new Date(Date.now() + 3_600_000).toISOString() };
    const records = `${pocketBaseUrl}/api/collections/subscriptions/records`;
    assert.equal((await send('POST', records, plan, serviceToken)).status, 200);
    return { token, userId };
  }

  before(async () => {
    const google = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      response.setHeader('Content-Type', 'application/json');
      if (request.url === '/token') {
        const code = new URLSearchParams(body).get('code');
        if (code === 'wrong') response.statusCode = 400;
        response.end(JSON.stringify({ access_token: code, token_type: 'Bearer', expires_in: 3600 }));
        return;
      }
      const name = request.headers.authorization?.replace('Bearer ', '');
      response.end(
        JSON.stringify({ sub: `id-${name}`, name, email: `${name}@example.com`, email_verified: true }),
      );
    }).listen(0, '127.0.0.1');
    const gemini = createServer((request, response) => {
      request.resume();
      if (geminiFails) {
        response.statusCode = 500;
        response.end('{}');
        return;
      }
      response.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Fine.' }] } }],
          usageMetadata: { promptTokenCount: 10_000, candidatesTokenCount: 400 },
        }),
      );
    }).listen(0, '127.0.0.1');
    const paddle = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      const path = `${request.method} ${request.url}`;
      paddleCalls.push({ path, body: body ? JSON.parse(body) : null });
      if (paddleFails) response.statusCode = 500;
      response.end(
        JSON.stringify({
          data: {
            status: 'active',
            checkout: { url: 'https://shop.example/checkout?_ptxn=txn_1' },
            urls: { general: { overview: 'https://portal.example/' } },
          },
        }),
      );
    }).listen(0, '127.0.0.1');
    servers.push(google, gemini, paddle);
    paddleUrl = await listen(paddle);
    const googleUrl = await listen(google);
    geminiUrl = await listen(gemini);

    const probe = createServer().listen(0, '127.0.0.1');
    pocketBaseUrl = await listen(probe);
    probe.close();
    await once(probe, 'close');

    const password = randomBytes(12).toString('hex');
    const files = ['--dir', join(directory, 'pb_data'), '--migrationsDir', join(directory, 'pb_migrations')];
    execFileSync(BIN!, ['superuser', 'upsert', 'admin@example.com', password, ...files]);
    pocketBase = spawn(BIN!, ['serve', '--http', new URL(pocketBaseUrl).host, ...files], { stdio: 'ignore' });
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (await fetch(`${pocketBaseUrl}/api/health`).then((reply) => reply.ok, () => false)) break;
      await sleep(100);
    }
    const admin = await send(
      'POST',
      `${pocketBaseUrl}/api/collections/_superusers/auth-with-password`,
      { identity: 'admin@example.com', password },
    );
    serviceToken = admin.body.token;

    const google_ = await send(
      'PATCH',
      `${pocketBaseUrl}/api/collections/users`,
      {
        oauth2: {
          enabled: true,
          providers: [
            {
              name: 'google',
              clientId: 'test-client',
              clientSecret: 'test-secret',
              authURL: `${googleUrl}/auth`,
              tokenURL: `${googleUrl}/token`,
              userInfoURL: `${googleUrl}/userinfo`,
            },
          ],
        },
      },
      serviceToken,
    );
    assert.equal(google_.status, 200);
  });

  after(async () => {
    for (const server of servers) server.close();
    if (pocketBase.exitCode === null) {
      pocketBase.kill();
      await once(pocketBase, 'exit');
    }
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('closes the open defaults, so people cannot sign up or edit records around the API', async () => {
    const users = `${pocketBaseUrl}/api/collections/users/records`;
    const newUser = { email: 'x@example.com', password: 'long-enough-1', passwordConfirm: 'long-enough-1' };
    assert.equal((await send('POST', users, newUser)).status, 200, 'open before the API starts');

    const api = await startApi();
    const { body } = await signIn(api, 'locked');
    const own = body.token;
    assert.equal(
      (await send('POST', `${pocketBaseUrl}/api/collections/users/auth-with-password`, {
        identity: 'x@example.com',
        password: 'long-enough-1',
      })).status,
      403,
    );

    await summarize(api, own);
    for (const collection of ['users', 'subscriptions', 'ai_usage', 'ai_spend']) {
      const records = `${pocketBaseUrl}/api/collections/${collection}/records`;
      assert.equal((await send('GET', records, undefined, own)).status, 403, `list ${collection}`);
      const { items } = (await send('GET', records, undefined, serviceToken)).body;
      // Complete records, so only the rules can be what stops them.
      const extra = collection === 'users' ? { ...newUser, email: 'y@example.com' } : { user: 'any', month: 'any' };
      for (const token of ['', own]) {
        const { status } = await send('POST', records, extra, token);
        assert.ok(status === 400 || status === 403, `create ${collection}: ${status}`);
      }
      const now = (await send('GET', records, undefined, serviceToken)).body.items;
      assert.equal(now.length, items.length, `${collection} is unchanged`);
      for (const item of items as Array<{ id: string }>) {
        assert.equal((await send('PATCH', `${records}/${item.id}`, {}, own)).status, 403);
        assert.equal((await send('DELETE', `${records}/${item.id}`, undefined, own)).status, 403);
      }
    }
  });

  it('signs in with Google, and recognises the same person again', async () => {
    const api = await startApi();
    const start = await send('POST', `${api}/auth/start`, { redirectUrl: REDIRECT });
    const url = new URL(start.body.url);
    assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
    assert.equal(url.searchParams.get('client_id'), 'test-client');
    assert.equal(url.searchParams.get('state'), start.body.state);

    const first = await signIn(api, 'ada');
    assert.equal(first.status, 200);
    assert.equal(first.body.account.email, 'ada@example.com');
    assert.equal(first.body.account.plan, 'free');
    await summarize(api, first.body.token);
    const again = await signIn(api, 'ada');
    assert.equal(again.body.account.used.summaries, 1);

    assert.equal((await signIn(api, 'wrong')).status, 401);
    const elsewhere = { redirectUrl: 'https://example.com/' };
    assert.equal((await send('POST', `${api}/auth/start`, elsewhere)).status, 400);
  });

  it('refuses AI requests with a sign-in that is not valid, and questions without one', async () => {
    const api = await startApi();
    for (const reply of [
      await summarize(api, 'nonsense'),
      await summarize(api, serviceToken),
      await ask(api, ''),
    ]) {
      assert.equal(reply.status, 401);
      assert.equal(reply.body.code, 'SIGN_IN');
    }
  });

  it('gives an address a few summaries without a sign-in, and an account its own on top', async () => {
    const api = await startApi({ guestSummariesPerAddress: 2 });
    geminiFails = true;
    assert.equal((await summarize(api, '')).status, 502, 'a failed one does not count');
    geminiFails = false;
    const together = await Promise.all(Array.from({ length: 5 }, () => summarize(api, '')));
    assert.deepEqual(together.map(({ status }) => status).sort(), [200, 200, 401, 401, 401]);
    assert.equal(together.find(({ status }) => status === 401)!.body.code, 'SIGN_IN');
    assert.equal(together.find(({ status }) => status === 200)!.body.account, undefined);

    const { token } = (await signIn(api, 'hedy')).body;
    assert.equal((await summarize(api, token)).body.account.used.summaries, 1);
  });

  it('keeps half of the AI for people with an account', async () => {
    const calls = await startApi({ dailyAiCallLimit: 2 });
    assert.equal((await summarize(calls, '')).status, 200);
    assert.equal((await summarize(calls, '')).status, 401);
    const { token } = (await signIn(calls, 'alan')).body;
    assert.equal((await summarize(calls, token)).status, 200);

    await sleep(200);
    const spent = (
      (await send('GET', `${pocketBaseUrl}/api/collections/ai_spend/records`, undefined, serviceToken)).body
        .items as Array<{ micro_usd: number }>
    )[0]!.micro_usd;
    // Just over half of this budget is gone.
    const money = await startApi({ monthlyAiBudgetUsd: (spent * 1.9) / 1_000_000 });
    assert.equal((await summarize(money, '')).body.code, 'SIGN_IN');
  });

  it('lets visitors in when the whole service has no limits', async () => {
    const { dailyAiCallLimit, monthlyAiBudgetUsd } = readConfig({});
    assert.deepEqual([dailyAiCallLimit, monthlyAiBudgetUsd], [Infinity, Infinity]);
    const api = await startApi({ dailyAiCallLimit, monthlyAiBudgetUsd, guestSummariesPerAddress: 3 });
    const statuses = [];
    for (let index = 0; index < 4; index += 1) statuses.push((await summarize(api, '')).status);
    assert.deepEqual(statuses, [200, 200, 200, 401], 'only the limit per address is left');
  });

  it('holds the free limits, also when requests arrive together or the API restarts', async () => {
    const api = await startApi();
    const { token } = (await signIn(api, 'grace')).body;
    const together = await Promise.all(Array.from({ length: 8 }, () => summarize(api, token)));
    assert.equal(together.filter((reply) => reply.status === 200).length, 3);
    const refused = together.find((reply) => reply.status !== 200)!;
    assert.equal(refused.status, 402);
    assert.equal(refused.body.code, 'PLAN_LIMIT');
    assert.equal(refused.body.error, 'You have used all your free summaries for this month.');

    const restarted = await startApi();
    assert.equal((await summarize(restarted, token)).status, 402);
    for (let asked = 1; asked <= 5; asked += 1) {
      const reply = await ask(restarted, token);
      assert.equal(reply.status, 200);
      assert.equal(reply.body.account.used.questions, asked);
    }
    assert.equal((await ask(restarted, token)).status, 402);
  });

  it('gives an action back when the AI fails', async () => {
    const api = await startApi();
    const { token } = (await signIn(api, 'linus')).body;
    geminiFails = true;
    assert.equal((await summarize(api, token)).status, 502);
    geminiFails = false;
    assert.equal((await account(api, token)).used.summaries, 0);
  });

  it('gives 5000 actions while a subscription runs, and the free plan after it', async () => {
    const api = await startApi();
    const { token } = (await signIn(api, 'margaret')).body;
    for (let used = 0; used < 3; used += 1) await summarize(api, token);
    assert.equal((await summarize(api, token)).status, 402);

    const records = `${pocketBaseUrl}/api/collections/subscriptions/records`;
    const [user] = (
      await send('GET', `${pocketBaseUrl}/api/collections/users/records?filter=(email='margaret@example.com')`, undefined, serviceToken)
    ).body.items as Array<{ id: string }>;
    const created = await send(
      'POST',
      records,
      { user: user!.id, paid_until: new Date(Date.now() + 60_000).toISOString() },
      serviceToken,
    );
    assert.equal(created.status, 200);
    const paid = await summarize(api, token);
    assert.equal(paid.status, 200);
    assert.equal(paid.body.account.plan, 'paid');
    assert.deepEqual(paid.body.account.limits, { total: 5_000 });

    // The last of them, and then no more.
    const usage = `${pocketBaseUrl}/api/collections/ai_usage/records`;
    const [counts] = (await send('GET', `${usage}?filter=(user='${user!.id}')`, undefined, serviceToken)).body
      .items as Array<{ id: string }>;
    await send('PATCH', `${usage}/${counts!.id}`, { summaries: 4_000, questions: 999 }, serviceToken);
    assert.equal((await ask(api, token)).status, 200);
    const refused = await summarize(api, token);
    assert.equal(refused.status, 402);
    assert.equal(refused.body.code, 'PLAN_LIMIT');
    assert.equal(refused.body.error, 'You have used all your AI actions for this month.');

    const { id } = created.body as unknown as { id: string };
    await send('PATCH', `${records}/${id}`, { paid_until: new Date(Date.now() - 1_000).toISOString() }, serviceToken);
    assert.equal((await account(api, token)).plan, 'free');
  });

  it('sells a plan, follows what Paddle reports, and cancels it with the account', async () => {
    const secret = 'webhook-secret';
    const api = await startApi({
      siteUrl: 'https://shop.example',
      sellerName: 'Seller',
      supportEmail: 'help@shop.example',
      paddleApiKey: 'pdl_sdbx_apikey_test',
      paddleApiBase: paddleUrl,
      paddleWebhookSecret: secret,
      paddlePriceId: 'pri_plan',
      paddleClientToken: 'test_token',
    });
    const { token, account: fresh } = (await signIn(api, 'radia')).body;
    assert.equal(fresh.billing, 'buy');
    assert.equal(fresh.paidActions, 5_000);
    const press = (path: string) => send('POST', `${api}${path}`, undefined, `Bearer ${token}`);
    assert.equal((await send('POST', `${api}/billing/checkout`)).status, 401);
    assert.equal((await press('/billing/portal')).status, 404);

    assert.equal((await press('/billing/checkout')).body.url, 'https://shop.example/checkout?_ptxn=txn_1');
    const { path, body } = paddleCalls.at(-1)!;
    assert.equal(path, 'POST /transactions');
    assert.deepEqual(body.items, [{ price_id: 'pri_plan', quantity: 1 }]);
    assert.deepEqual(body.checkout, { url: 'https://shop.example/checkout' });
    const userId: string = body.custom_data.user_id;

    const day = 86_400_000;
    const report = async (status: string, minute: number, extra: object = {}, id = 'sub_1', key = secret) => {
      const raw = JSON.stringify({
        event_type: 'subscription.updated',
        occurred_at: new Date(Date.now() + minute * 60_000).toISOString(),
        data: {
          id,
          status,
          customer_id: 'ctm_1',
          custom_data: { user_id: userId },
          items: [{ price: { id: 'pri_plan' } }],
          current_billing_period: {
            starts_at: new Date().toISOString(),
            ends_at: new Date(Date.now() + 30 * day).toISOString(),
          },
          ...extra,
        },
      });
      const ts = Math.floor(Date.now() / 1_000);
      const h1 = createHmac('sha256', key).update(`${ts}:${raw}`).digest('hex');
      const reply = await fetch(`${api}/billing/webhook`, {
        method: 'POST',
        headers: { 'Paddle-Signature': `ts=${ts};h1=${h1}` },
        body: raw,
      });
      return reply.status;
    };
    const plan = async () => {
      const { plan, billing } = await account(api, token);
      return `${plan} ${billing}`;
    };

    assert.equal(await report('active', 0, {}, 'sub_1', 'wrong-secret'), 401);
    assert.equal(await report('active', 0, { items: [{ price: { id: 'pri_other' } }] }), 200);
    assert.equal(await plan(), 'free buy');

    assert.equal(await report('active', 1), 200);
    assert.equal(await plan(), 'paid manage');
    await press('/billing/checkout');
    assert.equal(paddleCalls.at(-1)!.path, 'POST /customers/ctm_1/portal-sessions', 'nobody pays twice');

    // Older news, and news about an earlier subscription, change nothing.
    assert.equal(await report('canceled', 0), 200);
    assert.equal(await report('canceled', 2, {}, 'sub_0'), 200);
    assert.equal(await plan(), 'paid manage');

    // Cancelled for the end of the month: still paid, until then.
    await report('active', 3, { scheduled_change: { action: 'cancel', effective_at: new Date(Date.now() + day).toISOString() } });
    assert.equal(await plan(), 'paid manage');
    await report('active', 4, { scheduled_change: { action: 'cancel', effective_at: new Date(Date.now() - 1_000).toISOString() } });
    assert.equal(await plan(), 'free manage');
    await report('canceled', -1, { current_billing_period: null });
    await report('canceled', 5, { current_billing_period: null });
    // A moment later than the clock here, because the message is dated ahead.
    const [stored] = (
      await send('GET', `${pocketBaseUrl}/api/collections/subscriptions/records?filter=(user='${userId}')`, undefined, serviceToken)
    ).body.items as Array<{ status: string }>;
    assert.equal(stored!.status, 'canceled');

    assert.equal(await report('active', 6, {}, 'sub_2'), 200);
    assert.equal(await plan(), 'paid manage');
    paddleFails = true;
    assert.equal((await press('/account/delete')).status, 502);
    paddleFails = false;
    assert.equal(await plan(), 'paid manage', 'nothing was deleted');
    assert.equal((await press('/account/delete')).status, 200);
    assert.ok(paddleCalls.some((call) => call.path === 'POST /subscriptions/sub_2/cancel' && call.body.effective_from === 'immediately'));
    assert.equal((await press('/account/delete')).status, 401);
    for (const collection of ['subscriptions', 'ai_usage']) {
      const left = await send('GET', `${pocketBaseUrl}/api/collections/${collection}/records?filter=(user='${userId}')`, undefined, serviceToken);
      assert.deepEqual(left.body.items, [], collection);
    }
    assert.equal(await report('canceled', 7, {}, 'sub_2'), 200, 'the last message finds no account');
  });

  it('adds new fields to collections that already exist', async () => {
    const path = `${pocketBaseUrl}/api/collections/subscriptions`;
    type Fields = Array<{ name: string }>;
    const fields = async () => ((await send('GET', path, undefined, serviceToken)).body as unknown as { fields: Fields }).fields;
    const before = await fields();
    const old = before.filter(({ name }) => !['customer_id', 'status', 'event_at'].includes(name));
    assert.equal((await send('PATCH', path, { fields: old }, serviceToken)).status, 200);
    const api = await startApi();
    await signIn(api, 'frances');
    assert.deepEqual((await fields()).map(({ name }) => name).sort(), before.map(({ name }) => name).sort());
  });

  it('stops at the monthly budget, remembers it after a restart, and charges nobody for it', async () => {
    const spend = async () =>
      (
        (await send('GET', `${pocketBaseUrl}/api/collections/ai_spend/records`, undefined, serviceToken)).body
          .items as Array<{ micro_usd: number }>
      )[0]!.micro_usd;
    const before = await spend();
    const api = await startApi();
    const { token } = (await signIn(api, 'edsger')).body;
    assert.equal((await summarize(api, token)).status, 200);
    await sleep(200);
    // 10,000 tokens in at $0.30 and 400 out at $2.50 per million.
    assert.equal((await spend()) - before, 4_000);

    const nearlySpent = await startApi({ monthlyAiBudgetUsd: (before + 4_000 + 3_000) / 1_000_000 });
    const reply = await summarize(nearlySpent, token);
    assert.equal(reply.status, 503);
    assert.match(reply.body.error!, /limit for this month/);
    assert.equal((await account(nearlySpent, token)).used.summaries, 1);
  });

  it('stops a paid account at its own cost limit, remembers it, and leaves everyone else alone', async () => {
    const api = await startApi();
    const { token, userId } = await signInPaid(api, 'barbara-l');
    const usage = async () => (await itemsOf('ai_usage', `user='${userId}'`))[0]!;
    assert.equal((await summarize(api, token)).status, 200);
    assert.equal((await ask(api, token)).status, 200);
    await sleep(200);
    // Twice 10,000 tokens in at $0.30 and 400 out at $2.50 per million.
    const { micro_usd, summaries, questions } = await usage();
    assert.deepEqual({ micro_usd, summaries, questions }, { micro_usd: 8_000, summaries: 1, questions: 1 });

    // Room for what was spent, but not for the most another call may cost.
    const restarted = await startApi({ paidMonthlyAiUsd: 0.011 });
    for (const refused of [await summarize(restarted, token), await ask(restarted, token)]) {
      assert.equal(refused.status, 402);
      assert.equal(refused.body.code, 'COST_LIMIT');
      assert.equal(
        refused.body.error,
        'You have reached the AI cost limit of your plan for this month. It resets next month.',
      );
    }
    const now = await usage();
    assert.deepEqual([now.micro_usd, now.summaries, now.questions], [8_000, 1, 1], 'nothing was counted');

    // Another paid account, a free one and a visitor.
    const other = await signInPaid(restarted, 'karen');
    assert.equal((await summarize(restarted, other.token)).status, 200);
    const free = (await signIn(restarted, 'annie')).body.token;
    assert.equal((await summarize(restarted, free)).status, 200);
    assert.equal((await summarize(restarted, '')).status, 200);
  });

  it('adds the cost to counts from before, and keeps them', async () => {
    const api = await startApi();
    const { token, userId } = await signInPaid(api, 'joan');
    await summarize(api, token);
    await sleep(200);
    const path = `${pocketBaseUrl}/api/collections/ai_usage`;
    const { fields } = (await send('GET', path, undefined, serviceToken)).body as unknown as {
      fields: Array<{ name: string }>;
    };
    const old = fields.filter(({ name }) => name !== 'micro_usd');
    assert.equal(old.length, fields.length - 1);
    assert.equal((await send('PATCH', path, { fields: old }, serviceToken)).status, 200);
    const before = await itemsOf('ai_usage');
    assert.ok(before.length > 1 && before.every((record) => !('micro_usd' in record)));

    const updated = await startApi();
    assert.equal((await account(updated, token)).used.summaries, 1);
    const after = await itemsOf('ai_usage');
    assert.deepEqual(after, before.map((record) => ({ ...record, micro_usd: 0 })));
    assert.equal((await summarize(updated, token)).status, 200);
    await sleep(200);
    const [counts] = await itemsOf('ai_usage', `user='${userId}'`);
    assert.deepEqual([counts!.micro_usd, counts!.summaries], [4_000, 2]);
  });

  it('switches on nightly backups, and leaves a schedule someone chose alone', async () => {
    const settings = `${pocketBaseUrl}/api/settings`;
    const backups = async () =>
      ((await send('GET', settings, undefined, serviceToken)).body as unknown as { backups: { cron: string; cronMaxKeep: number } }).backups;
    await signIn(await startApi(), 'katherine');
    assert.equal((await backups()).cron, '0 3 * * *');
    assert.equal((await backups()).cronMaxKeep, 7);
    await send('PATCH', settings, { backups: { cron: '0 5 * * *' } }, serviceToken);
    await signIn(await startApi(), 'katherine');
    assert.equal((await backups()).cron, '0 5 * * *');
  });

  it('keeps the Google settings when it starts again', async () => {
    const api = await startApi();
    assert.equal((await signIn(api, 'barbara')).status, 200);
  });

  it('recognises only the owner as unlimited, from a real Google link', async () => {
    const before = await startApi();
    const existing = (await signIn(before, 'unlimited-owner')).body.token;
    const other = (await signIn(before, 'unlimited-other')).body.token;
    assert.equal((await account(before, existing)).plan, 'free');

    const ownerEmail = 'unlimited-owner@example.com';
    const api = await startApi(
      { paidMonthlyActions: 1, paidMonthlyAiUsd: 0.000001 },
      createHash('sha256').update(ownerEmail).digest('hex'),
    );
    const current = await account(api, existing);
    assert.equal(current.plan, 'paid');
    assert.equal(current.unlimited, true);
    assert.equal((await signIn(api, 'unlimited-owner')).body.account.unlimited, true);
    for (let i = 0; i < 2; i += 1) {
      assert.equal((await summarize(api, existing)).status, 200);
      assert.equal((await ask(api, existing)).status, 200);
    }
    assert.equal((await account(api, other)).unlimited, undefined);

    const [owner] = await itemsOf('users', `email='${ownerEmail}'`);
    const userUrl = `${pocketBaseUrl}/api/collections/users/records/${owner!.id}`;
    assert.equal((await send('PATCH', userUrl, { verified: false }, serviceToken)).status, 200);
    const unverified = await send('GET', `${api}/account`, undefined, `Bearer ${existing}`);
    if (unverified.status === 200) assert.equal(unverified.body.account.unlimited, undefined);

    await send('PATCH', userUrl, { verified: true }, serviceToken);
    // Removing verification also removes the Google link; signing in links it again.
    assert.equal((await signIn(api, 'unlimited-owner')).body.account.unlimited, true);
    const pb = new PocketBase(pocketBaseUrl, serviceToken);
    const accounts = new Accounts(pb, 5_000, false, createHash('sha256').update(ownerEmail).digest('hex'));
    assert.equal(await accounts.isUnlimited({ id: owner!.id, email: ownerEmail }), true);
    const links = await itemsOf('_externalAuths', `recordRef='${owner!.id}'`);
    assert.equal(links.length, 1);
    for (const link of links) {
      const linkUrl = `${pocketBaseUrl}/api/collections/_externalAuths/records/${link.id}`;
      assert.equal((await send('PATCH', linkUrl, { provider: 'github' }, serviceToken)).status, 200);
    }
    assert.equal(await accounts.isUnlimited({ id: owner!.id, email: ownerEmail }), false);

    await send('PATCH', userUrl, { email: 'unlimited-changed@example.com' }, serviceToken);
    assert.equal(await accounts.isUnlimited({ id: owner!.id, email: ownerEmail }), false);
  });

  it('answers 503, not a free pass, when PocketBase is down', async () => {
    const api = await startApi({ pocketBaseUrl: 'http://127.0.0.1:9' });
    assert.equal((await summarize(api, 'anything')).status, 503);
    assert.equal((await summarize(api, '')).status, 503);
    assert.equal((await send('GET', `${api}/account`)).status, 503);
  });
});
