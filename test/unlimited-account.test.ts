import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AccountPopover, usageMeters } from '@/entrypoints/popup/AccountMenu';
import {
  isUsedUp,
  mayAutoSummarize,
  needsUpgrade,
  type AccountState,
  type AccountStatus,
} from '@/lib/account';
import { UI_ACCOUNT } from '@/lib/ui-account';
import { uiText, UiTextProvider } from '@/lib/ui-text';

const status: AccountStatus = {
  email: 'owner@example.com',
  plan: 'paid',
  used: { summaries: 9_000, questions: 9_000 },
  limits: {},
  resetsAt: '2027-01-01T00:00:00.000Z',
  unlimited: true,
};
const account: AccountState = { kind: 'signed-in', token: 't', status };

describe('the unlimited account in the extension', () => {
  it('is paid and never uses up its allowance', () => {
    expect(mayAutoSummarize(account)).toBe(true);
    expect(isUsedUp(account, 'summaries')).toBe(false);
    expect(isUsedUp(account, 'questions')).toBe(false);
    expect(needsUpgrade(account, 'summaries')).toBe(false);
    expect(usageMeters(status, uiText('en'), 'en')).toEqual([]);
  });

  it.each(['en', ...Object.keys(UI_ACCOUNT)])('shows no counters or upgrade in %s', (language) => {
    const copy = uiText(language);
    expect(copy.unlimitedPlan).toBeTruthy();
    const html = renderToStaticMarkup(
      createElement(
        UiTextProvider,
        { language, children:
        createElement(
          AccountPopover,
          {
            children: null,
            account: { ...account, status: { ...status, billing: 'buy' } },
            signIn: { busy: false, error: null, askToAgree: false, agrees: false, onAgree: () => {}, onSignIn: () => {} },
            busy: false,
            error: null,
            onAction: () => {},
          },
        ) },
      ),
    );
    const escaped = renderToStaticMarkup(createElement('span', null, copy.unlimitedPlan));
    expect(html).toContain(escaped);
    expect(html).not.toContain('account-usage');
    expect(html).not.toContain('account-upgrade');
    expect(html).not.toMatch(/Infinity|NaN|undefined|null/);
  });
});
