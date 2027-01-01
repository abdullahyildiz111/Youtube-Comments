import { readFileSync, readdirSync } from 'node:fs';
import type { Context, Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppConfig } from './config.js';
import { ENTERPRISE_EMAIL, GUEST_SUMMARIES, PLANS, SOLD_PLANS, type PlanId } from './plans.js';

const FOLDER = new URL('../site/', import.meta.url);

const PAGES = {
  '/': {
    file: 'home.html',
    title: 'AI Summary, Search & Export for YouTube Comments',
    description:
      'Search every comment and reply on a YouTube video, get an AI summary of what people say, ask questions, and export to CSV or PDF.',
  },
  '/pricing': {
    file: 'pricing.html',
    title: 'Pricing',
    description:
      `Summarize ${PLANS.free.videos} videos a month for free, ${PLANS.starter.videos} for $${PLANS.starter.price}, ${PLANS.pro.videos!.toLocaleString('en-US')} for $${PLANS.pro.price}, or as many as you like for $${PLANS.unlimited.price}.`,
  },
  '/privacy': {
    file: 'privacy.html',
    title: 'Privacy policy',
    description: 'What the extension collects, why, who receives it, and how to delete it.',
  },
  '/terms': {
    file: 'terms.html',
    title: 'Terms of service',
    description: 'The rules for using the extension and its paid plans.',
  },
  '/refunds': {
    file: 'refunds.html',
    title: 'Refund policy',
    description: 'How to get your money back.',
  },
  '/thank-you': {
    file: 'thank-you.html',
    title: 'Thank you',
    description: 'What happens after paying for a plan of the extension.',
  },
  // Made for each person, see checkout.ts.
  '/checkout': {
    file: '',
    title: 'Choose your plan',
    description: 'Choose or change the plan of your account.',
  },
} as const;

type Path = keyof typeof PAGES;

// They only make sense on the way through a purchase.
const UNLISTED: readonly string[] = ['/checkout', '/thank-you'];

const TYPES: Record<string, string> = {
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  woff: 'font/woff',
};

const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

const contentPolicy = (formAction: string) =>
  `default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; script-src 'self'; base-uri 'none'; form-action ${formAction}; frame-ancestors 'none'`;

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function read(name: string): string {
  return readFileSync(new URL(name, FOLDER), 'utf8');
}

const videosOf = (plan: PlanId) => {
  const { videos } = PLANS[plan];
  return videos === null ? 'Unlimited videos' : `${videos.toLocaleString('en-US')} videos a month`;
};

const FEATURES: Record<'free' | (typeof SOLD_PLANS)[number], string[]> = {
  free: [
    'AI summaries with a Google account',
    'Load, sort and search all comments',
    `${GUEST_SUMMARIES} summaries to try without signing in`,
  ],
  starter: ['Everything in Free', 'Automatic summaries when you open a video'],
  pro: ['Everything in Starter', 'Export comments to CSV and PDF'],
  unlimited: ['Everything in Pro', 'No monthly number of videos'],
};

type CardPlan = keyof typeof FEATURES;

/** The plans next to each other. `action` is what stands at the end of each card. */
export function planCards(
  action: (plan: CardPlan) => string,
  plans: readonly CardPlan[] = ['free', ...SOLD_PLANS],
  withEnterprise = true,
): string {
  const cards = plans.map((plan) => {
    const { name, price } = PLANS[plan];
    return `<article${plan === 'pro' ? ' class="is-paid"' : ''}>
      <h3>${name}</h3>
      <p class="price">$${price}${price > 0 ? ' <span>a month</span>' : ''}</p>
      <p class="videos">${videosOf(plan)}</p>
      <ul>${FEATURES[plan].map((feature) => `<li>${feature}</li>`).join('')}</ul>
      ${action(plan)}
    </article>`;
  });
  if (withEnterprise) {
    cards.push(`<article>
      <h3>Enterprise</h3>
      <p class="price">Let’s talk</p>
      <p class="videos">For teams and bigger needs</p>
      <ul><li>A plan made for how you work</li></ul>
      <a class="button" href="mailto:${ENTERPRISE_EMAIL}">Get in touch</a>
    </article>`);
  }
  return `<div class="plans">${cards.join('')}</div>`;
}

export interface PageOptions {
  body: string;
  status?: ContentfulStatusCode;
  headers?: Record<string, string>;
  /** Where its forms may lead. Most pages have none. */
  formAction?: string;
}

/** What all pages of the website have in common. */
export interface Site {
  /** The server answers at more than one address, but there should be only one website. */
  move(context: Context): Response | null;
  show(context: Context, path: Path, options: PageOptions): Response;
}

/** The product page, the prices and the legal pages. Null while the website is off. */
export function addSite(app: Hono, config: AppConfig): Site | null {
  // Legal pages without a name on them would be worse than none.
  if (!config.sellerName || !config.supportEmail) return null;

  const values: Record<string, string> = {
    earlierPrice: config.planPrice,
    seller: config.sellerName,
    email: config.supportEmail,
    guestSummaries: String(GUEST_SUMMARIES),
    freeVideos: String(PLANS.free.videos),
    starterVideos: String(PLANS.starter.videos),
    proVideos: PLANS.pro.videos!.toLocaleString('en-US'),
    starterPrice: `$${PLANS.starter.price}`,
    proPrice: `$${PLANS.pro.price}`,
    unlimitedPrice: `$${PLANS.unlimited.price}`,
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

  const toCheckout = (plan: CardPlan) => {
    if (plan !== 'free') {
      return `<a class="button" href="/checkout?plan=${plan}">Choose ${PLANS[plan].name}</a>`;
    }
    return config.storeUrl
      ? `<a class="button" href="${escapeHtml(config.storeUrl)}">Add to your browser</a>`
      : '';
  };
  const withPlans = (template: string) =>
    template
      .replace('<!-- plans -->', () => planCards(toCheckout))
      .replace('<!-- main plans -->', () => planCards(() => '', ['free', 'starter', 'pro'], false));

  const layout = read('layout.html');
  const render = (path: Path, body: string) => {
    const page = PAGES[path];
    return fill(layout, {
      title: path === '/' ? page.title : `${page.title} · Comment Summary & Search`,
      description: page.description,
      address: config.siteUrl + path,
    }).replace('<!-- page -->', () => body);
  };

  const site: Site = {
    move(context) {
      const { hostname, pathname, search } = new URL(context.req.url);
      return config.siteUrl && ![new URL(config.siteUrl).hostname, ...LOCAL_HOSTS].includes(hostname)
        ? context.redirect(config.siteUrl + pathname + search, 301)
        : null;
    },
    show(context, path, { body, status = 200, headers = {}, formAction = "'none'" }) {
      return context.html(render(path, body), status, {
        'Content-Security-Policy': contentPolicy(formAction),
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Content-Type-Options': 'nosniff',
        ...headers,
      });
    },
  };

  const paths = Object.keys(PAGES) as Path[];
  for (const path of paths) {
    const { file } = PAGES[path];
    if (!file) continue;
    const body = withPlans(fill(choose(read(file))));
    app.get(path, (context) => site.move(context) ?? site.show(context, path, { body }));
  }

  // For search engines and AI assistants.
  const listed = paths.filter((path) => !UNLISTED.includes(path));
  const sitemap = config.siteUrl ? `\nSitemap: ${config.siteUrl}/sitemap.xml\n` : '';
  const disallowed = UNLISTED.map((path) => `Disallow: ${path}\n`).join('');
  app.get('/robots.txt', (context) =>
    context.text(`User-agent: *\nAllow: /\n${disallowed}${sitemap}`),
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
  return site;
}
