import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { Paddle } from '../src/paddle.js';

const SETTINGS = {
  GEMINI_API_KEY: 'test',
  SITE_URL: 'https://shop.example/',
  SELLER_NAME: 'Ada <Lovelace>',
  SUPPORT_EMAIL: 'help@shop.example',
};
const html = { headers: { Accept: 'text/html,application/xhtml+xml' } };

describe('website', () => {
  it('serves every page and file, with links that work and the plan limits filled in', async () => {
    const app = createApp(readConfig(SETTINGS));
    const seen = new Map<string, string>();
    const open = ['/', '/checkout'];
    while (open.length > 0) {
      const path = open.pop()!;
      if (seen.has(path)) continue;
      const response = await app.request(path, html);
      assert.equal(response.status, 200, path);
      const text = await response.text();
      seen.set(path, text);
      if (!response.headers.get('Content-Type')?.includes('text/html')) continue;
      assert.doesNotMatch(text, /\{\{|<!-- (if|end|page)/, `${path} has an empty place`);
      for (const [, link] of text.matchAll(/(?:href|src)="(\/[^"#]*)/g)) open.push(link!);
    }
    assert.deepEqual(
      [...seen.keys()].filter((path) => !path.startsWith('/assets/')).sort(),
      ['/', '/checkout', '/privacy', '/refunds', '/terms'],
    );
    assert.match(seen.get('/')!, /3 AI summaries a month[\s\S]*5 AI questions[\s\S]*200 AI actions/);
    assert.match(seen.get('/terms')!, /Ada &#60;Lovelace&#62;/);
    assert.match(seen.get('/')!, /Coming soon/);
  });

  it('links to the store once the extension is there', async () => {
    const app = createApp(readConfig({ ...SETTINGS, STORE_URL: 'https://store.example/x' }));
    const text = await (await app.request('/', html)).text();
    assert.match(text, /href="https:\/\/store\.example\/x"/);
    assert.doesNotMatch(text, /Coming soon/);
  });

  it('still answers the extension with data at the same address', async () => {
    const app = createApp(readConfig(SETTINGS));
    const response = await app.request('/', { headers: { Accept: '*/*' } });
    assert.equal(((await response.json()) as { ok: boolean }).ok, true);
  });

  it('stays off without the name of the seller', async () => {
    const app = createApp(readConfig({ GEMINI_API_KEY: 'test' }));
    assert.equal((await app.request('/privacy', html)).status, 404);
    assert.equal((await app.request('/', html)).headers.get('Content-Type'), 'application/json');
  });
});

describe('Paddle messages', () => {
  const paddle = new Paddle({ apiKey: '', apiBase: '', webhookSecret: 'secret', priceId: 'pri_plan' });
  const now = 1_800_000_000_000;
  const sign = (body: string, secret = 'secret', at = now) => {
    const ts = String(at / 1_000);
    return { ts, h1: createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex') };
  };

  it('believes only fresh messages with the right signature', () => {
    const { ts, h1 } = sign('{}');
    assert.ok(paddle.isSigned('{}', `ts=${ts};h1=${h1}`, now));
    assert.ok(paddle.isSigned('{}', `ts=${ts};h1=${'0'.repeat(64)};h1=${h1}`, now), 'two secrets');
    assert.ok(!paddle.isSigned('{ }', `ts=${ts};h1=${h1}`, now));
    assert.ok(!paddle.isSigned('{}', `ts=${ts};h1=${h1}`, now + 120_000), 'replayed');
    assert.ok(!paddle.isSigned('{}', `ts=${ts};h1=${sign('{}', 'other').h1}`, now));
    for (const header of ['', 'ts=;h1=', `ts=${ts}`, `ts=${ts};h1=`, `h1=${h1}`, 'x']) {
      assert.ok(!paddle.isSigned('{}', header, now), header);
    }
  });

  it('keeps an unpaid renewal alive for two days only', () => {
    const change = paddle.readChange(
      JSON.stringify({
        event_type: 'subscription.past_due',
        occurred_at: '2027-02-01T00:10:00Z',
        data: {
          id: 'sub_1',
          status: 'past_due',
          customer_id: 'ctm_1',
          custom_data: { user_id: 'a'.repeat(15) },
          items: [{ price: { id: 'pri_plan' } }],
          current_billing_period: { starts_at: '2027-02-01T00:00:00Z', ends_at: '2027-03-01T00:00:00Z' },
        },
      }),
    );
    assert.equal(change?.paidUntil.toISOString(), '2027-02-03T00:00:00.000Z');
  });
});
