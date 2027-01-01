import { readFileSync, readdirSync } from 'node:fs';
import type { Context, Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { CHECKOUT } from './checkout-texts.js';
import type { AppConfig } from './config.js';
import { ENTERPRISE_EMAIL, GUEST_SUMMARIES, PLANS, SOLD_PLANS } from './plans.js';
import { chooseLanguage, matchLanguage, SITE_LANGUAGES, type SiteLanguage } from './site-language.js';
import { translateTemplate, translator, type Translate } from './site-text.js';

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
      'Summarize {{freeVideos}} videos a month for free, {{starterVideos}} for {{starterPrice}}, {{proVideos}} for {{proPrice}}, or as many as you like for {{unlimitedPrice}}.',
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
    title: CHECKOUT.choosePlan,
    description: 'Choose or change the plan of your account.',
  },
} as const;

type Path = keyof typeof PAGES;
const PATHS = Object.keys(PAGES) as Path[];

// They only make sense on the way through a purchase.
const UNLISTED: readonly string[] = ['/checkout', '/thank-you'];
// The English version of these is the one that counts.
const LEGAL_PAGES: readonly string[] = ['/privacy', '/terms', '/refunds'];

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

/** Numbers are written the way the language does. */
export type Values = Record<string, string | number>;

/** Puts an English template in the language of the page, then the values in place of its {{names}}. */
export type Write = (template: string, values?: Values) => string;

const FEATURES: Record<'free' | (typeof SOLD_PLANS)[number], string[]> = {
  free: [
    'AI summaries with a Google account',
    'Load, sort and search all comments',
    '{{guestSummaries}} summaries to try without signing in',
  ],
  starter: ['Everything in Free', 'Automatic summaries when you open a video'],
  pro: ['Everything in Starter', 'Export comments to CSV and PDF'],
  unlimited: ['Everything in Pro', 'No monthly number of videos'],
};

type CardPlan = keyof typeof FEATURES;

/** The plans next to each other. `action` is what stands at the end of each card. */
export function planCards(
  write: Write,
  action: (plan: CardPlan) => string,
  plans: readonly CardPlan[] = ['free', ...SOLD_PLANS],
  withEnterprise = true,
): string {
  const cards = plans.map((plan) => {
    const { name, price, videos } = PLANS[plan];
    // "Free" is a word. The others are names, and stay as they are in every language.
    const card = write(
      `<article${plan === 'pro' ? ' class="is-paid"' : ''}>
      <h3>${plan === 'free' ? name : '{{plan}}'}</h3>
      <p class="price">{{price}}${price > 0 ? ' <span>a month</span>' : ''}</p>
      <p class="videos">${videos === null ? 'Unlimited videos' : '{{videos}} videos a month'}</p>
      <ul>${FEATURES[plan].map((feature) => `<li>${feature}</li>`).join('')}</ul>`,
      { plan: name, price: `$${price}`, videos: videos ?? '' },
    );
    return `${card}
      ${action(plan)}
    </article>`;
  });
  if (withEnterprise) {
    cards.push(
      write(
        `<article class="is-enterprise">
      <h3>{{plan}}</h3>
      <p class="price">Let’s talk</p>
      <p class="videos">For teams and bigger needs</p>
      <ul><li>A plan made for how you work</li></ul>
      <a class="button" href="mailto:{{enterpriseEmail}}">Get in touch</a>
    </article>`,
        { plan: 'Enterprise', enterpriseEmail: ENTERPRISE_EMAIL },
      ),
    );
  }
  return `<div class="plans">${cards.join('')}</div>`;
}

const ADD_TO_BROWSER = '<a class="button" href="{{storeUrl}}">Add to your browser</a>';
const LANGUAGE_MENU = 'Language';

/** Every text on the website, in the order of the pages. site/i18n needs all of them. */
export function siteTexts(): string[] {
  const texts = new Set<string>();
  const collect: Translate = (text) => {
    texts.add(text);
    return text;
  };
  const write: Write = (template) => translateTemplate(template, collect);
  write(read('layout.html'));
  write(read('translation-note.html'));
  collect(LANGUAGE_MENU);
  for (const page of Object.values(PAGES)) {
    collect(page.title);
    collect(page.description);
    if (page.file) write(read(page.file));
  }
  planCards(write, () => '');
  Object.values(CHECKOUT).forEach((text) => write(text));
  return [...texts];
}

/** Links that work without a script. They stay on the page, and the pages after it keep the choice. */
function languageMenu(current: SiteLanguage, write: Write, query: Record<string, string> = {}): string {
  const links = SITE_LANGUAGES.map(({ code, name }) => {
    const address = escapeHtml(`?${new URLSearchParams({ ...query, lang: code })}`);
    return `<a href="${address}" lang="${code}" hreflang="${code}"${code === current.code ? ' aria-current="true"' : ''}>${name}</a>`;
  });
  return `<nav class="languages" aria-label="${write(LANGUAGE_MENU)}" translate="no">${links.join(' ')}</nav>`;
}

/** Keeps a language that was picked in the footer, without a cookie. */
function keepLanguage(html: string, code: string): string {
  return html.replace(
    /(href|action)="(\/(?!assets\/)[^"#?]*)(\??)/g,
    (_, name: string, path: string, query: string) =>
      `${name}="${path}?lang=${code}${query ? '&#38;' : ''}`,
  );
}

export interface PageOptions {
  /** Made with the writer for the same request. */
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
  /** Writes in the language of whoever asks. */
  writer(context: Context): Write;
  show(context: Context, path: Path, options: PageOptions): Response;
}

/** The product page, the prices and the legal pages. Null while the website is off. */
export function addSite(app: Hono, config: AppConfig): Site | null {
  // Legal pages without a name on them would be worse than none.
  if (!config.sellerName || !config.supportEmail) return null;

  const values: Values = {
    earlierPrice: config.planPrice,
    seller: config.sellerName,
    email: config.supportEmail,
    guestSummaries: GUEST_SUMMARIES,
    freeVideos: PLANS.free.videos!,
    starterVideos: PLANS.starter.videos!,
    proVideos: PLANS.pro.videos!,
    starterPrice: `$${PLANS.starter.price}`,
    proPrice: `$${PLANS.pro.price}`,
    unlimitedPrice: `$${PLANS.unlimited.price}`,
    storeUrl: config.storeUrl,
  };
  // Parts for before and after the extension is in the store.
  const choose = (template: string) =>
    template.replace(
      /<!-- if (not )?store -->([\s\S]*?)<!-- end -->/g,
      (_, not: string | undefined, part: string) => (Boolean(config.storeUrl) === !not ? part : ''),
    );

  const writers = new Map(
    SITE_LANGUAGES.map((language) => {
      const translate = translator(language.code);
      const inLanguage: Values = { ...values, lang: language.code, direction: language.direction };
      const write: Write = (template, extra = {}) =>
        choose(translateTemplate(template, translate)).replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
          const value = extra[name] ?? inLanguage[name];
          if (value === undefined) throw new Error(`The website uses an unknown value: ${name}`);
          return escapeHtml(
            typeof value === 'number' ? value.toLocaleString(language.numbers ?? language.code) : value,
          );
        });
      return [language.code, write];
    }),
  );

  const toCheckout = (write: Write) => (plan: CardPlan) => {
    if (plan !== 'free') {
      return `<a class="button" href="/checkout?plan=${plan}">${write(CHECKOUT.chooseThis, { plan: PLANS[plan].name })}</a>`;
    }
    return config.storeUrl ? write(ADD_TO_BROWSER) : '';
  };

  const layout = read('layout.html');
  const frame = (path: Path, language: SiteLanguage) => {
    const write = writers.get(language.code)!;
    const title = write(PAGES[path].title);
    return write(layout, {
      title: path === '/' ? title : `${title} · Comment Summary & Search`,
      description: write(PAGES[path].description),
      address: config.siteUrl + path,
    });
  };
  const frames = new Map(
    PATHS.map((path) => [
      path,
      new Map(SITE_LANGUAGES.map((language) => [language.code, frame(path, language)])),
    ]),
  );

  const languageOf = (context: Context) =>
    chooseLanguage(context.req.query('lang'), context.req.header('Accept-Language'));

  const site: Site = {
    move(context) {
      const { hostname, pathname, search } = new URL(context.req.url);
      return config.siteUrl && ![new URL(config.siteUrl).hostname, ...LOCAL_HOSTS].includes(hostname)
        ? context.redirect(config.siteUrl + pathname + search, 301)
        : null;
    },
    writer: (context) => writers.get(languageOf(context).code)!,
    show(context, path, { body, status = 200, headers = {}, formAction = "'none'" }) {
      const language = languageOf(context);
      const { code } = language;
      // What a form was answered with cannot be opened again in another language.
      const menu =
        context.req.method === 'GET'
          ? languageMenu(language, writers.get(code)!, context.req.query())
          : '';
      const page = frames
        .get(path)!
        .get(code)!
        .replace('<!-- languages -->', () => menu)
        .replace('<!-- page -->', () => body);
      // The same address has another text for someone else.
      context.header('Vary', 'Accept-Language', { append: true });
      return context.html(matchLanguage(context.req.query('lang')) ? keepLanguage(page, code) : page, status, {
        'Content-Language': code,
        'Content-Security-Policy': contentPolicy(formAction),
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Content-Type-Options': 'nosniff',
        ...headers,
      });
    },
  };

  const note = read('translation-note.html');
  for (const path of PATHS) {
    const { file } = PAGES[path];
    if (!file) continue;
    const template = read(file);
    const bodies = new Map(
      SITE_LANGUAGES.map(({ code }) => {
        const write = writers.get(code)!;
        const body = write(template)
          .replace('<!-- plans -->', () => planCards(write, toCheckout(write)))
          .replace('<!-- main plans -->', () =>
            planCards(write, () => '', ['free', 'starter', 'pro'], false),
          );
        const withNote = code !== 'en' && LEGAL_PAGES.includes(path);
        return [code, withNote ? body.replace('</h1>', () => `</h1>\n${write(note)}`) : body];
      }),
    );
    app.get(
      path,
      (context) =>
        site.move(context) ??
        site.show(context, path, { body: bodies.get(languageOf(context).code)! }),
    );
  }

  // For search engines and AI assistants.
  const listed = PATHS.filter((path) => !UNLISTED.includes(path));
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
