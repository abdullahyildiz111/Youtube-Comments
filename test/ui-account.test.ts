import { describe, expect, it } from 'vitest';
import { planLabel, resetNote, videoCount } from '@/entrypoints/popup/AccountMenu';
import type { AccountStatus } from '@/lib/account';
import { UI_ACCOUNT } from '@/lib/ui-account';
import { localizeMessage, uiText } from '@/lib/ui-text';

const languages = ['en', ...Object.keys(UI_ACCOUNT)];
const en = uiText('en');

const status = (changes: Partial<AccountStatus>): AccountStatus => ({
  email: 'ada@example.com',
  planId: 'pro',
  planName: 'Pro',
  videosUsed: 0,
  videoLimit: 3_000,
  canExport: true,
  plan: 'paid',
  resetsAt: '2100-01-01T00:00:00.000Z',
  ...changes,
});

describe('texts about the plan', () => {
  it('take the numbers from the server in every language', () => {
    expect(languages).toHaveLength(20);
    for (const language of languages) {
      const { videosThisMonth, signInForVideos } = uiText(language);
      expect(videosThisMonth, language).toContain('{used}');
      expect(videosThisMonth, language).toContain('{limit}');
      expect(signInForVideos, language).toContain('{limit}');
    }
  });

  it('show the videos of the month, written the way the language does', () => {
    const pro = status({ videosUsed: 1_250 });
    expect(videoCount(pro, en, 'en')).toBe('1,250 / 3,000 videos this month');
    expect(videoCount(pro, uiText('tr'), 'tr')).toContain('1.250 / 3.000');
    expect(videoCount(status({ videosUsed: 1, videoLimit: 5 }), en, 'en')).toBe(
      '1 / 5 videos this month',
    );
    expect(resetNote(pro, en, 'en')).toBe('Starts again on January 1');
  });

  it.each<[AccountStatus['planId'], string, string]>([
    ['free', 'Free', 'Free plan'],
    ['starter', 'Starter', 'Starter plan'],
    ['pro', 'Pro', 'Pro plan'],
    ['legacy', 'Pro', 'Pro plan'],
    ['unlimited', 'Unlimited', 'Unlimited plan'],
  ])('name the %s plan', (planId, planName, label) => {
    expect(planLabel(status({ planId, planName }), en)).toBe(label);
  });

  it('do not limit questions or actions', () => {
    const { signInForVideos, signInRequired, allVideosUsed, fairUseLimit, upgradeOffer } = en;
    const { videosMonthly, videosThisMonth, exportLocked } = en;
    for (const text of [
      signInForVideos,
      signInRequired,
      allVideosUsed,
      fairUseLimit,
      upgradeOffer,
      videosMonthly,
      videosThisMonth,
      exportLocked,
    ]) {
      expect(text).not.toMatch(/question|action|\$|cost/i);
    }
  });
});

describe('the messages about limits', () => {
  // What backend/src/app.ts answers, and what it answered before January 2027.
  it.each([
    ['You have used all your videos for this month.', en.allVideosUsed],
    ['You have used all your free summaries for this month.', en.allVideosUsed],
    ['You have used all your AI actions for this month.', en.allVideosUsed],
    [
      'You have reached the fair-use limit of your plan for this month. It resets next month.',
      en.fairUseLimit,
    ],
    [
      'You have reached the AI cost limit of your plan for this month. It resets next month.',
      en.fairUseLimit,
    ],
  ])('know "%s"', (message, shown) => {
    expect(localizeMessage(message, en)).toBe(shown);
  });
});
