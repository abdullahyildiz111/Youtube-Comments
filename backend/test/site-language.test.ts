import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { PLANS, SOLD_PLANS } from '../src/plans.js';
import { chooseLanguage, parseAcceptLanguage, SITE_LANGUAGES } from '../src/site-language.js';
import { readTexts, translateTemplate } from '../src/site-text.js';
import { siteTexts } from '../src/site.js';

const SETTINGS = {
  GEMINI_API_KEY: 'test',
  SITE_URL: 'https://shop.example/',
  SELLER_NAME: 'Ada <Lovelace>',
  SUPPORT_EMAIL: 'help@shop.example',
};
const PAGES = ['/', '/pricing', '/privacy', '/terms', '/refunds', '/thank-you', '/checkout'];
const CODES = SITE_LANGUAGES.map(({ code }) => code);
const TRANSLATED = CODES.filter((code) => code !== 'en');

const app = createApp(readConfig(SETTINGS));
const open = (path: string, language?: string) =>
  app.request(path, {
    headers: { Accept: 'text/html', ...(language === undefined ? {} : { 'Accept-Language': language }) },
  });
const main = (text: string) => text.slice(text.indexOf('<main>'), text.indexOf('</main>'));

describe('language of a visitor', () => {
  it('reads the header in the order of the q-values', () => {
    assert.deepEqual(parseAcceptLanguage('fr-CH, fr;q=0.9, en;q=0.8, de;q=0.7, *;q=0.5'), [
      'fr-CH', 'fr', 'en', 'de', '*',
    ]);
    assert.deepEqual(parseAcceptLanguage('en;q=0.2,ja;q=0.9,ko'), ['ko', 'ja', 'en']);
    // The same wish counts in the order it was written.
    assert.deepEqual(parseAcceptLanguage('it;q=0.5,es;q=0.5'), ['it', 'es']);
    assert.deepEqual(parseAcceptLanguage('tr ; Q = 0.4 , vi; q=1.0'), ['vi', 'tr']);
  });

  it('leaves out what is not wanted or makes no sense', () => {
    assert.deepEqual(parseAcceptLanguage('de;q=0, fr;q=abc, it;q=7, <b>, ;q=1, ,es'), ['es']);
    assert.deepEqual(parseAcceptLanguage(''), []);
    assert.deepEqual(parseAcceptLanguage(undefined), []);
  });

  it('matches every variant of a language', () => {
    const expected: Record<string, string> = {
      'tr-TR': 'tr', 'es-419': 'es', 'es-MX,es;q=0.9': 'es', pt: 'pt-BR', 'pt-PT': 'pt-BR',
      'PT-br': 'pt-BR', 'fr-CA': 'fr', 'de-AT': 'de', 'it-CH': 'it', 'ru-KZ': 'ru', 'ar-EG': 'ar',
      'hi-IN': 'hi', 'id-ID': 'id', 'in-ID': 'id', 'ja-JP': 'ja', 'ko-KR': 'ko', zh: 'zh-CN',
      'zh-Hans-SG': 'zh-CN', 'zh-TW': 'zh-CN', 'vi-VN': 'vi', 'en-GB': 'en',
    };
    for (const [header, code] of Object.entries(expected)) {
      assert.equal(chooseLanguage(undefined, header).code, code, header);
    }
  });

  it('takes the first language there is, and English if there is none', () => {
    assert.equal(chooseLanguage(undefined, 'nl,sv;q=0.9,ko;q=0.8,en;q=0.7').code, 'ko');
    assert.equal(chooseLanguage(undefined, 'en-US,tr;q=0.9').code, 'en');
    for (const header of [undefined, '', '*', 'nl', 'nl,*;q=0.1,tr;q=0', 'tr;q=0', 'xx-YY', 'nonsense;;;']) {
      assert.equal(chooseLanguage(undefined, header).code, 'en', String(header));
    }
  });

  it('follows the choice in the footer before the browser', () => {
    assert.equal(chooseLanguage('ja', 'tr').code, 'ja');
    assert.equal(chooseLanguage('zh', 'tr').code, 'zh-CN');
    for (const unknown of ['', 'nl', '<script>']) {
      assert.equal(chooseLanguage(unknown, 'tr').code, 'tr', unknown);
    }
  });
});

describe('translated website', () => {
  it('opens every page in the language of the browser', async () => {
    const texts = readTexts('en');
    for (const { code, direction } of SITE_LANGUAGES) {
      const translated = readTexts(code);
      for (const path of PAGES) {
        const response = await open(path, `${code};q=0.9, nl;q=0.1`);
        const page = await response.text();
        const where = `${code} ${path}`;
        assert.equal(response.status, 200, where);
        assert.match(page, new RegExp(`<html lang="${code}" dir="${direction}">`), where);
        assert.equal(response.headers.get('Content-Language'), code, where);
        assert.match(response.headers.get('Vary')!, /\bAccept-Language\b/, where);
        // One address for search engines, whatever the language.
        assert.ok(page.includes(`rel="canonical" href="https://shop.example${path}"`), where);
        assert.doesNotMatch(page, /\{\{|<\/?\d|<!-- (if|end|page|languages)|undefined/, `${where} has an empty place`);
        // Nobody can pay on /checkout before they have signed in.
        if (path !== '/checkout') assert.match(main(page), /Polar/, where);
        assert.doesNotMatch(page, /<script|gemini|openrouter|openai|deepseek|gpt-|flash-lite/i, where);
        const name = Object.entries(texts).find(([, text]) => text === 'Features')![0];
        assert.ok(page.includes(`>${translated[name]}</a>`), `${where} has no translated menu`);
      }
    }
    assert.equal(new Set(await Promise.all(CODES.map(async (code) => main(await (await open('/', code)).text())))).size, CODES.length);
  });

  it('fills in the limits and the prices, before and after the extension is in the store', async () => {
    const stores: Array<[string, Record<string, string>]> = [
      ['', {}],
      ['https://store.example/x', { STORE_URL: 'https://store.example/x' }],
    ];
    for (const [address, extra] of stores) {
      const shop = createApp(readConfig({ ...SETTINGS, ...extra, PLAN_PRICE: '$4.56' }));
      const texts = readTexts('en');
      const soon = Object.entries(texts).find(([, text]) => text.startsWith('Coming soon'))![0];
      for (const code of CODES) {
        const home = await (await shop.request('/', { headers: { 'Accept-Language': code } })).text();
        const pricing = await (await shop.request('/pricing', { headers: { 'Accept-Language': code } })).text();
        for (const plan of SOLD_PLANS) {
          const { name, price } = PLANS[plan];
          for (const page of [home, pricing]) {
            assert.ok(page.includes(name) && page.includes(`$${price}`), `${code} ${name}`);
          }
          assert.match(pricing, new RegExp(`href="/checkout\\?plan=${plan}"`), code);
        }
        for (const page of [home, pricing]) {
          assert.match(page, /\b300\b/, code);
          assert.match(page, /3[.,\s]?000/, code);
        }
        assert.match(pricing, /\$4\.56/, code);
        assert.equal(home.includes('href="https://store.example/x"'), address !== '', code);
        assert.equal(home.includes(readTexts(code)[soon]!), address === '', code);
        const terms = await (await shop.request('/terms', { headers: { 'Accept-Language': code } })).text();
        assert.match(terms, /\$4\.56/, code);
        assert.match(terms, /Ada &#60;Lovelace&#62;/, code);
        assert.match(terms, /mailto:help@shop\.example/, code);
      }
    }
  });

  it('writes numbers like the language does', async () => {
    assert.match(await (await open('/pricing', 'de')).text(), /3\.000 Videos im Monat/);
    assert.match(await (await open('/pricing', 'en')).text(), /3,000 videos a month/);
  });

  it('says on translated legal pages that the English version counts', async () => {
    for (const code of CODES) {
      for (const path of PAGES) {
        const page = await (await open(path, code)).text();
        const expected = code !== 'en' && ['/privacy', '/terms', '/refunds'].includes(path);
        assert.equal(page.includes('translation-note'), expected, `${code} ${path}`);
        if (expected) assert.match(main(page), /<a href="\?lang=en" hreflang="en">/, `${code} ${path}`);
      }
    }
    const english = await (await open('/terms?lang=en', 'tr')).text();
    assert.match(english, /<html lang="en"/);
    assert.match(english, /includes up to 3,000 videos/);
  });

  it('lets people pick a language and keeps it on the next pages, without a cookie or a script', async () => {
    const page = await open('/?lang=ja', 'tr');
    const text = await page.text();
    assert.match(text, /<html lang="ja"/);
    assert.equal(page.headers.get('Set-Cookie'), null);
    assert.match(text, /href="\/terms\?lang=ja"/);
    assert.match(text, /href="\/pricing\?lang=ja"/);
    assert.match(text, /href="\/\?lang=ja#features"/);
    assert.match(text, /href="\/assets\/style\.css"/);
    for (const code of CODES) assert.ok(text.includes(`href="?lang=${code}"`), code);
    assert.equal(text.match(/aria-current="true"/g)?.length, 1);
    // A browser language needs no reminder in the links.
    assert.match(await (await open('/', 'ja')).text(), /href="\/terms"/);
    assert.match(await (await open('/terms?lang=nl', 'tr')).text(), /<html lang="tr"[\s\S]*href="\/terms"/);
    // The plan somebody picked stays in the address, next to the language.
    const pricing = await (await open('/pricing?lang=ja')).text();
    assert.match(pricing, /href="\/checkout\?lang=ja&#38;plan=starter"/);
    const checkout = await (await open('/checkout?plan=pro&lang=ja')).text();
    assert.match(checkout, /href="\?plan=pro&#38;lang=tr" lang="tr"/);
  });

  it('keeps the choice when it sends people to the right address', async () => {
    const moved = await app.request('https://old.example/terms?lang=ar');
    assert.equal(moved.headers.get('Location'), 'https://shop.example/terms?lang=ar');
  });
});

describe('texts of the website', () => {
  const english = readTexts('en');
  const marks = (text: string) => (text.match(/<\/?\d+>|\{\{\w+\}\}/g) ?? []).sort();

  it('has a name for every English text, and no names that are left over', () => {
    const known = new Set(Object.values(english));
    const used = new Set(siteTexts());
    assert.deepEqual([...used].filter((text) => !known.has(text)), [], 'add these to site/i18n');
    assert.deepEqual([...known].filter((text) => !used.has(text)), [], 'remove these from site/i18n');
  });

  it('has every text in every language', () => {
    assert.deepEqual(
      readdirSync(new URL('../site/i18n/', import.meta.url)).sort(),
      CODES.map((code) => `${code}.json`).sort(),
    );
    for (const code of TRANSLATED) {
      const texts = readTexts(code);
      assert.deepEqual(Object.keys(texts).sort(), Object.keys(english).sort(), code);
      for (const [name, text] of Object.entries(texts)) {
        assert.ok(text.trim(), `${code} ${name} is empty`);
        assert.deepEqual(marks(text), marks(english[name]!), `${code} ${name} has other links or values`);
        assert.doesNotMatch(text, /"|<(?!\/?\d+>)/, `${code} ${name} would break the page`);
      }
      // A few words are the same in some languages, such as "Contact". Sentences are not.
      const same = Object.keys(texts).filter((name) => texts[name] === english[name]);
      assert.ok(same.every((name) => !english[name]!.includes(' ')), `${code}: ${same.join(', ')}`);
      assert.ok(same.length <= 3, `${code}: ${same.join(', ')}`);
    }
  });

  it('keeps links and layout, and shows a text without a translation in English', () => {
    const words: Record<string, string> = {
      'Read the <1>terms</1> first.': 'Önce <1>koşulları</1> okuyun.',
      Menu: 'Menü',
      One: 'Bir',
    };
    const translate = (text: string) => words[text] ?? text;
    assert.equal(
      translateTemplate(
        '<nav aria-label="Menu"><a href="/1">One</a> <a href="/2">Two</a></nav>\n<p>\n  Read the\n  <a href="/terms">terms</a> first.\n</p><p translate="no">One</p>',
        translate,
      ),
      '<nav aria-label="Menü"><a href="/1">Bir</a> <a href="/2">Two</a></nav>\n<p>\n  Önce <a href="/terms">koşulları</a> okuyun.\n</p><p translate="no">One</p>',
    );
  });
});
