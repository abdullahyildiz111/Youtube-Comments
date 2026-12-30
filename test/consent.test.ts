import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { GoogleSignIn } from '@/entrypoints/popup/SignIn';
import { ACCOUNT_KEY, runAccountAction, type AccountState } from '@/lib/account';
import {
  acceptTerms,
  CONSENT_KEY,
  hasAcceptedTerms,
  markOpened,
  whenOpened,
} from '@/lib/consent';
import { AUTO_SUMMARIZE_KEY, getAutoMode } from '@/lib/settings';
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
    expect(await hasAcceptedTerms()).toBe(false);
    expect((await isAwake())()).toBe(true);
  });

  it('works right away for people who used the former consent screen', async () => {
    await store({ [CONSENT_KEY]: FORMER });
    expect((await isAwake())()).toBe(true);
  });
});

describe('Auto', () => {
  const account = (plan: 'free' | 'paid') =>
    ({ kind: 'signed-in', token: 't', status: { plan } }) as AccountState;

  it('loads the comments for everyone, and summarizes with the paid plan only', async () => {
    await store({ [AUTO_SUMMARIZE_KEY]: true });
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
  });

  it('does nothing until it is switched on', async () => {
    await store({ [ACCOUNT_KEY]: account('paid') });
    expect(await getAutoMode()).toEqual({ load: false, summarize: false });
  });
});

describe('signing in', () => {
  it('contacts nobody before the terms are accepted', async () => {
    const fetch = vi.fn(async () => Response.json({ error: 'Test' }, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(fakeBrowser.identity, 'getRedirectURL').mockReturnValue('https://id.test/');
    expect((await runAccountAction('sign-in')).ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    await acceptTerms();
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

describe('the texts at the sign-in', () => {
  const languages = ['en', ...Object.keys(UI_ACCOUNT)];
  const links = (text: string) => [...text.matchAll(/\]\((.*?)\)/g)].map(([, page]) => page);

  it('exist in every language and link to the policies', () => {
    expect(languages).toHaveLength(20);
    for (const language of languages) {
      expect(links(uiText(language).agreeTerms), language).toEqual(['/terms', '/privacy']);
    }
    for (const key of ['agreeTerms', 'signInNote'] as const) {
      expect(new Set(languages.map((language) => uiText(language)[key])).size, key).toBe(20);
    }
  });
});
