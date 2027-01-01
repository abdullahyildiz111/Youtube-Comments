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
import { monthKey, videoCode } from '../src/plans.js';
import { FakePocketBase, FakePolar, sign, subscriptionEvent, type News } from './fakes.js';

const OWNER = 'owner@example.com';
const hash = (email: string) => createHash('sha256').update(email).digest('hex');
const thread = { videoId: 'dQw4w9WgXcQ', videoTitle: 'Test', comments: [{ text: 'Nice', isReply: false }] };

describe('the unlimited owner account', () => {
  let ai: Server;
  let aiUrl = '';
  const pb = new FakePocketBase();
  const polar = new FakePolar();

  async function listen(server: Server): Promise<string> {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  before(async () => {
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
    await Promise.all([pb.listen(), polar.listen()]);
    aiUrl = await listen(ai);
  });

  after(() => {
    pb.close();
    polar.close();
    ai?.close();
  });

  beforeEach(() => {
    pb.reset();
    polar.reset();
  });

  function api(overrides: Partial<AppConfig> = {}, owner: string | null = hash(OWNER)) {
    const app = createApp(
      {
        ...readConfig({ GEMINI_API_KEY: 'test' }),
        aiApiBase: aiUrl,
        aiRequestGapMs: 0,
        aiRetryDelayMs: 1,
        rateLimitPerMinute: 1_000,
        pocketBaseUrl: pb.url,
        pocketBaseToken: 'service',
        ...overrides,
      },
      owner ?? undefined,
    );
    return async (
      method: string,
      path: string,
      token = '',
      body?: unknown,
      extra: Record<string, string> = {},
    ) => {
      const response = await app.request(path, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...extra,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return { status: response.status, body: text ? (JSON.parse(text) as any) : null };
    };
  }

  it('gives the verified Google account every paid feature without limits or a subscription', async () => {
    pb.add('owner', OWNER);
    pb.add('other', 'other@example.com');
    const month = monthKey();
    pb.table('ai_usage').set(recordId('owner', month), {
      id: recordId('owner', month),
      user: 'owner',
      month,
      videos: Array.from({ length: 5_000 }, (_, index) => videoCode('owner', month, `video-${index}`)),
      micro_usd: 200_000_000,
    });
    const planAiUsd = { free: 1e-6, starter: 1e-6, pro: 1e-6, unlimited: 1e-6, legacy: 1e-6 };
    const call = api({ ...polar.settings, rateLimitPerMinute: 1, planAiUsd });

    // An existing session learns about it without signing in again.
    const current = await call('GET', '/account', 'owner');
    assert.equal(current.status, 200);
    assert.equal(current.body.account.plan, 'paid');
    assert.equal(current.body.account.unlimited, true);
    assert.deepEqual(current.body.account.limits, {});
    assert.equal(current.body.account.billing, undefined);
    assert.equal(current.body.account.paidActions, undefined);
    assert.deepEqual(
      [current.body.account.planId, current.body.account.videoLimit, current.body.account.canExport],
      ['unlimited', null, true],
    );

    for (let i = 0; i < 3; i += 1) {
      const summary = await call('POST', '/summarize', 'owner', thread);
      assert.equal(summary.status, 200, JSON.stringify(summary.body));
      assert.equal(summary.body.account.unlimited, true);
      const question = await call('POST', '/chat', 'owner', { ...thread, question: 'Is it good?' });
      assert.equal(question.status, 200, JSON.stringify(question.body));
    }
    await sleep(30);
    const usage = pb.table('ai_usage').get(recordId('owner', month))!;
    assert.equal(usage.videos.length, 5_001, 'one video, three times');
    assert.equal(usage.micro_usd, 200_000_000 + 24_000);
    assert.equal(pb.table('subscriptions').size, 0);

    const login = await call('POST', '/auth/finish', '', {
      redirectUrl: `https://${'a'.repeat(32)}.chromiumapp.org/`,
      code: 'owner',
      codeVerifier: 'verifier',
    });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.account.unlimited, true);

    for (const path of ['/billing/checkout', '/billing/portal']) {
      assert.equal((await call('POST', path, 'owner')).status, 404, path);
    }
    assert.deepEqual(polar.log, [], 'there is nothing to pay');
    const other = await call('GET', '/account', 'other');
    assert.equal(other.body.account.plan, 'free');
    assert.equal(other.body.account.unlimited, undefined);
    assert.equal(other.body.account.billing, 'buy');
    assert.ok(!JSON.stringify(other.body).includes(OWNER));
  });

  it('stays unlimited whatever Polar reports, and can still manage an own subscription', async () => {
    const id = 'owner0000000000';
    pb.add(id, OWNER);
    polar.customers.push({ id: 'customer', email: OWNER, external_id: id });
    const call = api(polar.settings);
    const report = async (news: News) => {
      const body = subscriptionEvent({ user: id, ...news });
      const headers = sign(JSON.stringify(body));
      assert.equal((await call('POST', '/billing/webhook', '', body, headers)).status, 200);
      const { plan, unlimited, limits, billing } = (await call('GET', '/account', id)).body.account;
      assert.deepEqual({ plan, unlimited, limits }, { plan: 'paid', unlimited: true, limits: {} });
      return billing;
    };

    assert.equal(await report({}), 'manage');
    assert.match((await call('POST', '/billing/portal', id)).body.url, /portal/);
    assert.match((await call('POST', '/billing/checkout', id)).body.url, /portal/);
    assert.equal(await report({ minute: 1, status: 'past_due' }), 'manage');
    assert.equal(await report({ minute: 2, status: 'canceled' }), undefined);
    assert.equal((await call('POST', '/summarize', id, thread)).status, 200);
    assert.equal((await call('POST', '/billing/checkout', id)).status, 404);
    assert.ok(!polar.log.includes('POST /v1/checkouts/'));
  });

  it('also lets the owner work when optional limits of the whole service are reached', async () => {
    pb.add('owner', OWNER);
    pb.add('other', 'other@example.com');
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
      pb.reset();
      pb.add(id, email, verified, provider);
      if (id === 'wronglink') {
        pb.links.push({ recordRef: 'someone', collectionRef: 'users', provider: 'google', providerId: 'x' });
      }
      if (id === 'wrongcollection') {
        pb.links.push({ recordRef: id, collectionRef: 'admins', provider: 'google', providerId: 'x' });
      }
      const call = api();
      const status = await call('GET', '/account', id);
      assert.equal(status.status, 200, id);
      assert.equal(status.body.account.plan, 'free', id);
      assert.equal(status.body.account.unlimited, undefined, id);

      for (let i = 0; i < 5; i += 1) {
        const claimed = await call('POST', '/summarize', id, {
          ...thread,
          videoId: `dQw4w9WgXc${i}`,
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
    const user = pb.add('owner', OWNER);
    const call = api();
    assert.equal((await call('GET', '/account', 'owner')).body.account.unlimited, true);

    user.email = 'changed@example.com';
    assert.equal((await call('GET', '/account', 'owner')).body.account.unlimited, undefined);
    user.email = OWNER;
    user.verified = false;
    assert.equal((await call('GET', '/account', 'owner')).body.account.plan, 'free');
    user.verified = true;
    const saved = pb.links;
    pb.links = [];
    assert.equal((await call('GET', '/account', 'owner')).body.account.plan, 'free');
    pb.links = saved;

    pb.failLinks = true;
    assert.equal((await call('POST', '/summarize', 'owner', thread)).status, 503);
    assert.equal((await call('POST', '/summarize', '', { ...thread, email: OWNER, unlimited: true })).status, 200);
    assert.equal((await call('GET', '/account', 'invalid')).status, 401);
  });

  it('uses the built-in owner by default, whatever the environment says', async () => {
    pb.add('owner', OWNER);
    const config = readConfig({
      GEMINI_API_KEY: 'test',
      OWNER_EMAIL_HASH: hash(OWNER),
      OWNER_EMAIL: OWNER,
    });
    const app = createApp({ ...config, pocketBaseUrl: pb.url, pocketBaseToken: 'service' });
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
