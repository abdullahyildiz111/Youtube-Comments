import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { GoogleSignIn } from '@/entrypoints/popup/SignIn';
import { ACCOUNT_KEY, runAccountAction, type AccountState } from '@/lib/account';
import { CONSENT_KEY, markOpened, whenOpened } from '@/lib/consent';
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

describe('the YouTube page', () => {
  const isAwake = async () => {
    let awake = false;
    void whenOpened().then(() => (awake = true));
    await new Promise((resolve) => setTimeout(resolve));
    return () => awake;
  };

  it('is left alone until the popup was opened', async () => {
    const awake = await isAwake();
    expect(awake()).toBe(false);
    await markOpened();
    await vi.waitFor(() => expect(awake()).toBe(true));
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
  const status = {
    email: 'ada@example.com',
    plan: 'free',
    used: { summaries: 0, questions: 0 },
    limits: { summaries: 3, questions: 5 },
    resetsAt: '2027-01-01T00:00:00.000Z',
  };

  it('works from the first click, with nothing accepted before', async () => {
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
    expect(await fakeBrowser.storage.local.get(null)).toEqual({
      [ACCOUNT_KEY]: { kind: 'signed-in', token: 't', status },
    });
  });

  it('shows only the button, ready to click, in every language', () => {
    const languages = ['en', ...Object.keys(UI_ACCOUNT)];
    expect(languages).toHaveLength(20);
    for (const language of languages) {
      const html = renderToStaticMarkup(
        createElement(UiTextProvider, {
          language,
          children: createElement(GoogleSignIn, { busy: false, error: null, onSignIn: () => {} }),
        }),
      );
      expect(html, language).toMatch(/^<button type="button" class="google-button">/);
      expect(html.replace(/<[^>]*>/g, ''), language).toBe(uiText(language).signInWithGoogle);
    }
  });
});
