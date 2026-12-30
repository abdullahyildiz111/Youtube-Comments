import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { GoogleSignIn } from '@/entrypoints/popup/SignIn';
import { ACCOUNT_KEY, runAccountAction, type AccountState } from '@/lib/account';
import {
  agreeTo,
  CONSENT_KEY,
  hasAgreed,
  markOpened,
  readAgreements,
  whenOpened,
} from '@/lib/consent';
import { AUTO_SUMMARIZE_KEY, getAutoSummarizeEnabled } from '@/lib/settings';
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

describe('agreements', () => {
  it('are missing at first', async () => {
    expect(await readAgreements()).toEqual({ ai: false, terms: false });
  });

  it('from the former consent screen still count for everything', async () => {
    await store({ [CONSENT_KEY]: FORMER });
    expect(await readAgreements()).toEqual({ ai: true, terms: true });
    await agreeTo('terms');
    expect((await fakeBrowser.storage.local.get(CONSENT_KEY))[CONSENT_KEY]).toEqual(FORMER);
  });

  it('to the AI do not include the terms, but the terms include the AI', async () => {
    await agreeTo('ai');
    expect(await readAgreements()).toEqual({ ai: true, terms: false });
    await agreeTo('terms');
    expect(await readAgreements()).toEqual({ ai: true, terms: true });
    await agreeTo('ai');
    expect(await hasAgreed('terms')).toBe(true);
  });

  it('to an earlier version do not count', async () => {
    await store({ [CONSENT_KEY]: { ...FORMER, version: 1 } });
    expect(await readAgreements()).toEqual({ ai: false, terms: false });
  });
});

describe('the YouTube page', () => {
  const isAwake = async () => {
    let awake = false;
    void whenOpened().then(() => (awake = true));
    await new Promise((resolve) => setTimeout(resolve));
    return () => awake;
  };

  it('is left alone until the popup was opened, and needs no agreement', async () => {
    const awake = await isAwake();
    expect(awake()).toBe(false);
    await markOpened();
    await vi.waitFor(() => expect(awake()).toBe(true));
    expect(await hasAgreed('ai')).toBe(false);
    expect((await isAwake())()).toBe(true);
  });

  it('works right away for people who used the former consent screen', async () => {
    await store({ [CONSENT_KEY]: FORMER });
    expect((await isAwake())()).toBe(true);
  });
});

describe('automatic summaries', () => {
  const account = (plan: 'free' | 'paid') =>
    ({ kind: 'signed-in', token: 't', status: { plan } }) as AccountState;

  it('run only for the paid plan, and only after agreeing', async () => {
    await store({ [AUTO_SUMMARIZE_KEY]: true, [ACCOUNT_KEY]: account('paid') });
    expect(await getAutoSummarizeEnabled()).toBe(false);
    await agreeTo('terms');
    expect(await getAutoSummarizeEnabled()).toBe(true);
    for (const state of [account('free'), { kind: 'signed-out' }]) {
      await store({ [ACCOUNT_KEY]: state });
      expect(await getAutoSummarizeEnabled()).toBe(false);
    }
  });
});

describe('signing in', () => {
  it('contacts nobody before the terms are accepted', async () => {
    const fetch = vi.fn(async () => Response.json({ error: 'Test' }, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(fakeBrowser.identity, 'getRedirectURL').mockReturnValue('https://id.test/');
    await agreeTo('ai');
    expect((await runAccountAction('sign-in')).ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    await agreeTo('terms');
    await runAccountAction('sign-in');
    expect(fetch).toHaveBeenCalledOnce();
  });

  const button = (askToAgree: boolean, language = 'en') =>
    renderToStaticMarkup(
      createElement(UiTextProvider, {
        language,
        children: createElement(GoogleSignIn, {
          busy: false,
          error: null,
          askToAgree,
          onSignIn: () => {},
        }),
      }),
    );

  it('shows an empty checkbox with links, and waits for it', () => {
    const html = button(true);
    expect(html).toMatch(/<input type="checkbox"(?![^>]*checked)/);
    expect(html).toContain('I agree to the <a href="http://api.test/terms"');
    expect(html).toContain('<a href="http://api.test/privacy"');
    expect(html).toMatch(/class="google-button" disabled/);
  });

  it('asks only once', () => {
    const html = button(false);
    expect(html).not.toContain('checkbox');
    expect(html).not.toContain('disabled');
  });
});

describe('the texts to agree to', () => {
  const languages = ['en', ...Object.keys(UI_ACCOUNT)];
  const links = (text: string) => [...text.matchAll(/\]\((.*?)\)/g)].map(([, page]) => page);

  it('exist in every language and link to the policies', () => {
    expect(languages).toHaveLength(20);
    for (const language of languages) {
      const copy = uiText(language);
      expect(links(copy.agreeAi), language).toEqual(['/privacy']);
      expect(links(copy.agreeTerms), language).toEqual(['/terms', '/privacy']);
    }
    for (const key of ['agreeAi', 'agreeTerms', 'signInNote'] as const) {
      expect(new Set(languages.map((language) => uiText(language)[key])).size, key).toBe(20);
    }
  });
});
