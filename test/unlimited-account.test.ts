import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AccountPopover, videoCount } from '@/entrypoints/popup/AccountMenu';
import {
  canUpgrade,
  isUsedUp,
  mayAutoSummarize,
  mayExport,
  type AccountState,
  type AccountStatus,
} from '@/lib/account';
import { UI_ACCOUNT } from '@/lib/ui-account';
import { uiText, UiTextProvider } from '@/lib/ui-text';

const status: AccountStatus = {
  email: 'owner@example.com',
  planId: 'unlimited',
  planName: 'Unlimited',
  videosUsed: 9_000,
  videoLimit: null,
  canExport: true,
  plan: 'paid',
  resetsAt: '2100-01-01T00:00:00.000Z',
};
const account: AccountState = { kind: 'signed-in', token: 't', status };

describe('the unlimited account in the extension', () => {
  it('may do everything and never uses up its videos', () => {
    expect(mayAutoSummarize(account)).toBe(true);
    expect(mayExport(account)).toBe(true);
    expect(isUsedUp(account)).toBe(false);
    expect(canUpgrade(account)).toBe(false);
    expect(canUpgrade({ ...account, status: { ...status, billing: 'manage' } })).toBe(false);
    expect(videoCount(status, uiText('en'), 'en')).toBe('9,000 videos this month');
    expect(videoCount({ ...status, videosUsed: 1 }, uiText('en'), 'en')).toBe('1 video this month');
  });

  it.each(['en', ...Object.keys(UI_ACCOUNT)])('shows no limit or upgrade in %s', (language) => {
    const copy = uiText(language);
    expect(copy.unlimitedPlan).toBeTruthy();
    const html = renderToStaticMarkup(
      createElement(UiTextProvider, {
        language,
        children: createElement(AccountPopover, {
          children: null,
          account: { ...account, status: { ...status, billing: 'buy' } },
          signIn: {
            busy: false,
            error: null,
            askToAgree: false,
            agrees: false,
            onAgree: () => {},
            onSignIn: () => {},
          },
          busy: false,
          error: null,
          onAction: () => {},
        }),
      }),
    );
    const escaped = renderToStaticMarkup(createElement('span', null, copy.unlimitedPlan));
    expect(html).toContain(escaped);
    expect(html).not.toContain('class="meter"');
    expect(html).not.toContain('account-upgrade');
    expect(html).not.toMatch(/Infinity|NaN|undefined|null/);
  });
});
