import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AutoToggle } from '@/entrypoints/popup/AutoToggle';
import { VideoCard } from '@/entrypoints/popup/VideoCard';
import type { CommentsSnapshot } from '@/lib/comments';
import { UI_ACCOUNT } from '@/lib/ui-account';
import { uiText, UiTextProvider } from '@/lib/ui-text';

const languages = ['en', ...Object.keys(UI_ACCOUNT)];
const render = (language: string, children: ReactElement) =>
  renderToStaticMarkup(createElement(UiTextProvider, { language, children }));
const plain = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();

describe('the Auto switch', () => {
  const toggle = (language: string, summarizes: boolean, checked = false) =>
    render(language, createElement(AutoToggle, { checked, summarizes, onChange: () => {} }));

  it('can be used without the paid plan, and then only promises to load comments', () => {
    const html = toggle('en', false, true);
    expect(html).toMatch(/<input type="checkbox"[^>]*checked/);
    expect(html).not.toContain('disabled');
    expect(plain(html)).toBe('Auto Load all comments when a video opens, so you can search them');
    expect(plain(toggle('en', true))).toBe('Auto Fetch and summarize comments when a video opens');
  });

  it('ties the explanation to the switch for keyboards and screen readers', () => {
    const html = toggle('en', false);
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`<span id="${id}" role="tooltip"`);
  });

  it('is explained in every language', () => {
    expect(languages).toHaveLength(20);
    for (const key of ['autoTitle', 'autoLoadTitle'] as const) {
      expect(new Set(languages.map((language) => uiText(language)[key])).size, key).toBe(20);
    }
    for (const language of languages) {
      const { autoLabel, autoLoadTitle, aiSummary } = uiText(language);
      expect(plain(toggle(language, false)), language).toBe(`${autoLabel} ${autoLoadTitle}`);
      expect(autoLoadTitle, language).not.toContain(aiSummary);
    }
  });
});

describe('the number of comments', () => {
  const snapshot = (changes: Partial<CommentsSnapshot> = {}) =>
    ({
      videoId: 'CB_v935laSk',
      videoTitle: 'Video',
      channelName: '',
      status: 'ready',
      totalCommentsLabel: '3.630 Yorum',
      comments: [],
      capturedCount: 3_630,
      filteredCount: 1_328,
      fetchedAll: true,
      loadAllCount: null,
      ...changes,
    }) as unknown as CommentsSnapshot;
  const counts = (language: string, changes?: Partial<CommentsSnapshot>) =>
    plain(render(language, createElement(VideoCard, { snapshot: snapshot(changes) })).split('video-counts">')[1]!);

  it('is everything that was fetched, without the hidden ones or a second number', () => {
    expect(counts('tr')).toBe('3.630 yüklendi');
    for (const language of languages) {
      const text = counts(language);
      expect(text.match(/\p{Nd}[\p{Nd}.,\s٬]*/gu), `${language}: ${text}`).toHaveLength(1);
      expect(text, language).not.toContain('/');
    }
  });

  it('goes up while comments load', () => {
    expect(counts('en', { status: 'loading-all', loadAllCount: 812, fetchedAll: false })).toBe(
      '812 loaded Loading all comments',
    );
  });
});
