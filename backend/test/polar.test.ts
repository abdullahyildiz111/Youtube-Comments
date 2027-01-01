import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { CheckoutLinks } from '../src/checkout.js';
import { missingPolarSettings, readConfig, type AppConfig } from '../src/config.js';
import { Polar } from '../src/polar.js';
import {
  DAY,
  FakePocketBase,
  FakePolar,
  PRODUCT,
  PRODUCTS,
  fromNow,
  minute,
  sign,
  subscriptionEvent,
  type News,
} from './fakes.js';

const ADA = 'ada000000000000';
const BOB = 'bob000000000000';

describe('the signature of a message', () => {
  // From the tests of the Standard Webhooks libraries.
  const secret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
  const body = '{"test": 2432232314}';
  const now = 1_614_265_330_000;
  const headers = {
    id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
    timestamp: '1614265330',
    signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
  };
  const signedWith = (webhookSecret: string) =>
    new Polar({ accessToken: '', apiBase: '', products: PRODUCTS, webhookSecret });
  const polar = signedWith(secret);

  it('is right for the example of the standard, also next to another one', () => {
    assert.ok(polar.isSigned(body, headers, now));
    assert.ok(polar.isSigned(body, { ...headers, signature: `v1,AAAA v2,x ${headers.signature}` }, now));
    assert.ok(polar.isSigned(body, headers, now + 4 * 60_000), 'a clock that is a little off');
  });

  it('is also right in the way Polar signed before September 2026', () => {
    const signature = createHmac('sha256', secret)
      .update(`${headers.id}.${headers.timestamp}.${body}`)
      .digest('base64');
    assert.ok(polar.isSigned(body, { ...headers, signature: `v1,${signature}` }, now));
  });

  it('is wrong when anything was changed, left out, or is old', () => {
    assert.ok(!polar.isSigned(body.replace('2', '3'), headers, now), 'body');
    assert.ok(!polar.isSigned(body, { ...headers, id: 'msg_other' }, now), 'ID');
    assert.ok(!polar.isSigned(body, { ...headers, timestamp: '1614265331' }, now), 'time');
    assert.ok(!polar.isSigned(body, headers, now + 6 * 60_000), 'old');
    assert.ok(!polar.isSigned(body, headers, now - 6 * 60_000), 'from the future');
    assert.ok(!signedWith(secret.replace('M', 'N')).isSigned(body, headers, now), 'secret');
    for (const wrong of [
      { id: '' },
      { timestamp: '' },
      { timestamp: 'x' },
      { signature: '' },
      { signature: 'v1,' },
      { signature: headers.signature.replace('v1', 'v2') },
      { signature: headers.signature.slice(0, -4) },
    ]) {
      assert.ok(!polar.isSigned(body, { ...headers, ...wrong }, now), JSON.stringify(wrong));
    }
  });

  it('cannot be made without a secret, or with a broken one', () => {
    for (const broken of ['', 'whsec_', 'whsec_A']) {
      const signature = createHmac('sha256', '')
        .update(`${headers.id}.${headers.timestamp}.${body}`)
        .digest('base64');
      assert.ok(
        !signedWith(broken).isSigned(body, { ...headers, signature: `v1,${signature}` }, now),
        `"${broken}"`,
      );
    }
  });
});

describe('selling the plans with Polar', () => {
  const pb = new FakePocketBase();
  const polar = new FakePolar();
  const logError = console.error;
  let errors: string[] = [];

  before(async () => {
    await Promise.all([pb.listen(), polar.listen()]);
  });
  after(() => {
    pb.close();
    polar.close();
    console.error = logError;
  });
  beforeEach(() => {
    pb.reset();
    polar.reset();
    pb.add(ADA, 'ada@example.com');
    pb.add(BOB, 'bob@example.com');
    errors = [];
    console.error = (...parts: unknown[]) => errors.push(parts.join(' '));
  });

  function api(overrides: Partial<AppConfig> = {}) {
    const app = createApp({
      ...readConfig({ GEMINI_API_KEY: 'test' }),
      pocketBaseUrl: pb.url,
      pocketBaseToken: 'service',
      ...polar.settings,
      ...overrides,
    });
    const call = async (method: string, path: string, token = '', body?: object) => {
      const response = await app.request(path, {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: body && JSON.stringify(body),
      });
      return { status: response.status, body: (await response.json()) as any };
    };
    const receive = async (body: string, headers: Record<string, string>) =>
      (await app.request('/billing/webhook', { method: 'POST', headers, body })).status;
    /** What a page of the website answers, and where it leads. */
    const visit = async (path: string, form?: Record<string, string>, language = '') => {
      const response = await app.request(path, {
        method: form ? 'POST' : 'GET',
        headers: { 'Accept-Language': language },
        body: form && new URLSearchParams(form),
      });
      const { status, headers } = response;
      return { status, headers, text: await response.text(), to: headers.get('Location') };
    };
    return {
      call,
      receive,
      visit,
      press: (path: string, user = ADA) => call('POST', path, user),
      buy: (plan: string, user = ADA) => call('POST', '/billing/checkout', user, { plan }),
      /** The ticket the extension gets for the page where people choose. */
      ticket: async (user = ADA) => {
        const { url } = (await call('POST', '/billing/checkout', user)).body;
        return new URL(url).searchParams.get('ticket')!;
      },
      /** Sends properly signed news, about Ada unless it says otherwise. */
      report: (news: News = {}, id?: string) => {
        const body = JSON.stringify(subscriptionEvent({ user: ADA, ...news }));
        return receive(body, sign(body, { id }));
      },
      /** The plan and the button people see. */
      plan: async (user = ADA) => {
        const { account } = (await call('GET', '/account', user)).body;
        return `${account.plan} ${account.billing}`;
      },
      planId: async (user = ADA) => (await call('GET', '/account', user)).body.account.planId,
    };
  }
  const stored = (user = ADA) => [...pb.table('subscriptions').values()].filter((row) => row.user === user);

  describe('checkout', () => {
    it('opens for the person who is signed in, under their own ID and address', async () => {
      const { buy } = api();
      const { status, body } = await buy('starter');
      assert.equal(status, 200);
      assert.equal(body.url, 'https://polar.sh/checkout/polar_c_test');
      assert.deepEqual(polar.calls, [
        { call: `GET /v1/customers/external/${ADA}`, body: {} },
        { call: 'POST /v1/customers/', body: { external_id: ADA, email: 'ada@example.com' } },
        {
          call: 'POST /v1/checkouts/',
          body: {
            products: [PRODUCTS.starter],
            external_customer_id: ADA,
            metadata: { user_id: ADA },
            success_url: 'https://shop.example/thank-you',
            return_url: 'https://shop.example',
          },
        },
      ]);

      // The customer is made only once, also by an impatient person.
      await buy('pro');
      await Promise.all([buy('pro', BOB), buy('unlimited', BOB)]);
      assert.deepEqual(polar.customers.map(({ external_id }) => external_id), [ADA, BOB]);
      assert.deepEqual(
        polar.calls.flatMap(({ body }) => body.products ?? []).sort(),
        [PRODUCTS.starter, PRODUCTS.pro, PRODUCTS.pro, PRODUCTS.unlimited],
      );
    });

    it('lets people choose on the website when no plan is named', async () => {
      const { press, call } = api();
      const { url } = (await press('/billing/checkout')).body;
      assert.match(url, /^https:\/\/shop\.example\/checkout\?ticket=[\w.%-]+$/);
      for (const plan of ['free', 'legacy', 'enterprise', '', 7]) {
        assert.equal((await call('POST', '/billing/checkout', ADA, { plan })).status, 400, String(plan));
      }
      assert.deepEqual(polar.log, []);
    });

    it('needs a sign-in, and nobody can name another person', async () => {
      const { call } = api();
      assert.equal((await call('POST', '/billing/checkout')).status, 401);
      assert.equal((await call('POST', '/billing/checkout', 'nonsense')).status, 401);
      assert.deepEqual(polar.log, []);
    });

    it('takes over a customer with the same address only if it is nobody else yet', async () => {
      const { buy } = api();
      polar.customers.push({ id: 'by-hand', email: 'ada@example.com', external_id: null });
      assert.equal((await buy('pro')).status, 200);
      assert.deepEqual(polar.customers, [{ id: 'by-hand', email: 'ada@example.com', external_id: ADA }]);

      polar.customers.push({ id: 'other', email: 'bob@example.com', external_id: 'somebody-else' });
      const refused = await buy('pro', BOB);
      assert.equal(refused.status, 502);
      assert.match(refused.body.error, /Payments are unavailable/);
      assert.equal(polar.log.filter((call) => call === 'POST /v1/checkouts/').length, 1);
      assert.match(errors.join(), /Customer other has the email address of user bob0/);
    });

    it('says so when Polar has a problem', async () => {
      const { buy, plan } = api();
      polar.failing = ['POST /v1/checkouts'];
      assert.equal((await buy('pro')).status, 502);
      const unreachable = api({ polarApiBase: 'http://127.0.0.1:1' });
      assert.equal((await unreachable.buy('pro')).status, 502);
      assert.equal(await plan(), 'free buy');
    });
  });

  describe('messages', () => {
    it('are believed only with a valid signature', async () => {
      const { receive, plan } = api();
      const body = JSON.stringify(subscriptionEvent({ user: ADA }));
      const other = `whsec_${Buffer.from('another secret, just as long').toString('base64')}`;
      const forged: Array<Record<string, string>> = [
        {},
        sign(body, { secret: other }),
        sign(body, { at: Date.now() - 10 * 60_000 }),
        sign(body.replace(ADA, BOB)),
        { ...sign(body), 'webhook-id': 'another' },
      ];
      for (const headers of forged) assert.equal(await receive(body, headers), 403);
      assert.equal(stored().length, 0);
      assert.equal(await receive(body, sign(body)), 200);
      assert.equal(await plan(), 'paid manage');
    });

    it('about anything else change nothing', async () => {
      const { report, receive } = api();
      for (const news of [
        { type: 'order.paid' },
        { type: 'customer.state_changed' },
        { data: { product_id: 'another-product' } },
        { status: 'incomplete' },
        { data: { metadata: {}, customer: { external_id: null } } },
        { data: { metadata: { user_id: 'not an ID' } } },
      ]) {
        assert.equal(await report(news), 200, JSON.stringify(news));
      }
      const unknown = '{"type":"something.new"}';
      assert.equal(await receive(unknown, sign(unknown)), 200);
      assert.equal(pb.table('subscriptions').size, 0);
    });

    it('find the person by the external ID too, and by our own note once Polar forgot it', async () => {
      const { report, plan } = api();
      await report({ data: { metadata: {} } });
      assert.equal(await plan(), 'paid manage');
      // Deleting a customer in Polar removes the external ID and ends the subscription.
      await report({ minute: 1, status: 'canceled', data: { customer: { external_id: null } } });
      assert.equal(await plan(), 'free buy');
    });

    it('can arrive twice', async () => {
      const { report, plan } = api();
      for (let time = 0; time < 3; time += 1) assert.equal(await report({ minute: 1 }, 'same-id'), 200);
      assert.equal(stored().length, 1);
      const once = structuredClone(stored());

      // Several kinds of message carry the same news.
      await report({ minute: 1, type: 'subscription.active' });
      await Promise.all([report({ minute: 1 }), report({ minute: 1, type: 'subscription.created' })]);
      assert.deepEqual(stored(), once);

      await report({ minute: 2, status: 'canceled' }, 'end');
      await report({ minute: 1 }, 'same-id');
      await report({ minute: 2, status: 'canceled' }, 'end');
      assert.equal(await plan(), 'free buy');
    });

    it('are sent again when they could not be stored', async () => {
      const { report, plan } = api();
      await report({ status: 'past_due' });
      pb.failRecords = true;
      assert.equal(await report({ minute: 1 }, 'lost'), 500);
      pb.failRecords = false;
      assert.equal(stored()[0]!.status, 'past_due');
      assert.equal(await report({ minute: 1 }, 'lost'), 200);
      assert.equal(stored()[0]!.status, 'active');
      assert.equal(await plan(), 'paid manage');
    });

    it('can arrive in any order', async () => {
      const story: News[] = [
        { minute: 0, type: 'subscription.created' },
        { minute: 1, status: 'past_due', data: { past_due_at: minute(1) } },
        { minute: 2 },
        { minute: 3, data: { cancel_at_period_end: true, ends_at: fromNow(DAY) } },
        // Both at the same moment, and only one of them is the end.
        { minute: 4 },
        { minute: 4, status: 'canceled', type: 'subscription.revoked' },
      ];
      const { report } = api();
      for (let turn = 0; turn < story.length; turn += 1) {
        pb.table('subscriptions').clear();
        const order = [...story.slice(turn), ...story.slice(0, turn)];
        for (const news of turn % 2 ? order.reverse() : order) await report(news);
        const [{ status, paid_until, event_at }] = stored() as any;
        assert.deepEqual([status, paid_until, event_at], ['canceled', minute(4), minute(4)], `order ${turn}`);
      }
    });

    it('about an earlier subscription never hide a later one', async () => {
      const first = { id: 'first', created: 0 };
      const second = { id: 'second', created: 10 };
      const { report, plan } = api();

      // The end of the first one arrives last.
      await report({ ...first, minute: 0 });
      await report({ ...second, minute: 10 });
      await report({ ...first, minute: 9, status: 'canceled' });
      await report({ ...first, minute: 20, status: 'canceled' });
      await report({ ...first, minute: 1 });
      assert.equal(stored()[0]!.provider_id, 'second');
      assert.equal(await plan(), 'paid manage');

      // Something small changes in the first one before the second one is reported.
      pb.table('subscriptions').clear();
      await report({ ...first, minute: 20, status: 'canceled' });
      await report({ ...second, minute: 10 });
      assert.equal(await plan(), 'paid manage');

      // Both are over, and an old message turns up.
      await report({ ...second, minute: 30, status: 'canceled' });
      await report({ ...first, minute: 5 });
      await report({ ...second, minute: 10 });
      assert.equal(await plan(), 'free buy');

      // The second one ends before anyone heard of its start.
      pb.table('subscriptions').clear();
      await report({ ...first, minute: 0 });
      await report({ ...second, minute: 12, status: 'canceled' });
      await report({ ...second, minute: 10 });
      assert.equal(await plan(), 'free buy');
    });

    it('about two subscriptions that both run are pointed out', async () => {
      const { report } = api();
      await report({ id: 'first' });
      assert.deepEqual(errors, []);
      await report({ id: 'second', created: 10, minute: 10 });
      assert.match(errors.join(), /may pay twice: first and second/);
    });

    it('about an account that is gone are answered, and pointed out while it is still charged', async () => {
      const { report } = api();
      assert.equal(await report({ user: 'gone00000000000', status: 'canceled' }), 200);
      assert.deepEqual(errors, []);
      assert.equal(await report({ user: 'gone00000000000' }), 200);
      assert.match(errors.join(), /first belongs to a deleted account/);
      assert.equal(pb.table('subscriptions').size, 0);
    });
  });

  describe('the plan', () => {
    const paidUntil = () => Date.parse(stored()[0]!.paid_until) - Date.now();
    const near = (value: number, expected: number) =>
      assert.ok(Math.abs(value - expected) < 60_000, `${value / DAY} days, not ${expected / DAY}`);

    it('runs for the paid month, with some days for a late renewal', async () => {
      const { report, plan } = api();
      assert.equal(await plan(), 'free buy');
      await report();
      assert.equal(await plan(), 'paid manage');
      near(paidUntil(), 33 * DAY);
    });

    it('stays until the end of the month when it is cancelled, which can be undone', async () => {
      const { report, plan } = api();
      await report();
      const cancelled = { cancel_at_period_end: true, canceled_at: minute(1), ends_at: fromNow(12 * DAY) };
      await report({ minute: 1, type: 'subscription.canceled', data: cancelled });
      assert.equal(await plan(), 'paid manage');
      near(paidUntil(), 12 * DAY);
      await report({ minute: 2, type: 'subscription.uncanceled' });
      near(paidUntil(), 33 * DAY);

      // The end came, but its message did not.
      await report({ minute: 3, data: { ...cancelled, ends_at: fromNow(-1_000) } });
      assert.equal(await plan(), 'free manage');
      await report({ minute: 4, type: 'subscription.revoked', status: 'canceled' });
      assert.equal(await plan(), 'free buy');
    });

    it('stops at once when the subscription is revoked, and can be bought again', async () => {
      const { report, plan, buy } = api();
      for (const status of ['canceled', 'unpaid', 'incomplete_expired']) {
        pb.table('subscriptions').clear();
        await report();
        await report({ minute: 1, type: 'subscription.revoked', status });
        assert.equal(await plan(), 'free buy', status);
      }
      await buy('pro');
      assert.equal(polar.log.at(-1), 'POST /v1/checkouts/');
      await report({ id: 'second', created: 5, minute: 5 });
      assert.equal(await plan(), 'paid manage');
      assert.deepEqual(errors, []);
    });

    it('stays for three days when a payment fails, and comes back when it is made', async () => {
      const { report, plan } = api();
      await report();
      const failed = (days: number) => ({
        type: 'subscription.past_due',
        status: 'past_due',
        data: { past_due_at: fromNow(-days * DAY), current_period_start: fromNow(-days * DAY) },
      });
      await report({ minute: 1, ...failed(2.5) });
      assert.equal(await plan(), 'paid manage');
      await report({ minute: 2, ...failed(3.5) });
      assert.equal(await plan(), 'free manage', 'they can still change the card');
      await report({ minute: 3, type: 'subscription.active' });
      assert.equal(await plan(), 'paid manage');
      await report({ minute: 4, ...failed(3.5) });
      await report({ minute: 5, type: 'subscription.revoked', status: 'canceled' });
      assert.equal(await plan(), 'free buy');
    });

    it('waits while the subscription is paused', async () => {
      const { report, plan } = api();
      await report({ data: { pause_at_period_end: true, current_period_end: fromNow(5 * DAY) } });
      near(paidUntil(), 5 * DAY);
      await report({ minute: 1, status: 'paused' });
      assert.equal(await plan(), 'free manage');
    });
  });

  describe('which plan it is', () => {
    const product = (plan: keyof typeof PRODUCTS) => ({ product_id: PRODUCTS[plan] });

    it('follows from the product', async () => {
      const { report, call } = api();
      const expected = {
        starter: ['Starter', 300, false],
        pro: ['Pro', 3_000, true],
        unlimited: ['Unlimited', null, true],
        legacy: ['Pro', 3_000, true],
      };
      for (const [plan, [name, videoLimit, canExport]] of Object.entries(expected)) {
        pb.table('subscriptions').clear();
        await report({ data: product(plan as keyof typeof PRODUCTS) });
        assert.equal(stored()[0]!.plan, plan);
        const { account } = (await call('GET', '/account', ADA)).body;
        assert.deepEqual(
          [account.planId, account.planName, account.videoLimit, account.canExport, account.plan],
          [plan, name, videoLimit, canExport, 'paid'],
        );
      }
    });

    it('is the earlier one for a subscription from before there were several', async () => {
      const { report, planId } = api();
      await report();
      delete stored()[0]!.plan;
      assert.equal(await planId(), 'legacy');
      stored()[0]!.plan = '';
      assert.equal(await planId(), 'legacy');
    });

    it('changes with the product of the same subscription, in any order', async () => {
      const { report, planId } = api();
      await report({ data: product('starter') });
      await report({ minute: 5, data: product('pro') });
      assert.equal(await planId(), 'pro');
      await report({ minute: 3, data: product('starter') });
      assert.equal(await planId(), 'pro', 'late news');
      await report({ minute: 6, data: product('starter') });
      assert.equal(await planId(), 'starter');
      assert.equal(stored().length, 1);
      assert.deepEqual(errors, []);
    });

    it('changes at the end of the month when that was asked for', async () => {
      const { report, planId } = api();
      const waiting = (applies_at: string) => ({
        ...product('pro'),
        pending_update: { applies_at, ...product('starter') },
      });
      await report({ data: waiting(fromNow(DAY)) });
      assert.equal(await planId(), 'pro');
      // Should the news of the new month still name both.
      await report({ minute: 9, type: 'subscription.cycled', data: waiting(minute(9)) });
      assert.equal(await planId(), 'starter');
      await report({ minute: 10, data: { ...product('starter'), pending_update: null } });
      assert.equal(await planId(), 'starter');
    });
  });

  describe('the page where people choose', () => {
    const product = (plan: keyof typeof PRODUCTS) => ({ product_id: PRODUCTS[plan] });
    const changes = () => polar.calls.filter(({ call }) => call.startsWith('PATCH /v1/subscriptions/'));

    it('sends people without a subscription to Polar with the plan they chose', async () => {
      const { ticket, visit } = api();
      const mine = await ticket();
      const page = await visit(`/checkout?ticket=${mine}`);
      assert.equal(page.status, 200);
      assert.match(page.text, /For ada@example\.com/);
      for (const plan of ['starter', 'pro', 'unlimited']) {
        assert.match(page.text, new RegExp(`name="plan" value="${plan}"`), plan);
      }
      assert.equal(page.headers.get('Cache-Control'), 'no-store');
      assert.equal(page.headers.get('Referrer-Policy'), 'no-referrer');
      assert.match(page.headers.get('Content-Security-Policy')!, /form-action 'self' https:\/\/polar\.sh /);

      const chosen = await visit('/checkout', { ticket: mine, plan: 'unlimited' });
      assert.equal(chosen.status, 303);
      assert.equal(chosen.to, 'https://polar.sh/checkout/polar_c_test');
      assert.deepEqual(polar.calls.at(-1)!.body.products, [PRODUCTS.unlimited]);
      assert.equal(polar.calls.at(-1)!.body.external_customer_id, ADA);
    });

    it('explains itself to visitors without a ticket, and refuses one that is not valid', async () => {
      const { ticket, visit } = api();
      const plain = await visit('/checkout?plan=pro');
      assert.equal(plain.status, 200);
      assert.match(plain.text, /get the Pro plan[\s\S]*Sign in with Google/);

      const mine = await ticket();
      const [user, until, signature] = mine.split('.') as [string, string, string];
      const old = new CheckoutLinks('', 'polar_oat_test').make(ADA, undefined, Date.now() - 2 * 3_600_000);
      const forged = [
        `${BOB}.${until}.${signature}`,
        `${user}.${until}z.${signature}`,
        `${user}.${until}.${signature.slice(1)}`,
        `${user}.${until}`,
        'nonsense',
        new URLSearchParams(old.split('?')[1]).get('ticket')!,
      ];
      for (const wrong of forged) {
        for (const form of [undefined, { ticket: wrong, plan: 'pro', confirm: 'yes' }]) {
          const page = await visit(form ? '/checkout' : `/checkout?ticket=${wrong}`, form);
          assert.equal(page.status, 400, wrong);
          assert.doesNotMatch(page.text, /example\.com/);
        }
        assert.equal((await visit('/checkout/manage', { ticket: wrong })).status, 400);
      }
      pb.users.delete(ADA);
      assert.equal((await visit(`/checkout?ticket=${mine}`)).status, 400, 'the account is gone');
      assert.deepEqual(polar.log, []);
    });

    it('moves a subscription to a bigger plan now, after asking, and never opens a second one', async () => {
      const { ticket, visit, report, planId } = api();
      await report({ data: product('starter') });
      polar.subscriptions.set('first', 'active');
      const mine = await ticket();
      assert.match((await visit(`/checkout?ticket=${mine}`)).text, /Change to Pro[\s\S]*Change to Unlimited/);

      for (const asked of [
        await visit(`/checkout?ticket=${mine}&plan=pro`),
        await visit('/checkout', { ticket: mine, plan: 'pro' }),
      ]) {
        assert.match(asked.text, /from Starter to Pro\?[\s\S]*charged now for the difference[\s\S]*\$15 a month/);
      }
      assert.deepEqual(changes(), [], 'not before they said yes');

      const done = await visit('/checkout', { ticket: mine, plan: 'pro', confirm: 'yes' });
      assert.match(done.text, /You now have Pro/);
      assert.deepEqual(changes(), [
        {
          call: 'PATCH /v1/subscriptions/first',
          body: { product_id: PRODUCTS.pro, proration_behavior: 'invoice' },
        },
      ]);
      assert.equal(await planId(), 'starter', 'until Polar says so');
      await report({ minute: 1, data: product('pro') });
      assert.equal(await planId(), 'pro');

      // Pressed once more, when it is already there.
      await visit('/checkout', { ticket: mine, plan: 'pro', confirm: 'yes' });
      assert.equal(changes().length, 1);
      assert.ok(!polar.log.includes('POST /v1/checkouts/'));
    });

    it('moves it to a smaller plan when the paid month ends', async () => {
      const { ticket, visit, report } = api();
      await report({ data: product('unlimited') });
      polar.subscriptions.set('first', 'active');
      const mine = await ticket();
      const asked = await visit(`/checkout?ticket=${mine}&plan=starter`);
      assert.match(asked.text, /You keep Unlimited until the end[\s\S]*Nothing is charged now/);
      const done = await visit('/checkout', { ticket: mine, plan: 'starter', confirm: 'yes' });
      assert.match(done.text, /Starter starts with your next month/);
      assert.deepEqual(changes()[0]!.body, {
        product_id: PRODUCTS.starter,
        proration_behavior: 'next_period',
      });
    });

    it('lets people keep the earlier plan, or leave it', async () => {
      const { ticket, visit, report } = api();
      await report();
      polar.subscriptions.set('first', 'active');
      const mine = await ticket();
      const page = await visit(`/checkout?ticket=${mine}`);
      assert.match(page.text, /our earlier plan for &#36;7\.99 a month|our earlier plan for \$7\.99 a month/);
      assert.doesNotMatch(page.text, /Change to Pro/, 'it would only cost more');
      await visit('/checkout', { ticket: mine, plan: 'pro', confirm: 'yes' });
      assert.deepEqual(changes(), []);
      await visit('/checkout', { ticket: mine, plan: 'starter', confirm: 'yes' });
      await visit('/checkout', { ticket: mine, plan: 'unlimited', confirm: 'yes' });
      assert.deepEqual(
        changes().map(({ body }) => body.proration_behavior),
        ['next_period', 'invoice'],
      );
    });

    it('says what is wrong when Polar does not change the plan, and where to fix it', async () => {
      const { ticket, visit, report, planId } = api();
      await report({ data: product('starter') });
      polar.subscriptions.set('first', 'active');
      polar.customers.push({ id: 'ada', email: 'ada@example.com', external_id: ADA });
      const mine = await ticket();
      const change = { ticket: mine, plan: 'pro', confirm: 'yes' };
      for (const [status, answer, text] of [
        [402, 402, /payment did not go through/],
        [403, 409, /set to end/],
        [409, 409, /Another change/],
        [500, 502, /Payments are unavailable/],
      ] as const) {
        polar.refusesChange = status;
        const page = await visit('/checkout', change);
        assert.equal(page.status, answer, String(status));
        assert.match(page.text, text);
        if (status < 500) assert.match(page.text, /action="\/checkout\/manage"/);
      }
      assert.equal(await planId(), 'starter');
      const portal = await visit('/checkout/manage', { ticket: mine });
      assert.equal(portal.status, 303);
      assert.match(portal.to!, /^https:\/\/polar\.sh\/seller\/portal/);

      polar.refusesChange = 0;
      polar.calls = [];
      await report({ minute: 1, status: 'past_due', data: product('starter') });
      for (const page of [await visit(`/checkout?ticket=${mine}`), await visit('/checkout', change)]) {
        assert.match(page.text, /needs attention[\s\S]*Manage subscription/);
      }
      assert.deepEqual(changes(), []);
    });

    it('speaks the language of the visitor on every step', async () => {
      const { ticket, visit, report } = api();
      const mine = await ticket();
      const first = await visit(`/checkout?ticket=${mine}`, undefined, 'tr');
      assert.match(first.text, /<html lang="tr"[\s\S]*Hesap: ada@example\.com[\s\S]*Starter planını seç/);

      await report({ data: product('starter') });
      polar.subscriptions.set('first', 'active');
      const cards = await visit(`/checkout?ticket=${mine}&lang=de`, undefined, 'tr');
      assert.match(cards.text, /<html lang="de"[\s\S]*Zu Pro wechseln/);
      // A language that was picked stays on in the links and the forms, and the ticket in the menu.
      assert.match(cards.text, /href="\/checkout\?lang=de&#38;ticket=[^"]*plan=pro"/);
      assert.match(cards.text, /action="\/checkout\/manage\?lang=de"/);
      assert.ok(cards.text.includes(`href="?ticket=${mine}&#38;lang=ja"`));

      const change = { ticket: mine, plan: 'pro', confirm: 'yes' };
      polar.refusesChange = 402;
      assert.match((await visit('/checkout', change, 'es')).text, /No se ha cobrado nada en tu tarjeta/);
      polar.refusesChange = 0;
      const done = await visit('/checkout?lang=ar', change);
      assert.match(done.text, /<html lang="ar" dir="rtl">[\s\S]*لديك الآن Pro/);
      // This page is the answer to a form, so it has no address to open in another language.
      assert.doesNotMatch(done.text, /class="languages"/);
      assert.match((await visit('/checkout?ticket=nonsense', undefined, 'fr')).text, /Ce lien a expiré/);
    });
  });

  describe('the page for managing it', () => {
    it('opens at Polar for people who have or had a subscription', async () => {
      const { report, press, plan, buy } = api();
      await buy('pro');
      assert.equal((await press('/billing/portal')).status, 404);

      await report();
      const { status, body } = await press('/billing/portal');
      assert.equal(status, 200);
      assert.match(body.url, /^https:\/\/polar\.sh\/seller\/portal/);
      assert.deepEqual(polar.calls.at(-1), {
        call: 'POST /v1/customer-sessions/',
        body: { external_customer_id: ADA, return_url: 'https://shop.example' },
      });
      assert.equal((await press('/billing/portal', BOB)).status, 404, 'only their own');
      assert.equal((await press('/billing/portal', '')).status, 401);

      await report({ minute: 1, status: 'canceled' });
      assert.equal(await plan(), 'free buy');
      assert.equal((await press('/billing/portal')).status, 200, 'the invoices are there');
    });

    it('is offered instead of a second checkout', async () => {
      const { report, press, buy } = api();
      await buy('pro');
      for (const status of ['active', 'past_due', 'paused']) {
        pb.table('subscriptions').clear();
        await report({ status });
        for (const { body } of [await press('/billing/checkout'), await buy('unlimited')]) {
          assert.match(body.url, /^https:\/\/shop\.example\/checkout\?ticket=/, status);
        }
      }
      assert.equal(polar.log.filter((call) => call === 'POST /v1/checkouts/').length, 1);
    });

    it('says so when Polar has a problem', async () => {
      const { report, press } = api();
      await report();
      polar.failing = ['POST /v1/customer-sessions'];
      assert.equal((await press('/billing/portal')).status, 502);
    });
  });

  describe('deleting an account', () => {
    it('ends the subscription first, then forgets the customer and the account', async () => {
      const { report, press, buy } = api();
      await buy('pro');
      await report();
      polar.subscriptions.set('first', 'active');
      polar.calls = [];
      assert.equal((await press('/account/delete')).status, 200);
      assert.deepEqual(polar.log, [
        'DELETE /v1/subscriptions/first',
        `DELETE /v1/customers/external/${ADA}?anonymize=true`,
      ]);
      assert.equal(polar.subscriptions.get('first'), 'canceled');
      assert.deepEqual(polar.customers, []);
      assert.equal(pb.users.has(ADA), false);
      assert.equal(stored().length, 0);
    });

    it('deletes nothing while the subscription would go on', async () => {
      const { report, press, plan } = api();
      await report();
      polar.subscriptions.set('first', 'active');
      polar.failing = ['DELETE /v1/subscriptions'];
      const refused = await press('/account/delete');
      assert.equal(refused.status, 502);
      assert.match(refused.body.error, /nothing was deleted/);
      assert.equal(await plan(), 'paid manage');

      // It was cancelled in Polar, and the message about that is still on its way.
      polar.failing = [];
      polar.subscriptions.set('first', 'canceled');
      assert.equal((await press('/account/delete')).status, 200);
      assert.equal(pb.users.has(ADA), false);
    });

    it('works for people who never paid, also when Polar does not answer', async () => {
      const { press } = api();
      assert.equal((await press('/account/delete')).status, 200);
      assert.deepEqual(errors, []);
      polar.failing = ['DELETE /v1/customers'];
      assert.equal((await press('/account/delete', BOB)).status, 200);
      assert.match(errors.join(), /Delete the customer with the external ID bob0/);
      assert.equal(pb.users.size, 0);
    });
  });

  describe('settings', () => {
    const env = {
      GEMINI_API_KEY: 'test',
      SITE_URL: 'https://shop.example/',
      SELLER_NAME: 'Seller',
      SUPPORT_EMAIL: 'help@shop.example',
      POLAR_ENVIRONMENT: 'sandbox',
      POLAR_ACCESS_TOKEN: 'polar_oat_test',
      POLAR_WEBHOOK_SECRET: 'whsec_test',
      POLAR_PRODUCT_PRO: PRODUCTS.pro,
    };

    /** The API with exactly these settings, and accounts. */
    function started(values: Record<string, string>) {
      return api({
        ...readConfig(values),
        pocketBaseUrl: pb.url,
        pocketBaseToken: 'service',
        polarApiBase: polar.url,
      });
    }

    it('name the sandbox or production, and have no default', () => {
      assert.deepEqual(missingPolarSettings(readConfig(env)), []);
      assert.equal(readConfig(env).polarApiBase, 'https://sandbox-api.polar.sh');
      const live = readConfig({ ...env, POLAR_ENVIRONMENT: ' Production ' });
      assert.equal(live.polarApiBase, 'https://api.polar.sh');
      assert.deepEqual(missingPolarSettings(live), []);
      for (const typo of ['', 'prod', 'live']) {
        assert.deepEqual(
          missingPolarSettings(readConfig({ ...env, POLAR_ENVIRONMENT: typo })),
          ['POLAR_ENVIRONMENT'],
        );
      }
    });

    it('can all be missing: the API runs and nothing is for sale', async () => {
      const { call, press, receive, plan } = started({ GEMINI_API_KEY: 'test' });
      assert.equal((await call('GET', '/health')).status, 200);
      assert.equal((await call('GET', '/info')).body.accounts, true);
      assert.equal(await plan(), 'free undefined');
      for (const path of ['/billing/checkout', '/billing/portal']) {
        assert.equal((await press(path)).status, 404, path);
      }
      const body = JSON.stringify(subscriptionEvent({ user: ADA }));
      assert.equal(await receive(body, sign(body)), 404);
      assert.equal(await receive(body, {}), 404);
      assert.equal((await press('/account/delete')).status, 200);
      assert.deepEqual(polar.log, []);
    });

    it('sell nothing until every one of them is there', async () => {
      for (const name of Object.keys(env).filter((key) => !/GEMINI|PRODUCT/.test(key))) {
        const some = { ...env, [name]: '' };
        assert.deepEqual(missingPolarSettings(readConfig(some)), [name]);
        const { plan, press } = started(some);
        assert.equal(await plan(), 'free undefined', name);
        assert.equal((await press('/billing/checkout')).status, 404, name);
      }
      assert.equal(await started(env).plan(), 'free buy');
    });

    it('sell only the plans that have a product', async () => {
      const some = started(env);
      assert.equal((await some.buy('pro')).body.url, 'https://polar.sh/checkout/polar_c_test');
      assert.equal((await some.buy('starter')).status, 404);

      // Before the new products are set, people who have the earlier plan keep it.
      const none = started({
        ...env,
        POLAR_PRODUCT_PRO: '',
        POLAR_PRODUCT_ID: PRODUCT,
        POLAR_WEBHOOK_SECRET: polar.settings.polarWebhookSecret!,
      });
      assert.equal(await none.plan(), 'free undefined');
      assert.equal((await none.press('/billing/checkout')).status, 404);
      await none.report();
      assert.equal(await none.plan(), 'paid manage');
      polar.customers.push({ id: 'ada', email: 'ada@example.com', external_id: ADA });
      assert.match((await none.press('/billing/checkout')).body.url, /portal/);
    });

    it('can be removed again without taking the plan from people who paid', async () => {
      await api().report();
      const { plan, press } = started({ GEMINI_API_KEY: 'test' });
      assert.equal(await plan(), 'paid undefined');
      assert.equal((await press('/account/delete')).status, 502, 'it would go on being charged');
    });

    it('keep purchases from the sandbox apart from real ones', async () => {
      const sandbox = api({ polarEnvironment: 'sandbox' });
      await sandbox.report({ minute: 30 });
      assert.equal(await sandbox.plan(), 'paid manage');
      assert.equal(stored()[0]!.provider, 'polar-sandbox');

      const production = api();
      assert.equal(await production.plan(), 'free buy');
      await production.buy('pro');
      assert.equal(polar.log.at(-1), 'POST /v1/checkouts/');
      // Older than the test purchase, and still what counts.
      await production.report({ id: 'real', minute: 10 });
      assert.equal(await production.plan(), 'paid manage');
      assert.deepEqual(stored().map(({ provider, provider_id }) => [provider, provider_id]), [['polar', 'real']]);
      assert.deepEqual(errors, []);
    });

    it('leave a plan that was given by hand alone', async () => {
      pb.table('subscriptions').set('by-hand', { id: 'by-hand', user: ADA, paid_until: fromNow(DAY) });
      const { plan, press } = api();
      assert.equal(await plan(), 'paid undefined');
      assert.equal((await press('/billing/portal')).status, 404);
      assert.equal((await press('/account/delete')).status, 200);
    });
  });
});
