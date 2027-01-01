import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';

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
    assert.match(
      seen.get('/')!,
      /3 AI summaries to try[\s\S]*3 AI summaries and 5 questions every month[\s\S]*5,000 AI actions/,
    );
    assert.match(seen.get('/terms')!, /includes 5,000 AI actions[\s\S]*at most \$100 per calendar/);
    assert.match(seen.get('/terms')!, /Ada &#60;Lovelace&#62;/);
    assert.match(seen.get('/')!, /Coming soon/);
  });

  it('links to the store once the extension is there', async () => {
    const app = createApp(readConfig({ ...SETTINGS, STORE_URL: 'https://store.example/x' }));
    const text = await (await app.request('/', html)).text();
    assert.match(text, /href="https:\/\/store\.example\/x"/);
    assert.doesNotMatch(text, /Coming soon/);
  });

  it('shows the website to visitors that do not ask for a web page, and data to the extension', async () => {
    const app = createApp(readConfig(SETTINGS));
    for (const headers of [{ Accept: '*/*' }, {}] as Array<Record<string, string>>) {
      assert.match(await (await app.request('/', { headers })).text(), /^<!doctype html>/);
    }
    const info = (await (await app.request('/info')).json()) as { health: string };
    assert.equal(info.health, '/health');
  });

  it('does not name the AI model or provider on public endpoints or pages', async () => {
    const app = createApp(readConfig(SETTINGS));
    const hidden = /gemini|openrouter|deepseek|gpt-|flash-lite|"model"/i;
    for (const path of ['/info', '/health']) {
      const text = await (await app.request(path)).text();
      assert.doesNotMatch(text, hidden, path);
    }
    const info = (await (await app.request('/info')).json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(info).sort(), [
      'accounts',
      'aiConfigured',
      'chat',
      'health',
      'ok',
      'service',
      'summarize',
    ]);
    for (const path of ['/', '/checkout', '/privacy', '/refunds', '/terms']) {
      const text = await (await app.request(path, html)).text();
      assert.doesNotMatch(text, /gemini|openrouter|deepseek|gpt-|flash-lite/i, path);
    }
    const apiOnly = createApp(readConfig({ GEMINI_API_KEY: 'test' }));
    assert.doesNotMatch(await (await apiOnly.request('/')).text(), hidden);
  });

  it('tells search engines where the pages are', async () => {
    const app = createApp(readConfig(SETTINGS));
    const robots = await (await app.request('/robots.txt')).text();
    assert.match(robots, /^User-agent: \*\nAllow: \/\nDisallow: \/checkout\n/);
    assert.match(robots, /\nSitemap: https:\/\/shop\.example\/sitemap\.xml\n/);
    const sitemap = await (await app.request('/sitemap.xml')).text();
    const found = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    assert.deepEqual(found, ['/', '/privacy', '/terms', '/refunds'].map((path) => `https://shop.example${path}`));
    assert.match(await (await app.request('/terms')).text(), /rel="canonical" href="https:\/\/shop\.example\/terms"/);
  });

  it('sends pages at another address to the website, but keeps the API there', async () => {
    const app = createApp(readConfig(SETTINGS));
    const page = await app.request('https://old.example/checkout?from=polar');
    assert.equal(page.status, 301);
    assert.equal(page.headers.get('Location'), 'https://shop.example/checkout?from=polar');
    assert.equal((await app.request('https://shop.example/')).status, 200);
    for (const path of ['/info', '/health']) {
      assert.equal((await app.request(`https://old.example${path}`)).status, 200, path);
    }
  });

  it('says who takes the money, wherever people read about paying, and loads nothing from there', async () => {
    const app = createApp(readConfig(SETTINGS));
    for (const path of ['/', '/checkout', '/terms', '/refunds', '/privacy']) {
      const page = await app.request(path, html);
      const text = await page.text();
      assert.match(text.slice(text.indexOf('<main>'), text.indexOf('</main>')), /Polar/, path);
      assert.doesNotMatch(text, /paddle|<script/i, path);
      assert.match(page.headers.get('Content-Security-Policy')!, /^default-src 'none'/, path);
    }
  });

  it('stays off without the name of the seller', async () => {
    const app = createApp(readConfig({ GEMINI_API_KEY: 'test' }));
    assert.equal((await app.request('/privacy', html)).status, 404);
    assert.equal((await app.request('/', html)).headers.get('Content-Type'), 'application/json');
  });
});
