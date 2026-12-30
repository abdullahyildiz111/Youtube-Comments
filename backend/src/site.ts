import { readFileSync, readdirSync } from 'node:fs';
import type { Hono } from 'hono';
import type { AppConfig } from './config.js';
import { FREE_LIMITS, GUEST_SUMMARIES } from './plans.js';

const FOLDER = new URL('../site/', import.meta.url);

const PAGES = {
  '/': {
    file: 'home.html',
    title: 'AI Summary, Search & Export for YouTube Comments',
    description:
      'Search every comment and reply on a YouTube video, get an AI summary of what people say, ask questions, and export to CSV or PDF.',
  },
  '/privacy': {
    file: 'privacy.html',
    title: 'Privacy policy',
    description: 'What the extension collects, why, who receives it, and how to delete it.',
  },
  '/terms': {
    file: 'terms.html',
    title: 'Terms of service',
    description: 'The rules for using the extension and its paid plan.',
  },
  '/refunds': {
    file: 'refunds.html',
    title: 'Refund policy',
    description: 'How to get your money back.',
  },
  '/checkout': {
    file: 'checkout.html',
    title: 'Checkout',
    description: 'Pay for the paid plan of the extension.',
  },
} as const;

const TYPES: Record<string, string> = {
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  woff: 'font/woff',
};

const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

const CONTENT_POLICY =
  "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Paddle's checkout brings its own frames and styles, and does not list them all.
const CHECKOUT_POLICY =
  "script-src 'self' https://*.paddle.com https://public.profitwell.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function read(name: string): string {
  return readFileSync(new URL(name, FOLDER), 'utf8');
}

/** The product page, the legal pages and the page where people pay. */
export function addSite(app: Hono, config: AppConfig): void {
  // Legal pages without a name on them would be worse than none.
  if (!config.sellerName || !config.supportEmail) return;

  const values: Record<string, string> = {
    price: config.planPrice,
    seller: config.sellerName,
    email: config.supportEmail,
    guestSummaries: String(GUEST_SUMMARIES),
    freeSummaries: String(FREE_LIMITS.summaries),
    freeQuestions: String(FREE_LIMITS.questions),
    paidActions: config.paidMonthlyActions.toLocaleString('en-US'),
    paidAiCost: config.paidMonthlyAiUsd
      .toLocaleString('en-US', { style: 'currency', currency: 'USD' })
      .replace(/\.00$/, ''),
    clientToken: config.paddleClientToken,
    environment: config.paddleClientToken.startsWith('live_') ? 'production' : 'sandbox',
    storeUrl: config.storeUrl,
  };
  const fill = (template: string, extra: Record<string, string> = {}) =>
    template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
      const value = extra[name] ?? values[name];
      if (value === undefined) throw new Error(`The website uses an unknown value: ${name}`);
      return escapeHtml(value);
    });
  // Parts for before and after the extension is in the store.
  const choose = (template: string) =>
    template.replace(
      /<!-- if (not )?store -->([\s\S]*?)<!-- end -->/g,
      (_, not: string | undefined, part: string) => (Boolean(config.storeUrl) === !not ? part : ''),
    );

  const layout = read('layout.html');
  for (const [path, page] of Object.entries(PAGES)) {
    const body = fill(choose(read(page.file)));
    const html = fill(layout, {
      title: path === '/' ? page.title : `${page.title} · Comment Summary & Search`,
      description: page.description,
      address: config.siteUrl + path,
    }).replace('<!-- page -->', () => body);

    app.get(path, (context) => {
      // The server answers at more than one address, but search engines should know one website.
      const { hostname, search } = new URL(context.req.url);
      if (config.siteUrl && ![new URL(config.siteUrl).hostname, ...LOCAL_HOSTS].includes(hostname)) {
        return context.redirect(config.siteUrl + path + search, 301);
      }
      return context.html(html, 200, {
        'Content-Security-Policy': path === '/checkout' ? CHECKOUT_POLICY : CONTENT_POLICY,
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Content-Type-Options': 'nosniff',
      });
    });
  }

  // For search engines and AI assistants. The checkout only makes sense with a payment in it.
  const listed = Object.keys(PAGES).filter((path) => path !== '/checkout');
  const sitemap = config.siteUrl ? `\nSitemap: ${config.siteUrl}/sitemap.xml\n` : '';
  app.get('/robots.txt', (context) =>
    context.text(`User-agent: *\nAllow: /\nDisallow: /checkout\n${sitemap}`),
  );
  if (config.siteUrl) {
    const urls = listed.map((path) => `<url><loc>${escapeHtml(config.siteUrl + path)}</loc></url>`);
    app.get('/sitemap.xml', (context) =>
      context.body(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>\n`,
        200,
        { 'Content-Type': 'application/xml; charset=utf-8' },
      ),
    );
  }

  for (const name of readdirSync(new URL('assets/', FOLDER))) {
    const type = TYPES[name.split('.').pop() ?? ''];
    if (!type) continue;
    const content = readFileSync(new URL(`assets/${name}`, FOLDER));
    app.get(`/assets/${name}`, (context) =>
      context.body(content, 200, {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      }),
    );
  }
}
