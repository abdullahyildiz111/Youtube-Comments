import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ExportTools } from '@/entrypoints/popup/App';
import {
  ACCOUNT_KEY,
  canUpgrade,
  isUsedUp,
  mayAutoSummarize,
  mayExport,
  readAccount,
  readStatus,
  refreshAccount,
  runAccountAction,
  type AccountState,
  type AccountStatus,
} from '@/lib/account';
import { wasSummarizedThisMonth, type SavedSummary } from '@/lib/summary-cache';
import { uiText, UiTextProvider } from '@/lib/ui-text';

const status = (changes: Partial<AccountStatus> = {}): AccountStatus => ({
  email: 'ada@example.com',
  planId: 'free',
  planName: 'Free',
  videosUsed: 0,
  videoLimit: 5,
  canExport: false,
  plan: 'free',
  resetsAt: '2100-01-01T00:00:00.000Z',
  billing: 'buy',
  ...changes,
});
const PLANS: Record<AccountStatus['planId'], AccountStatus> = {
  free: status(),
  starter: status({ planId: 'starter', videoLimit: 300, plan: 'paid', billing: 'manage' }),
  pro: status({ planId: 'pro', videoLimit: 3_000, canExport: true, plan: 'paid', billing: 'manage' }),
  legacy: status({ planId: 'legacy', videoLimit: 3_000, canExport: true, plan: 'paid', billing: 'manage' }),
  unlimited: status({ planId: 'unlimited', videoLimit: null, canExport: true, plan: 'paid', billing: 'manage' }),
};
const signedIn = (account: AccountStatus): AccountState => ({
  kind: 'signed-in',
  token: 't',
  status: account,
});
const store = (account: unknown) => fakeBrowser.storage.local.set({ [ACCOUNT_KEY]: account });

beforeEach(() => fakeBrowser.reset());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('exporting comments', () => {
  it('is part of Pro, Unlimited and the earlier paid plan', () => {
    const allowed = Object.entries(PLANS)
      .filter(([, plan]) => mayExport(signedIn(plan)))
      .map(([id]) => id);
    expect(allowed).toEqual(['pro', 'legacy', 'unlimited']);
  });

  it('needs an account, except on a server without accounts', () => {
    expect(mayExport(undefined)).toBe(false);
    expect(mayExport({ kind: 'signed-out' })).toBe(false);
    expect(mayExport({ kind: 'off' })).toBe(true);
  });

  const tools = (allowed: boolean, disabled = false) =>
    renderToStaticMarkup(
      createElement(UiTextProvider, {
        language: 'en',
        children: createElement(ExportTools, {
          allowed,
          disabled,
          running: null,
          planAction: 'Upgrade',
          onExport: () => {},
          onPlans: () => {},
        }),
      }),
    );

  it('says so on the locked buttons, which still answer a click', () => {
    const { exportLocked, exportCsvTitle } = uiText('en');
    const locked = tools(false, true);
    expect(locked.split(`title="${exportLocked}"`)).toHaveLength(3);
    expect(locked).not.toContain('disabled');
    expect(locked).not.toContain(exportCsvTitle);

    const open = tools(true);
    expect(open).toContain(exportCsvTitle);
    expect(open).not.toContain(exportLocked);
    expect(tools(true, true)).toContain('disabled');
  });
});

describe('the videos of the month', () => {
  it('are used up at the limit, until the month is over', () => {
    const full = signedIn(status({ videosUsed: 5, resetsAt: '2027-02-01T00:00:00.000Z' }));
    expect(isUsedUp(signedIn(status({ videosUsed: 4 })))).toBe(false);
    expect(isUsedUp(full, Date.parse('2027-01-31T23:59:59Z'))).toBe(true);
    expect(isUsedUp(full, Date.parse('2027-02-01T00:00:00Z'))).toBe(false);
    expect(isUsedUp({ kind: 'signed-out' })).toBe(false);
  });

  it('stop the automatic summaries when none are left', () => {
    expect(mayAutoSummarize(signedIn(PLANS.free))).toBe(false);
    expect(mayAutoSummarize(signedIn(PLANS.starter))).toBe(true);
    expect(mayAutoSummarize(signedIn({ ...PLANS.starter, videosUsed: 300 }))).toBe(false);
    expect(mayAutoSummarize(signedIn({ ...PLANS.unlimited, videosUsed: 90_000 }))).toBe(true);
  });

  it('count a video once, in whatever language it was summarized', () => {
    const summary: SavedSummary = {
      videoId: 'abcdefghijk',
      text: 'Text',
      commentCount: 1,
      language: 'tr',
      generatedAt: '2027-01-31T23:00:00.000Z',
    };
    const cache = { 'abcdefghijk:tr': summary };
    const january = Date.parse('2027-01-31T23:30:00Z');
    expect(wasSummarizedThisMonth(cache, 'abcdefghijk', january)).toBe(true);
    expect(wasSummarizedThisMonth(cache, 'bbbbbbbbbbb', january)).toBe(false);
    expect(wasSummarizedThisMonth(cache, 'abcdefghijk', Date.parse('2027-02-01T00:30:00Z'))).toBe(
      false,
    );
  });
});

describe('a bigger plan', () => {
  it('is offered while there is one, and plans are for sale', () => {
    expect(canUpgrade(signedIn(PLANS.free))).toBe(true);
    expect(canUpgrade(signedIn(PLANS.pro))).toBe(true);
    expect(canUpgrade(signedIn(PLANS.unlimited))).toBe(false);
    expect(canUpgrade(signedIn({ ...PLANS.free, billing: undefined }))).toBe(false);
    expect(canUpgrade({ kind: 'signed-out' })).toBe(false);
  });
});

describe('an account status from before the plans', () => {
  const earlier = {
    email: 'ada@example.com',
    plan: 'free',
    used: { summaries: 3, questions: 5 },
    limits: { summaries: 3, questions: 5 },
    resetsAt: '2100-01-01T00:00:00.000Z',
  };

  it.each([
    ['free', {}, { planId: 'free', videosUsed: 3, videoLimit: 5, canExport: false }],
    ['paid', { plan: 'paid' }, { planId: 'legacy', planName: 'Pro', videoLimit: 3_000, canExport: true }],
    ['unlimited', { plan: 'paid', unlimited: true }, { planId: 'unlimited', videoLimit: null, canExport: true }],
  ])('is understood for the %s plan', async (_, changes, expected) => {
    const old = { ...earlier, ...changes } as unknown as AccountStatus;
    expect(readStatus(old)).toMatchObject(expected);
    await store({ kind: 'signed-in', token: 't', status: old });
    expect(await readAccount()).toMatchObject({ status: expected });
  });

  it('is replaced by what the server says', async () => {
    await store({ kind: 'signed-in', token: 't', status: earlier });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ token: 'u', account: PLANS.pro })));
    await refreshAccount();
    expect(await readAccount()).toEqual({ kind: 'signed-in', token: 'u', status: PLANS.pro });
  });
});

describe('the button to the plans', () => {
  const opened = () => vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never);

  it('opens the page where people choose one for their account', async () => {
    await store(signedIn(PLANS.free));
    const create = opened();
    const url = 'https://site.test/checkout?ticket=abc';
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ url }));
    vi.stubGlobal('fetch', fetch);

    expect(await runAccountAction('plans')).toEqual({ ok: true });
    expect(create).toHaveBeenCalledExactlyOnceWith({ url });
    expect(fetch.mock.calls[0]![0]).toBe('http://api.test/billing/checkout');
    expect(new Headers(fetch.mock.calls[0]![1]?.headers).get('Authorization')).toBe('Bearer t');
  });

  it('opens the public page for everyone else', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const account of [{ kind: 'signed-out' }, signedIn({ ...PLANS.free, billing: undefined })]) {
      await store(account);
      const create = opened();
      expect(await runAccountAction('plans')).toEqual({ ok: true });
      expect(create).toHaveBeenCalledExactlyOnceWith({ url: 'http://api.test/pricing' });
      create.mockRestore();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('opens the public page when the server cannot help', async () => {
    await store(signedIn(PLANS.free));
    const create = opened();
    for (const answer of [
      Response.json({ error: 'Not found.' }, { status: 404 }),
      Response.json({ url: 'javascript:alert(1)' }),
    ]) {
      vi.stubGlobal('fetch', vi.fn(async () => answer));
      expect(await runAccountAction('plans')).toEqual({ ok: true });
      expect(create).toHaveBeenLastCalledWith({ url: 'http://api.test/pricing' });
    }
  });
});
