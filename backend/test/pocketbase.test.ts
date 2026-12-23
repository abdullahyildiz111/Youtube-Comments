// Runs against a real PocketBase. Point POCKETBASE_BIN at the program:
//   POCKETBASE_BIN=/path/to/pocketbase npm test
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { serve, type ServerType } from '@hono/node-server';
import type { AccountStatus } from '../src/accounts.js';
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

  async function startApi(overrides: Partial<AppConfig> = {}): Promise<string> {
    const app = createApp({
      ...readConfig({ GEMINI_API_KEY: 'test' }),
      geminiApiBase: geminiUrl,
      aiRequestGapMs: 0,
      rateLimitPerMinute: 1_000,
      pocketBaseUrl,
      pocketBaseToken: serviceToken,
      ...overrides,
    });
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
    servers.push(google, gemini);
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

  it('refuses AI requests without a valid sign-in', async () => {
    const api = await startApi();
    for (const token of ['', 'nonsense', serviceToken]) {
      const reply = await summarize(api, token);
      assert.equal(reply.status, 401);
      assert.equal(reply.body.code, 'SIGN_IN');
    }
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

  it('gives 200 actions while a subscription runs, and the free plan after it', async () => {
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
    assert.deepEqual(paid.body.account.limits, { total: 200 });

    const { id } = created.body as unknown as { id: string };
    await send('PATCH', `${records}/${id}`, { paid_until: new Date(Date.now() - 1_000).toISOString() }, serviceToken);
    assert.equal((await account(api, token)).plan, 'free');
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

    const nearlySpent = await startApi({ monthlyAiBudgetUsd: (before + 4_000 + 10_000) / 1_000_000 });
    const reply = await summarize(nearlySpent, token);
    assert.equal(reply.status, 503);
    assert.match(reply.body.error!, /limit for this month/);
    assert.equal((await account(nearlySpent, token)).used.summaries, 1);
  });

  it('keeps the Google settings when it starts again', async () => {
    const api = await startApi();
    assert.equal((await signIn(api, 'barbara')).status, 200);
  });

  it('answers 503, not a free pass, when PocketBase is down', async () => {
    const api = await startApi({ pocketBaseUrl: 'http://127.0.0.1:9' });
    assert.equal((await summarize(api, 'anything')).status, 503);
    assert.equal((await send('GET', `${api}/account`)).status, 503);
  });
});
