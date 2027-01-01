import { readdirSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import App from '@/entrypoints/popup/App';
import { commentsToCsv } from '@/lib/export-comments';
import { getReplyLanguage, setReplyLanguage } from '@/lib/settings';
import { getUiLanguage, matchUiLanguage } from '@/lib/ui-language';
import { localizeMessage, textDirection, uiText, UI_LANGUAGES, type UiCopy } from '@/lib/ui-text';

/** What the extension and the website promise. The popup has a few more. */
const TARGETS = [
  'en', 'tr', 'es', 'pt-BR', 'fr', 'de', 'it', 'ru', 'ar', 'hi', 'id', 'ja', 'ko', 'zh-CN', 'vi',
];
const browserIn = (language: string) =>
  vi.spyOn(fakeBrowser.i18n, 'getUILanguage').mockReturnValue(language);

beforeEach(() => {
  fakeBrowser.reset();
  vi.stubGlobal('location', new URL('chrome-extension://test/popup.html'));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the language of the interface', () => {
  it('is the one of the browser, with its region', () => {
    const expected: Record<string, string> = {
      en: 'en', 'en-GB': 'en-GB', tr: 'tr', 'tr-TR': 'tr-TR', 'es-419': 'es-419', 'fr-CA': 'fr-CA',
      'pt-BR': 'pt-BR', pt: 'pt-BR', 'pt-PT': 'pt-PT', pt_BR: 'pt-BR', zh: 'zh-CN', 'zh-TW': 'zh-CN',
      'zh-Hans-SG': 'zh-CN', ar: 'ar-u-nu-latn', 'ar-EG': 'ar-EG-u-nu-latn', in: 'id', iw: 'he',
    };
    for (const [tag, language] of Object.entries(expected)) {
      browserIn(tag);
      expect(getUiLanguage(), tag).toBe(language);
    }
  });

  it('is English for a language that is not translated', () => {
    for (const tag of ['sv', 'fil-PH', '', 'not a language', undefined]) {
      expect(matchUiLanguage(tag), String(tag)).toBe('en');
    }
  });

  it('comes from the page if the extension cannot tell', () => {
    vi.spyOn(fakeBrowser.i18n, 'getUILanguage').mockImplementation(() => {
      throw new Error('not here');
    });
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('ko-KR');
    expect(getUiLanguage()).toBe('ko-KR');
  });

  it('does not follow the language that summaries are written in', async () => {
    browserIn('tr');
    await setReplyLanguage('ja');
    expect(await getReplyLanguage()).toBe('ja');
    const html = renderToStaticMarkup(createElement(App));
    expect(html).toContain('lang="tr" dir="ltr"');
    expect(html).toContain(uiText('tr').connectingToPage);
    expect(html).not.toContain(uiText('ja').connectingToPage);
    // Opening the popup leaves the choice alone.
    expect(await getReplyLanguage()).toBe('ja');
  });

  it('still decides which language summaries start with', async () => {
    browserIn('tr-TR');
    expect(await getReplyLanguage()).toBe('tr');
    browserIn('de');
    expect(await getReplyLanguage()).toBe('tr');
  });

  it('reads from right to left in Arabic', () => {
    browserIn('ar-EG');
    const html = renderToStaticMarkup(createElement(App));
    expect(html).toContain('lang="ar-EG-u-nu-latn" dir="rtl"');
    expect(html).toContain(uiText('ar').connectingToPage);
    for (const language of TARGETS) {
      expect(textDirection(language), language).toBe(language === 'ar' ? 'rtl' : 'ltr');
    }
  });

  it('has its own texts for Brazil and Portugal', () => {
    expect(uiText('pt-BR').signInWithGoogle).toBe('Fazer login com o Google');
    expect(uiText('pt-PT').signInWithGoogle).toBe('Iniciar sessão com o Google');
  });
});

describe('the texts', () => {
  const english = uiText('en');
  const keys = Object.keys(english) as Array<keyof UiCopy>;
  const marks = (text: string) => (text.match(/\{\w+\}|\]\(\/\w+\)/g) ?? []).sort();
  // Words that some languages took from English, or write the same.
  const MAY_BE_ENGLISH: Array<keyof UiCopy> = [
    'autoLabel', 'sortTop', 'upgrade', 'account', 'exportText', 'exportLikes', 'exportLikeCount', 'exportSpamFilter',
  ];

  it('are all there in every language', () => {
    expect(keys.length).toBeGreaterThan(150);
    for (const language of new Set([...TARGETS, ...UI_LANGUAGES, 'pt-PT'])) {
      const copy = uiText(language);
      expect(Object.keys(copy).sort(), language).toEqual([...keys].sort());
      for (const key of keys) {
        expect(copy[key].trim(), `${language} ${key}`).not.toBe('');
        expect(marks(copy[key]), `${language} ${key}`).toEqual(marks(english[key]));
      }
      if (language === 'en') continue;
      const untranslated = keys.filter((key) => copy[key] === english[key] && !MAY_BE_ENGLISH.includes(key));
      expect(untranslated, language).toEqual([]);
    }
  });

  it('use the letters of the language', () => {
    const letters: Record<string, RegExp> = {
      ru: /\p{Script=Cyrillic}/u, ar: /\p{Script=Arabic}/u, hi: /\p{Script=Devanagari}/u,
      ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u, ko: /\p{Script=Hangul}/u, 'zh-CN': /\p{Script=Han}/u,
    };
    for (const [language, pattern] of Object.entries(letters)) {
      const copy = uiText(language);
      expect(keys.filter((key) => !pattern.test(copy[key])), language).toEqual([]);
    }
  });

  it('do not name a maker of AI', () => {
    for (const language of [...TARGETS, 'pt-PT']) {
      expect(JSON.stringify(uiText(language)), language).not.toMatch(
        /gemini|openai|openrouter|gpt|claude|anthropic|deepseek|mistral/i,
      );
    }
  });

  it('keep the names of the plans, and are quoted word for word on the website', () => {
    const website = (language: string) =>
      JSON.parse(
        readFileSync(new URL(`../backend/site/i18n/${language}.json`, import.meta.url), 'utf8'),
      ) as Record<string, string>;
    const quotable = Object.entries(website('en'));
    for (const language of TARGETS) {
      const copy = uiText(language);
      expect(copy.exportLocked, language).toMatch(/Pro/);
      expect(copy.unlimitedPlan, language).toMatch(/Unlimited/);
      const texts = website(language);
      for (const key of ['upgrade', 'changePlan', 'manageSubscription'] as const) {
        const quoting = quotable.filter(([, text]) => text.includes(`“${english[key]}”`));
        expect(quoting.length, key).toBeGreaterThan(0);
        for (const [name] of quoting) {
          expect(texts[name], `${language} ${name}`).toMatch(
            new RegExp(`[“„«「‘]\\s?${copy[key]}\\s?[”“»」’]`),
          );
        }
      }
    }
  });

  it('cover the errors of the page and the server', () => {
    const messages = [
      'YouTube returned 403 while loading comments.',
      'YouTube sent an empty answer for a reply thread.',
      'Failed to load comments from YouTube.',
      'YouTube client data is not ready. Refresh the video page.',
      'Could not find YouTube comment data. Refresh the video page, then try again.',
      'YouTube rate-limited comment loading. Wait a minute, then try again.',
      'The AI service returned an error.',
      'The AI service could not create a summary.',
      'The AI service could not answer that question.',
      'Request body is too large.',
    ];
    for (const language of TARGETS.slice(1)) {
      for (const message of messages) {
        expect(localizeMessage(message, uiText(language)), `${language}: ${message}`).not.toBe(message);
      }
    }
    expect(localizeMessage('Something new.', uiText('tr'))).toBe('Something new.');
  });
});

describe('an exported file', () => {
  it('has its headings in the language of the interface, and a name for unknown people', () => {
    const copy = uiText('tr');
    const comment = { id: 'a', author: 'Unknown author', text: 'hi', isPinned: true, publishedAt: '' };
    const rows = [{ depth: 0, comment, replyToAuthor: '' }] as unknown as Parameters<typeof commentsToCsv>[0];
    const meta = {
      videoTitle: 'Video', channelName: 'Ada', pageUrl: 'https://www.youtube.com/watch?v=CB_v935laSk',
      sortLabel: copy.sortTop, spamHidden: true, fetchedAll: true, truncated: false, exportedAt: new Date(),
    };
    const [header, line] = commentsToCsv(rows, meta, copy).split('\r\n');
    expect(header).toBe(
      '\uFEFFVideo başlığı,Video bağlantısı,Kanal,Sıralama,Spam filtresi,Yanıt düzeyi,Yazan,Yanıtlanan kişi,Yayınlanma,Beğeni,Yanıt,Sabitlendi,İçerik üreticisinden kalp,Metin,Yorum bağlantısı',
    );
    expect(line).toContain('Bilinmeyen kullanıcı');
    expect(line).toContain(',Evet,');
    expect(commentsToCsv(rows, meta, uiText('en'))).toMatch(
      /^\uFEFFVideo title,Video URL,Channel,Sort,Spam filter,Depth,Author,In reply to,Published,Likes,Replies,Pinned,Creator heart,Text,Comment URL\r\n/,
    );
  });
});

describe('the store texts', () => {
  const folder = new URL('../public/_locales/', import.meta.url);
  const locales = readdirSync(folder);
  const read = (locale: string) =>
    JSON.parse(readFileSync(new URL(`${locale}/messages.json`, folder), 'utf8')) as Record<
      string,
      { message: string }
    >;

  it('are there for every language and fit in the store', () => {
    expect(locales).toEqual(expect.arrayContaining(TARGETS.map((language) => language.replace('-', '_'))));
    const english = read('en');
    for (const locale of locales) {
      const texts = read(locale);
      expect(Object.keys(texts).sort(), locale).toEqual(['actionTitle', 'description', 'name']);
      expect(texts.name!.message.length, locale).toBeLessThanOrEqual(75);
      expect(texts.name!.message, locale).toMatch(/^Comments AI/);
      expect(texts.description!.message.length, locale).toBeLessThanOrEqual(132);
      expect(texts.actionTitle!.message, locale).toContain('Comments AI');
      if (locale === 'en') continue;
      for (const key of Object.keys(english)) {
        expect(texts[key]!.message, `${locale} ${key}`).not.toBe(english[key]!.message);
      }
    }
  });
});
