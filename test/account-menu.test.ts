import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountPopover } from '@/entrypoints/popup/AccountMenu';
import App from '@/entrypoints/popup/App';
import { AutoToggle } from '@/entrypoints/popup/AutoToggle';
import type { SignInProps } from '@/entrypoints/popup/SignIn';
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
    planId: plan === 'paid' ? 'starter' : 'free',
    planName: plan === 'paid' ? 'Starter' : 'Free',
    videosUsed: 2,
    videoLimit: plan === 'paid' ? 300 : 5,
    canExport: false,
    plan,
    resetsAt: '2100-01-01T00:00:00.000Z',
    billing: plan === 'paid' ? 'manage' : 'buy',
  },
});

const signIn: SignInProps = {
  busy: false,
  error: null,
  askToAgree: true,
  agrees: false,
  onAgree: () => {},
  onSignIn: () => {},
};

const popover = (language: string, account: AccountState | undefined, theme: Theme = 'light') =>
  render(
    language,
    createElement(
      AccountPopover,
      { account, signIn, busy: false, error: null, onAction: () => {}, children: null },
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

  it.each<[string, AccountState]>([
    ['signed out', { kind: 'signed-out' }],
    ['on the free plan', member('free')],
    ['on the paid plan', member('paid')],
  ])('starts with the switches, above the account, %s', (_, account) => {
    const html = popover('en', account);
    expect(html).toMatch(
      /^<div class="popover account-menu"><div class="account-settings"><div class="auto-toggle">/,
    );
    const below = account.kind === 'signed-in' ? 'ada@example.com' : uiText('en').signInTitle;
    expect(html.indexOf(below)).toBeGreaterThan(html.lastIndexOf('role="switch"'));
  });

  it('offers the sign-in only to people who are signed out', () => {
    const { signInWithGoogle } = uiText('en');
    expect(popover('en', { kind: 'signed-out' })).toContain(signInWithGoogle);
    for (const account of [undefined, { kind: 'off' } as const, member('free')]) {
      expect(popover('en', account)).not.toContain(signInWithGoogle);
    }
  });

  it('links to the policies only next to the checkbox of the sign-in', () => {
    const html = popover('tr', { kind: 'signed-out' });
    expect(html.match(/<a /g)).toHaveLength(2);
    expect(html.split('class="sign-in-terms"')[0]).not.toContain('<a ');
    for (const account of [undefined, { kind: 'off' } as const, member('free'), member('paid')]) {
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

describe('the plan in the account menu', () => {
  const text = (account: AccountState) => popover('en', account).replace(/<[^>]*>/g, '\n');

  it('has its name and the videos of this month', () => {
    expect(text(member('free'))).toContain('Free plan');
    expect(text(member('free'))).toContain('2 / 5 videos this month');
    expect(text(member('paid'))).toContain('Starter plan');
    expect(text(member('paid'))).toContain('2 / 300 videos this month');
  });

  it('offers an upgrade on the free plan, and a change of plan on a paid one', () => {
    const free = popover('en', member('free'));
    expect(free).toContain('account-upgrade');
    expect(free).toContain('>Upgrade</button>');
    expect(free).not.toContain('Change plan');
    expect(free).not.toContain('Manage subscription');
    const paid = popover('en', member('paid'));
    expect(paid).not.toContain('account-upgrade');
    expect(paid).toContain('>Change plan</button>');
    expect(paid).toContain('>Manage subscription</button>');
  });

  it('offers nothing while nothing is for sale', () => {
    const account = member('free') as Extract<AccountState, { kind: 'signed-in' }>;
    const { billing: _, ...status } = account.status;
    const html = popover('en', { ...account, status });
    expect(html).toContain('2 / 5 videos this month');
    expect(html).not.toContain('Upgrade');
    expect(html).not.toContain('Change plan');
  });

  it('tells people who are signed out how many videos are free', () => {
    expect(text({ kind: 'signed-out' })).toMatch(/\n5\n+videos summarized every month\n/);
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
