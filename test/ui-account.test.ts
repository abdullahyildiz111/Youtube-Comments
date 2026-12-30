import { describe, expect, it } from 'vitest';
import { usageMeters } from '@/entrypoints/popup/AccountMenu';
import type { AccountStatus } from '@/lib/account';
import { UI_ACCOUNT } from '@/lib/ui-account';
import { localizeMessage, uiText } from '@/lib/ui-text';

const languages = ['en', ...Object.keys(UI_ACCOUNT)];

const status = (changes: Partial<AccountStatus>): AccountStatus => ({
  email: 'ada@example.com',
  plan: 'paid',
  used: { summaries: 0, questions: 0 },
  limits: { total: 5_000 },
  resetsAt: '2027-01-01T00:00:00.000Z',
  ...changes,
});

describe('texts about the plan', () => {
  it('take the number of actions from the server in every language', () => {
    expect(languages).toHaveLength(20);
    for (const language of languages) {
      const { upgradeHint, usedActions } = uiText(language);
      expect(upgradeHint, language).toContain('{limit}');
      expect(usedActions, language).toContain('{limit}');
    }
  });
});

describe('the message about the cost limit', () => {
  // What backend/src/app.ts answers with the code COST_LIMIT.
  const message =
    'You have reached the AI cost limit of your plan for this month. It resets next month.';

  it('is shown in the language of the person', () => {
    expect(localizeMessage(message, uiText('en'))).toBe(message);
    expect(localizeMessage(message, uiText('tr'))).toBe(
      'Planınızın bu ayki yapay zeka maliyet sınırına ulaştınız. Sınır gelecek ay sıfırlanır.',
    );
    const shown = languages.map((language) => localizeMessage(message, uiText(language)));
    expect(new Set(shown).size).toBe(languages.length);
  });
});

describe('usage meters', () => {
  it('show one count for the paid plan, written the way the language does', () => {
    const paid = status({ used: { summaries: 1_200, questions: 50 } });
    expect(usageMeters(paid, uiText('en'), 'en')).toEqual([
      { text: '1,250 of 5,000 AI actions used', share: 0.25 },
    ]);
    expect(usageMeters(paid, uiText('tr'), 'tr')[0]!.text).toBe(
      '5.000 yapay zeka işleminden 1.250 tanesi kullanıldı',
    );
  });

  it('show summaries and questions for the free plan', () => {
    const free = status({
      plan: 'free',
      used: { summaries: 3, questions: 1 },
      limits: { summaries: 3, questions: 5 },
    });
    expect(usageMeters(free, uiText('en'), 'en')).toEqual([
      { text: '3 of 3 summaries used', share: 1 },
      { text: '1 of 5 questions used', share: 0.2 },
    ]);
  });
});
