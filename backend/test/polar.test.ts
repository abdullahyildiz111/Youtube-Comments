import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { missingPolarSettings, readConfig, type AppConfig } from '../src/config.js';
import { Polar } from '../src/polar.js';
import {
  DAY,
  FakePocketBase,
  FakePolar,
  PRODUCT,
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
    new Polar({ accessToken: '', apiBase: '', productId: PRODUCT, webhookSecret });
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

describe('selling the paid plan with Polar', () => {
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
    const call = async (method: string, path: string, token = '') => {
      const response = await app.request(path, {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      return { status: response.status, body: (await response.json()) as any };
    };
    const receive = async (body: string, headers: Record<string, string>) =>
      (await app.request('/billing/webhook', { method: 'POST', headers, body })).status;
    return {
      call,
      receive,
      press: (path: string, user = ADA) => call('POST', path, user),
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
    };
  }
  const stored = (user = ADA) => [...pb.table('subscriptions').values()].filter((row) => row.user === user);

  describe('checkout', () => {
    it('opens for the person who is signed in, under their own ID and address', async () => {
      const { press } = api();
      const { status, body } = await press('/billing/checkout');
      assert.equal(status, 200);
      assert.equal(body.url, 'https://polar.sh/checkout/polar_c_test');
      assert.deepEqual(polar.calls, [
        { call: `GET /v1/customers/external/${ADA}`, body: {} },
        { call: 'POST /v1/customers/', body: { external_id: ADA, email: 'ada@example.com' } },
        {
          call: 'POST /v1/checkouts/',
          body: {
            products: [PRODUCT],
            external_customer_id: ADA,
            metadata: { user_id: ADA },
            success_url: 'https://shop.example/checkout',
            return_url: 'https://shop.example',
          },
        },
      ]);

      // The customer is made only once, also by an impatient person.
      await press('/billing/checkout');
      await Promise.all([press('/billing/checkout', BOB), press('/billing/checkout', BOB)]);
      assert.deepEqual(polar.customers.map(({ external_id }) => external_id), [ADA, BOB]);
      assert.equal(polar.log.filter((call) => call === 'POST /v1/checkouts/').length, 4);
    });

    it('needs a sign-in, and nobody can name another person', async () => {
      const { call } = api();
      assert.equal((await call('POST', '/billing/checkout')).status, 401);
      assert.equal((await call('POST', '/billing/checkout', 'nonsense')).status, 401);
      assert.deepEqual(polar.log, []);
    });

    it('takes over a customer with the same address only if it is nobody else yet', async () => {
      const { press } = api();
      polar.customers.push({ id: 'by-hand', email: 'ada@example.com', external_id: null });
      assert.equal((await press('/billing/checkout')).status, 200);
      assert.deepEqual(polar.customers, [{ id: 'by-hand', email: 'ada@example.com', external_id: ADA }]);

      polar.customers.push({ id: 'other', email: 'bob@example.com', external_id: 'somebody-else' });
      const refused = await press('/billing/checkout', BOB);
      assert.equal(refused.status, 502);
      assert.match(refused.body.error, /Payments are unavailable/);
      assert.equal(polar.log.filter((call) => call === 'POST /v1/checkouts/').length, 1);
      assert.match(errors.join(), /Customer other has the email address of user bob0/);
    });

    it('says so when Polar has a problem', async () => {
      const { press, plan } = api();
      polar.failing = ['POST /v1/checkouts'];
      assert.equal((await press('/billing/checkout')).status, 502);
      const unreachable = api({ polarApiBase: 'http://127.0.0.1:1' });
      assert.equal((await unreachable.press('/billing/checkout')).status, 502);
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
      const { report, plan, press } = api();
      for (const status of ['canceled', 'unpaid', 'incomplete_expired']) {
        pb.table('subscriptions').clear();
        await report();
        await report({ minute: 1, type: 'subscription.revoked', status });
        assert.equal(await plan(), 'free buy', status);
      }
      await press('/billing/checkout');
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

  describe('the page for managing it', () => {
    it('opens at Polar for people who have or had a subscription', async () => {
      const { report, press, plan } = api();
      await press('/billing/checkout');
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

    it('opens instead of a second checkout', async () => {
      const { report, press } = api();
      await press('/billing/checkout');
      for (const status of ['active', 'past_due', 'paused']) {
        pb.table('subscriptions').clear();
        await report({ status });
        assert.match((await press('/billing/checkout')).body.url, /portal/, status);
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
      const { report, press } = api();
      await press('/billing/checkout');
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
      POLAR_PRODUCT_ID: PRODUCT,
    };

    /** The API with exactly these settings, and accounts. */
    function started(values: Record<string, string>) {
      return api({ ...readConfig(values), pocketBaseUrl: pb.url, pocketBaseToken: 'service' });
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
      for (const name of Object.keys(env).filter((key) => key !== 'GEMINI_API_KEY')) {
        const some = { ...env, [name]: '' };
        assert.deepEqual(missingPolarSettings(readConfig(some)), [name]);
        const { plan, press } = started(some);
        assert.equal(await plan(), 'free undefined', name);
        assert.equal((await press('/billing/checkout')).status, 404, name);
      }
      assert.equal(await started(env).plan(), 'free buy');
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
      await production.press('/billing/checkout');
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
