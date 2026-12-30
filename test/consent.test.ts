import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { LinkedText } from '@/entrypoints/popup/LinkedText';
import { GoogleSignIn, type SignInProps } from '@/entrypoints/popup/SignIn';
import { ACCOUNT_KEY, isGuest, runAccountAction, type AccountState } from '@/lib/account';
import {
  acceptTerms,
  agreeToAi,
  CONSENT_KEY,
  hasAcceptedTerms,
  hasAgreedToAi,
  markOpened,
  whenOpened,
} from '@/lib/consent';
import { AUTO_SUMMARIZE_KEY, getAutoMode, setAutoEnabled } from '@/lib/settings';
import { UI_ACCOUNT } from '@/lib/ui-account';
import { uiText, UiTextProvider } from '@/lib/ui-text';

/** What the former consent screen saved. */
const FORMER = { version: 2, at: '2026-12-24T10:00:00.000Z' };
const store = (values: Record<string, unknown>) => fakeBrowser.storage.local.set(values);

beforeEach(() => fakeBrowser.reset());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('accepting the terms', () => {
  it('is kept', async () => {
    expect(await hasAcceptedTerms()).toBe(false);
    await acceptTerms();
    expect(await hasAcceptedTerms()).toBe(true);
  });

  it('is not needed again after the former consent screen', async () => {
    await store({ [CONSENT_KEY]: FORMER });
    expect(await hasAcceptedTerms()).toBe(true);
    await acceptTerms();
    expect((await fakeBrowser.storage.local.get(CONSENT_KEY))[CONSENT_KEY]).toEqual(FORMER);
  });

  it('is needed for an earlier version, and after only asking for a summary', async () => {
    for (const record of [{ ...FORMER, version: 1 }, { ...FORMER, to: 'ai' }]) {
      await store({ [CONSENT_KEY]: record });
      expect(await hasAcceptedTerms()).toBe(false);
    }
    await acceptTerms();
    expect(await hasAcceptedTerms()).toBe(true);
  });
});

describe('a guest who agrees to a summary', () => {
  const languages = ['en', ...Object.keys(UI_ACCOUNT)];

  it('is asked once, and still accepts the terms when signing in', async () => {
    expect(await hasAgreedToAi()).toBe(false);
    await agreeToAi();
    expect(await hasAgreedToAi()).toBe(true);
    expect(await hasAcceptedTerms()).toBe(false);
  });

  it('is not asked after accepting the terms, and nothing more is stored', async () => {
    await acceptTerms();
    expect(await hasAgreedToAi()).toBe(true);
    const before = await fakeBrowser.storage.local.get();
    await agreeToAi();
    expect(await fakeBrowser.storage.local.get()).toEqual(before);
  });

  it('is anyone who is not signed in, but not on a server without accounts', () => {
    expect(isGuest(undefined)).toBe(true);
    expect(isGuest({ kind: 'signed-out' })).toBe(true);
    expect(isGuest({ kind: 'off' })).toBe(false);
    expect(isGuest({ kind: 'signed-in', token: 't' } as AccountState)).toBe(false);
  });

  it('reads in every language what is sent, with both links, and a button that says yes', () => {
    expect(languages).toHaveLength(20);
    for (const key of ['guestData', 'agreeAndSummarize'] as const) {
      expect(new Set(languages.map((language) => uiText(language)[key])).size, key).toBe(20);
    }
    for (const language of languages) {
      const { guestData, agreeAndSummarize, summarizeAll } = uiText(language);
      const html = renderToStaticMarkup(createElement(LinkedText, { text: guestData }));
      const links = [...html.matchAll(/<a href="([^"]*)" target="_blank"/g)].map(([, url]) => url);
      expect(links, language).toEqual(['http://api.test/terms', 'http://api.test/privacy']);
      const shown = html.replace(/<[^>]*>/g, '');
      expect(shown, language).toMatch(/AI|IA|KI|ИИ|ШІ|yapay zeka|اصطناعي|مصنوعی/);
      expect(shown.length, language).toBeLessThanOrEqual(190);
      expect(agreeAndSummarize, language).not.toBe(summarizeAll);
      expect(agreeAndSummarize.length, language).toBeLessThanOrEqual(32);
    }
  });
});

describe('the YouTube page', () => {
  const isAwake = async () => {
    let awake = false;
    void whenOpened().then(() => (awake = true));
    await new Promise((resolve) => setTimeout(resolve));
    return () => awake;
  };

  it('is left alone until the popup was opened, and then needs no agreement', async () => {
    const awake = await isAwake();
    expect(awake()).toBe(false);
    await markOpened();
    await vi.waitFor(() => expect(awake()).toBe(true));
    expect((await isAwake())()).toBe(true);
    expect(await hasAcceptedTerms()).toBe(false);
  });

  it('works right away for people who used the former consent screen', async () => {
    await store({ [CONSENT_KEY]: FORMER });
    expect((await isAwake())()).toBe(true);
  });
});

describe('Auto', () => {
  const account = (plan: 'free' | 'paid') =>
    ({ kind: 'signed-in', token: 't', status: { plan } }) as AccountState;

  it.each([
    ['by default', undefined],
    ['when switched on', true],
  ])('loads the comments for everyone %s, and summarizes with the paid plan only', async (_, value) => {
    if (value !== undefined) await store({ [AUTO_SUMMARIZE_KEY]: value });
    // Nobody has asked the server about the account yet.
    expect(await getAutoMode()).toEqual({ load: true, summarize: false });
    for (const state of [account('free'), { kind: 'signed-out' }]) {
      await store({ [ACCOUNT_KEY]: state });
      expect(await getAutoMode()).toEqual({ load: true, summarize: false });
    }
    for (const state of [account('paid'), { kind: 'off' }]) {
      await store({ [ACCOUNT_KEY]: state });
      expect(await getAutoMode()).toEqual({ load: true, summarize: true });
    }
    // Reading the default does not store it.
    expect(await fakeBrowser.storage.local.get(AUTO_SUMMARIZE_KEY)).toEqual(
      value === undefined ? {} : { [AUTO_SUMMARIZE_KEY]: value },
    );
  });

  it('does nothing once it is switched off, on any plan', async () => {
    await setAutoEnabled(false);
    for (const state of [undefined, { kind: 'off' }, { kind: 'signed-out' }, account('free'), account('paid')]) {
      if (state) await store({ [ACCOUNT_KEY]: state });
      expect(await getAutoMode()).toEqual({ load: false, summarize: false });
    }
  });
});

describe('signing in', () => {
  const status = {
    email: 'ada@example.com',
    plan: 'free',
    used: { summaries: 0, questions: 0 },
    limits: { summaries: 3, questions: 5 },
    resetsAt: '2027-01-01T00:00:00.000Z',
  };

  it('contacts nobody before the terms are accepted', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const window = vi.spyOn(fakeBrowser.identity, 'launchWebAuthFlow');
    expect((await runAccountAction('sign-in')).ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(window).not.toHaveBeenCalled();
  });

  it.each([
    ['now', undefined],
    ['on the former consent screen', FORMER],
  ])('works for people who accepted the terms %s', async (_, former) => {
    if (former) await store({ [CONSENT_KEY]: former });
    else await acceptTerms();
    vi.spyOn(fakeBrowser.identity, 'getRedirectURL').mockReturnValue('https://id.test/');
    const window = vi
      .spyOn(fakeBrowser.identity, 'launchWebAuthFlow')
      .mockResolvedValue('https://id.test/?code=c&state=s' as never);
    const fetch = vi.fn(async (url: string | URL | Request, _init?: RequestInit) =>
      Response.json(
        String(url).endsWith('/auth/start')
          ? { url: 'https://accounts.test/', state: 's', codeVerifier: 'v' }
          : { token: 't', account: status },
      ),
    );
    vi.stubGlobal('fetch', fetch);

    expect(await runAccountAction('sign-in')).toEqual({ ok: true });
    expect(window).toHaveBeenCalledOnce();
    expect(fetch.mock.calls.map(([url, init]) => [url, JSON.parse(String(init?.body))])).toEqual([
      ['http://api.test/auth/start', { redirectUrl: 'https://id.test/' }],
      [
        'http://api.test/auth/finish',
        { redirectUrl: 'https://id.test/', code: 'c', codeVerifier: 'v' },
      ],
    ]);
    expect((await fakeBrowser.storage.local.get(ACCOUNT_KEY))[ACCOUNT_KEY]).toEqual({
      kind: 'signed-in',
      token: 't',
      status,
    });
  });
});

describe('the sign-in button', () => {
  const languages = ['en', ...Object.keys(UI_ACCOUNT)];
  const button = (props: Partial<SignInProps>, language = 'en') =>
    renderToStaticMarkup(
      createElement(UiTextProvider, {
        language,
        children: createElement(GoogleSignIn, {
          busy: false,
          error: null,
          askToAgree: true,
          agrees: false,
          onAgree: () => {},
          onSignIn: () => {},
          ...props,
        }),
      }),
    );

  it('waits for the checkbox below it', () => {
    const empty = button({});
    expect(empty).toMatch(/^<button type="button" class="google-button" disabled/);
    expect(empty).toMatch(
      /<\/button><label class="sign-in-terms"><input type="checkbox"(?![^>]*checked)/,
    );
    const ticked = button({ agrees: true });
    expect(ticked).toMatch(/^<button type="button" class="google-button">/);
    expect(ticked).toMatch(/<input type="checkbox"[^>]*checked/);
    expect(button({ agrees: true, busy: true })).toMatch(/class="google-button" disabled/);
  });

  it('asks only once', () => {
    const html = button({ askToAgree: false });
    expect(html).toMatch(/^<button type="button" class="google-button">/);
    expect(html).not.toContain('checkbox');
    expect(html).not.toContain('<a ');
  });

  it('has one short row with both links in every language, and no other text', () => {
    expect(languages).toHaveLength(20);
    expect(new Set(languages.map((language) => uiText(language).agreeTerms)).size).toBe(20);
    for (const language of languages) {
      const html = button({}, language);
      const links = [...html.matchAll(/<a href="([^"]*)" target="_blank"/g)].map(([, url]) => url);
      expect(links, language).toEqual(['http://api.test/terms', 'http://api.test/privacy']);
      const row = uiText(language).agreeTerms.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
      expect(row.length, language).toBeLessThanOrEqual(52);
      expect(html.replace(/<[^>]*>/g, ''), language).toBe(uiText(language).signInWithGoogle + row);
    }
  });
});
