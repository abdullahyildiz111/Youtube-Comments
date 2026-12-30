import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountPopover } from '@/entrypoints/popup/AccountMenu';
import App from '@/entrypoints/popup/App';
import { AutoToggle } from '@/entrypoints/popup/AutoToggle';
import { ThemeToggle } from '@/entrypoints/popup/ThemeToggle';
import type { Theme } from '@/entrypoints/popup/theme';
import type { AccountState } from '@/lib/account';
import { UI_ACCOUNT } from '@/lib/ui-account';
import { uiText, UiTextProvider } from '@/lib/ui-text';

const languages = ['en', ...Object.keys(UI_ACCOUNT)];
const render = (language: string, children: ReactElement) =>
  renderToStaticMarkup(createElement(UiTextProvider, { language, children }));
const switches = (html: string) => html.match(/<input[^>]*role="switch"[^>]*>/g) ?? [];

const member = (plan: 'free' | 'paid'): AccountState => ({
  kind: 'signed-in',
  token: 't',
  status: {
    email: 'ada@example.com',
    plan,
    used: { summaries: 0, questions: 0 },
    limits: plan === 'paid' ? { total: 5_000 } : { summaries: 3, questions: 5 },
    resetsAt: '2027-01-01T00:00:00.000Z',
    billing: plan === 'paid' ? 'manage' : 'buy',
  },
});

const popover = (language: string, account: AccountState | undefined, theme: Theme = 'light') =>
  render(
    language,
    createElement(
      AccountPopover,
      { account, busy: false, error: null, onAction: () => {}, children: null },
      createElement(AutoToggle, { checked: false, summarizes: false, onChange: () => {} }),
      createElement(ThemeToggle, { theme, onChange: () => {} }),
    ),
  );

afterEach(() => vi.unstubAllGlobals());

describe('the account menu', () => {
  it.each<[string, AccountState | undefined]>([
    ['before the server has answered', undefined],
    ['without accounts on the server', { kind: 'off' }],
    ['signed out', { kind: 'signed-out' }],
    ['on the free plan', member('free')],
    ['on the paid plan', member('paid')],
  ])('has both switches, ready to use, %s', (_, account) => {
    const found = switches(popover('en', account));
    expect(found).toHaveLength(2);
    for (const input of found) expect(input).not.toContain('disabled');
  });

  it('offers the sign-in only to people who are signed out', () => {
    const { signInWithGoogle } = uiText('en');
    expect(popover('en', { kind: 'signed-out' })).toContain(signInWithGoogle);
    for (const account of [undefined, { kind: 'off' } as const, member('free')]) {
      expect(popover('en', account)).not.toContain(signInWithGoogle);
    }
  });

  it('links nowhere', () => {
    for (const account of [undefined, { kind: 'signed-out' } as const, member('paid')]) {
      expect(popover('tr', account)).not.toContain('<a ');
    }
  });

  it('names the dark mode switch in every language, and shows which theme is on', () => {
    expect(languages).toHaveLength(20);
    expect(new Set(languages.map((language) => uiText(language).darkMode)).size).toBe(20);
    for (const language of languages) {
      const html = popover(language, { kind: 'signed-out' }, 'dark');
      expect(html, language).toContain(`<span>${uiText(language).darkMode}</span>`);
      expect(switches(html)[1], language).toContain('checked');
    }
    expect(switches(popover('en', undefined, 'light'))[1]).not.toContain('checked');
  });
});

describe('the header', () => {
  it('has the account button for everyone, and no switch', () => {
    vi.stubGlobal('location', { search: '' });
    vi.stubGlobal('localStorage', { getItem: () => null });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const header = renderToStaticMarkup(createElement(App)).split('</header>')[0]!;
    expect(header).toContain('<h1>Comment Summary</h1>');
    expect(header).toContain('aria-label="Account"');
    expect(switches(header)).toHaveLength(0);
  });
});
