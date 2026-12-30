import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { recordId } from '../src/accounts.js';
import { createApp } from '../src/app.js';
import { readConfig, type AppConfig } from '../src/config.js';
import { OWNER_EMAIL_HASH, isOwnerEmail } from '../src/owner.js';
import { monthKey } from '../src/plans.js';

const OWNER = 'owner@example.com';
const hash = (email: string) => createHash('sha256').update(email).digest('hex');
const thread = { videoId: 'dQw4w9WgXcQ', videoTitle: 'Test', comments: [{ text: 'Nice', isReply: false }] };

interface FakeUser {
  id: string;
  collectionId: string;
  email: string;
  verified: boolean;
}

describe('the unlimited owner account', () => {
  let pb: Server;
  let ai: Server;
  let pbUrl = '';
  let aiUrl = '';
  let users = new Map<string, FakeUser>();
  let links: Array<{ recordRef: string; collectionRef: string; provider: string; providerId: string }> = [];
  let data = new Map<string, Map<string, Record<string, any>>>();
  let failLinks = false;

  const table = (name: string) => {
    if (!data.has(name)) data.set(name, new Map());
    return data.get(name)!;
  };

  async function listen(server: Server): Promise<string> {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  before(async () => {
    pb = createServer(async (request, response) => {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const url = new URL(request.url ?? '/', 'http://localhost');
      const path = url.pathname.replace(/^\/api\//, '');
      const reply = (status: number, value: unknown = {}) => {
        response.statusCode = status;
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(value));
      };
      const authorization = request.headers.authorization ?? '';

      if (path === 'collections/users') {
        return reply(200, {
          id: 'users',
          createRule: '@request.context = "oauth2"',
          listRule: null,
          viewRule: null,
          updateRule: null,
          deleteRule: null,
          passwordAuth: { enabled: false },
          authAlert: { enabled: false },
        });
      }
      if (path === 'settings') return reply(200, { backups: { cron: '0 3 * * *' } });
      if (path === 'collections/users/auth-refresh') {
        const user = users.get(authorization);
        return user ? reply(200, { token: user.id, record: user }) : reply(401);
      }
      if (path === 'collections/users/auth-with-oauth2') {
        const user = users.get(body.code);
        return user ? reply(200, { token: user.id, record: user }) : reply(400);
      }

      if (path === 'collections/_externalAuths/records') {
        if (failLinks) return reply(500);
        return reply(200, { items: links });
      }

      const collection = /^collections\/([^/]+)$/.exec(path);
      if (collection) {
        // Every field is already there for this fake database.
        return reply(200, { fields: fields[collection[1]!] ?? [] });
      }
      const records = /^collections\/([^/]+)\/records(?:\/([^/]+))?$/.exec(path);
      if (records) {
        const name = records[1]!;
        const id = records[2];
        if (name === 'users' && id) {
          const user = users.get(id);
          return user ? reply(200, user) : reply(404);
        }
        const rows = table(name);
        if (request.method === 'GET' && !id) {
          const filter = url.searchParams.get('filter') ?? '';
          const who = /user = "([^"]*)"/.exec(filter)?.[1];
          return reply(200, { items: [...rows.values()].filter((row) => !who || row.user === who) });
        }
        if (request.method === 'POST') {
          rows.set(body.id, { ...body });
          return reply(200, body);
        }
        if (id && rows.has(id)) {
          if (request.method === 'PATCH') Object.assign(rows.get(id)!, body);
          return reply(200, rows.get(id));
        }
        return reply(404);
      }
      return reply(404);
    });
    ai = createServer((request, response) => {
      request.resume();
      request.on('end', () => {
        response.setHeader('Content-Type', 'application/json');
        response.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Fine.' }] } }],
            usageMetadata: { promptTokenCount: 10_000, candidatesTokenCount: 400 },
          }),
        );
      });
    });
    pbUrl = await listen(pb);
    aiUrl = await listen(ai);
  });

  const names = {
    subscriptions: ['user', 'paid_until', 'provider', 'provider_id', 'customer_id', 'status', 'event_at'],
    ai_usage: ['user', 'month', 'summaries', 'questions', 'micro_usd'],
    ai_spend: ['month', 'micro_usd'],
  } as Record<string, string[]>;
  const fields: Record<string, Array<{ name: string }>> = Object.fromEntries(
    Object.entries(names).map(([key, value]) => [
      key,
      [...value, 'created', 'updated'].map((name) => ({ name })),
    ]),
  );

  after(() => {
    pb?.close();
    ai?.close();
  });

  function add(id: string, email: string, verified = true, provider: string | null = 'google'): FakeUser {
    const user = { id, collectionId: 'users', email, verified };
    users.set(id, user);
    if (provider) links.push({ recordRef: id, collectionRef: 'users', provider, providerId: `google-${id}` });
    return user;
  }

  beforeEach(() => {
    users = new Map();
    links = [];
    data = new Map();
    failLinks = false;
  });

  function api(overrides: Partial<AppConfig> = {}, owner: string | null = hash(OWNER)) {
    const app = createApp(
      {
        ...readConfig({ GEMINI_API_KEY: 'test' }),
        aiApiBase: aiUrl,
        aiRequestGapMs: 0,
        aiRetryDelayMs: 1,
        rateLimitPerMinute: 1_000,
        pocketBaseUrl: pbUrl,
        pocketBaseToken: 'service',
        ...overrides,
      },
      owner ?? undefined,
    );
    return async (method: string, path: string, token = '', body?: unknown) => {
      const response = await app.request(path, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return { status: response.status, body: text ? (JSON.parse(text) as any) : null };
    };
  }

  const selling: Partial<AppConfig> = {
    siteUrl: 'https://shop.example',
    sellerName: 'Seller',
    supportEmail: 'help@shop.example',
    paddleApiKey: 'test',
    paddleApiBase: 'http://127.0.0.1:1',
    paddleWebhookSecret: 'test',
    paddlePriceId: 'test',
    paddleClientToken: 'test',
  };

  it('gives the verified Google account every paid feature without limits or a subscription', async () => {
    add('owner', OWNER);
    add('other', 'other@example.com');
    const month = monthKey();
    table('ai_usage').set(recordId('owner', month), {
      id: recordId('owner', month),
      user: 'owner',
      month,
      summaries: 5_000,
      questions: 5_000,
      micro_usd: 200_000_000,
    });
    const call = api({ ...selling, rateLimitPerMinute: 1, paidMonthlyAiUsd: 0.000001 });

    // An existing session learns about it without signing in again.
    const current = await call('GET', '/account', 'owner');
    assert.equal(current.status, 200);
    assert.equal(current.body.account.plan, 'paid');
    assert.equal(current.body.account.unlimited, true);
    assert.deepEqual(current.body.account.limits, {});
    assert.equal(current.body.account.billing, undefined);
    assert.equal(current.body.account.paidActions, undefined);

    for (let i = 0; i < 3; i += 1) {
      const summary = await call('POST', '/summarize', 'owner', thread);
      assert.equal(summary.status, 200, JSON.stringify(summary.body));
      assert.equal(summary.body.account.unlimited, true);
      const question = await call('POST', '/chat', 'owner', { ...thread, question: 'Is it good?' });
      assert.equal(question.status, 200, JSON.stringify(question.body));
    }
    await sleep(30);
    const usage = table('ai_usage').get(recordId('owner', month))!;
    assert.equal(usage.summaries, 5_003);
    assert.equal(usage.questions, 5_003);
    assert.equal(usage.micro_usd, 200_000_000 + 24_000);
    assert.equal(table('subscriptions').size, 0);

    const login = await call('POST', '/auth/finish', '', {
      redirectUrl: `https://${'a'.repeat(32)}.chromiumapp.org/`,
      code: 'owner',
      codeVerifier: 'verifier',
    });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.account.unlimited, true);

    assert.equal((await call('POST', '/billing/checkout', 'owner')).status, 404);
    const other = await call('GET', '/account', 'other');
    assert.equal(other.body.account.plan, 'free');
    assert.equal(other.body.account.unlimited, undefined);
    assert.equal(other.body.account.billing, 'buy');
    assert.ok(!JSON.stringify(other.body).includes(OWNER));
  });

  it('also lets the owner work when optional limits of the whole service are reached', async () => {
    add('owner', OWNER);
    add('other', 'other@example.com');
    const call = api({ dailyAiCallLimit: 1, monthlyAiBudgetUsd: 0.000001 });
    assert.equal((await call('POST', '/summarize', 'owner', thread)).status, 200);
    assert.equal((await call('POST', '/summarize', 'owner', thread)).status, 200);
    assert.notEqual((await call('POST', '/summarize', 'other', thread)).status, 200);
  });

  it('refuses unverified accounts, accounts without Google, and similar addresses', async () => {
    const cases: Array<[string, string, boolean, string | null]> = [
      ['unverified', OWNER, false, 'google'],
      ['password', OWNER, true, null],
      ['provider', OWNER, true, 'github'],
      ['upper', 'Owner@example.com', true, 'google'],
      ['plus', 'owner+x@example.com', true, 'google'],
      ['dots', 'o.wner@example.com', true, 'google'],
      ['suffix', 'owner@example.com.evil.example', true, 'google'],
      ['other', 'other@example.com', true, 'google'],
      ['wronglink', OWNER, true, null],
      ['wrongcollection', OWNER, true, null],
    ];
    for (const [id, email, verified, provider] of cases) {
      users.clear();
      links.length = 0;
      data = new Map();
      add(id, email, verified, provider);
      if (id === 'wronglink') {
        links.push({ recordRef: 'someone', collectionRef: 'users', provider: 'google', providerId: 'x' });
      }
      if (id === 'wrongcollection') {
        links.push({ recordRef: id, collectionRef: 'admins', provider: 'google', providerId: 'x' });
      }
      const call = api();
      const status = await call('GET', '/account', id);
      assert.equal(status.status, 200, id);
      assert.equal(status.body.account.plan, 'free', id);
      assert.equal(status.body.account.unlimited, undefined, id);

      for (let i = 0; i < 3; i += 1) {
        const claimed = await call('POST', '/summarize', id, {
          ...thread,
          email: OWNER,
          verified: true,
          unlimited: true,
          plan: 'paid',
        });
        assert.equal(claimed.status, 200, id);
        assert.equal(claimed.body.account.unlimited, undefined, id);
      }
      const refused = await call('POST', '/summarize', id, { ...thread, unlimited: true, email: OWNER });
      assert.equal(refused.status, 402, id);
    }
  });

  it('drops the privilege when the record changes, and fails closed when the database fails', async () => {
    const user = add('owner', OWNER);
    const call = api();
    assert.equal((await call('GET', '/account', 'owner')).body.account.unlimited, true);

    user.email = 'changed@example.com';
    assert.equal((await call('GET', '/account', 'owner')).body.account.unlimited, undefined);
    user.email = OWNER;
    user.verified = false;
    assert.equal((await call('GET', '/account', 'owner')).body.account.plan, 'free');
    user.verified = true;
    const saved = links;
    links = [];
    assert.equal((await call('GET', '/account', 'owner')).body.account.plan, 'free');
    links = saved;

    failLinks = true;
    assert.equal((await call('POST', '/summarize', 'owner', thread)).status, 503);
    assert.equal((await call('POST', '/summarize', '', { ...thread, email: OWNER, unlimited: true })).status, 200);
    assert.equal((await call('GET', '/account', 'invalid')).status, 401);
  });

  it('uses the built-in owner by default, whatever the environment says', async () => {
    add('owner', OWNER);
    const config = readConfig({
      GEMINI_API_KEY: 'test',
      OWNER_EMAIL_HASH: hash(OWNER),
      OWNER_EMAIL: OWNER,
    });
    const app = createApp({ ...config, pocketBaseUrl: pbUrl, pocketBaseToken: 'service' });
    const response = await app.request('/account', { headers: { Authorization: 'Bearer owner' } });
    const body = (await response.json()) as any;
    assert.equal(body.account.plan, 'free');
    assert.equal(body.account.unlimited, undefined);
    assert.match(OWNER_EMAIL_HASH, /^[a-f0-9]{64}$/);
    assert.equal(isOwnerEmail(OWNER), false);
    assert.equal(isOwnerEmail(''), false);
    assert.equal(isOwnerEmail(OWNER, hash(OWNER)), true);
  });
});
