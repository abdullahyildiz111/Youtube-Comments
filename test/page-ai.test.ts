import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { answer, commentsIn, FakeAi, refuse } from '../backend/test/helpers';
import background from '@/entrypoints/background';
import { ACCOUNT_KEY, type AccountState } from '@/lib/account';
import { readVideoChat, saveVideoChat, type ChatMessage } from '@/lib/chat-cache';
import type { AiRun, YouTubeComment } from '@/lib/comments';
import { acceptTerms, agreeToAi } from '@/lib/consent';
import { readNotes } from '@/lib/notes-cache';
import { PageAi } from '@/lib/page-ai';
import { findCachedSummary, readSummaryCache } from '@/lib/summary-cache';

// The page, the background and the server for real. Only YouTube, the browser
// and the AI are made up.
const ai = new FakeAi();
const NOTES = 'MOOD: Good\nTOPIC ~900 positive: The music\nQUOTE 12: Wow';

type Listener = (message: unknown, sender: object, reply: (value: unknown) => void) => unknown;

/** Messages between the page (tab 1) and the background, copied as browsers do. */
function connectMessages() {
  const listeners = new Set<Listener>();
  const deliver = async (message: unknown) => {
    const copy: unknown = JSON.parse(JSON.stringify(message));
    let result: unknown;
    for (const listener of [...listeners]) {
      listener(copy, { tab: { id: 1 }, frameId: 0 }, (value) => (result = value));
    }
    return result;
  };
  vi.spyOn(fakeBrowser.runtime.onMessage, 'addListener').mockImplementation(
    (listener) => void listeners.add(listener as Listener),
  );
  vi.spyOn(fakeBrowser.runtime.onMessage, 'removeListener').mockImplementation(
    (listener) => void listeners.delete(listener as Listener),
  );
  vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation(deliver as never);
  vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation(((_tab: number, message: unknown) =>
    deliver(message)) as never);
  return listeners;
}

const listed = (count: number): YouTubeComment[] =>
  Array.from({ length: count }, (_, index) => ({
    text: `comment-${index} ${'word '.repeat(22).trim()}`,
    isReply: index % 3 !== 0,
    likeCount: index % 5 === 0 ? '1,2 B' : null,
  })) as YouTubeComment[];

let video = { id: 'aaaaaaaaaaa', comments: listed(0) };
let runs: AiRun[][] = [];
let page: PageAi;

beforeAll(() => ai.listen());
afterAll(() => ai.close());
const setAccount = (account: AccountState | undefined) =>
  account
    ? fakeBrowser.storage.local.set({ [ACCOUNT_KEY]: account })
    : fakeBrowser.storage.local.remove(ACCOUNT_KEY);
beforeEach(async () => {
  fakeBrowser.reset();
  // The API below runs without accounts.
  await setAccount({ kind: 'off' });
  connectMessages();
  background.main();
  vi.stubEnv('WXT_SUMMARY_API_URL', `${await ai.startApi({ dailyLimitPerClient: 5 })}/summarize`);
  ai.respond = (prompt) => answer(prompt.includes('<comments>') ? NOTES : 'All in all.');
  runs = [];
  page = new PageAi({
    capture: async () => {
      const { id, comments } = video;
      await Promise.resolve();
      return id === video.id
        ? { videoId: id, videoTitle: 'Test', comments, loadedComments: comments.length }
        : null;
    },
    pageLanguage: () => 'tr-TR',
    onChange: () => runs.push(page.runsFor(video.id).map((run) => ({ ...run }))),
    onSummary: () => {},
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  ai.reset();
});

const cached = async (videoId: string) =>
  findCachedSummary(await readSummaryCache(), videoId, 'en')?.text;

describe('comments of a guest', () => {
  beforeEach(() => {
    video = { id: 'aaaaaaaaaaa', comments: listed(5) };
  });

  it.each([
    ['signed out', { kind: 'signed-out' } as const],
    ['not known to the server yet', undefined],
  ])('stay in the browser until they agreed, while %s', async (_, account) => {
    await setAccount(account);
    const fetch = vi.spyOn(globalThis, 'fetch');
    expect(await page.summarize(video.id, 'en')).toMatchObject({
      ok: false,
      error: 'The comments could not be summarized.',
    });
    expect((await page.answer(video.id, 'Why?', 'en')).ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(ai.prompts).toHaveLength(0);

    await agreeToAi();
    expect((await page.summarize(video.id, 'en')).ok).toBe(true);
    expect(ai.prompts).toHaveLength(1);
  });

  it('can be sent when they accepted the terms at an earlier sign-in', async () => {
    await setAccount({ kind: 'signed-out' });
    await acceptTerms();
    expect((await page.summarize(video.id, 'en')).ok).toBe(true);
  });
});

describe('summaries', () => {
  it('cover all 40,000 comments of a huge thread, with progress', async () => {
    video = { id: 'hugehugehug', comments: listed(40_000) };
    const reply = await page.summarize(video.id, 'en');
    expect(reply.error).toBeUndefined();
    expect(reply.summary).toMatchObject({
      videoId: 'hugehugehug',
      text: 'All in all.',
      commentCount: 40_000,
      usedComments: 40_000,
      loadedComments: 40_000,
    });

    const reading = ai.prompts.filter((prompt) => prompt.includes('<comments>'));
    expect(reading.length).toBeGreaterThan(10);
    const lines = reading.flatMap(commentsIn);
    expect(lines).toHaveLength(40_000);
    expect(new Set(lines.map((line) => /comment-\d+/.exec(line)?.[0])).size).toBe(40_000);
    expect(lines.filter((line) => line.includes('[1200]'))).toHaveLength(8_000);

    const progress = runs.flat().map(({ done, total }) => done / (total || 1));
    expect(progress.length).toBeGreaterThan(reading.length);
    expect(progress).toEqual([...progress].sort((first, second) => first - second));
    // Nothing is shown as running afterwards.
    expect(runs.at(-1)).toEqual([]);
    expect(await cached('hugehugehug')).toBe('All in all.');
    expect(await readNotes('hugehugehug', 40_100, false)).toContain('The music');
    expect(await readNotes('hugehugehug', 50_000, false)).toBeUndefined();
    // They are about spam as well, so they say nothing about the thread without it.
    expect(await readNotes('hugehugehug', 40_000, true)).toBeUndefined();
  }, 30_000);

  it('stay with their video when another one is opened meanwhile', async () => {
    video = { id: 'aaaaaaaaaaa', comments: listed(5) };
    ai.respond = () => async (response, request) => {
      video = { id: 'bbbbbbbbbbb', comments: listed(7) };
      await answer('About A.')(response, request);
    };
    const reply = await page.summarize(video.id, 'en');
    expect(reply.summary?.videoId).toBe('aaaaaaaaaaa');
    expect(await cached('aaaaaaaaaaa')).toBe('About A.');
    expect(await cached('bbbbbbbbbbb')).toBeUndefined();
  });

  it('fail when the video changes before its comments are collected', async () => {
    video = { id: 'aaaaaaaaaaa', comments: listed(5) };
    const asked = page.summarize(video.id, 'en');
    video = { id: 'bbbbbbbbbbb', comments: listed(7) };
    expect((await asked).error).toMatch(/video changed/);
    expect(ai.prompts).toHaveLength(0);
    // Also when the popup did not notice the change before it asked.
    expect((await page.summarize('aaaaaaaaaaa', 'en')).error).toMatch(/video changed/);
    expect(await cached('bbbbbbbbbbb')).toBeUndefined();
  });

  it('are asked for once when the popup and automatic summaries both want one', async () => {
    video = { id: 'aaaaaaaaaaa', comments: listed(5) };
    const [first, second] = await Promise.all([page.summarize(video.id, 'en'), page.summarize(video.id, 'en')]);
    expect(first).toEqual(second);
    expect(ai.prompts).toHaveLength(1);
  });

  it('pass on what the server says went wrong', async () => {
    video = { id: 'aaaaaaaaaaa', comments: listed(5) };
    ai.replies = [refuse(400, '{"error":{"message":"Bad argument"}}')];
    const reply = await page.summarize(video.id, 'en');
    expect(reply.ok).toBe(false);
    expect(reply.error).toMatch(/could not create a summary.*Bad argument/);
    // For a popup that is opened later, until there is another try.
    expect(page.summaryError(video.id)).toEqual({ language: 'en', message: reply.error });
    await page.summarize(video.id, 'en');
    expect(page.summaryError(video.id)).toBeNull();
  });
});

describe('questions', () => {
  const turn = (role: ChatMessage['role'], text: string): ChatMessage => ({
    id: text,
    role,
    text,
    createdAt: '',
  });
  const texts = async () => (await readVideoChat('aaaaaaaaaaa')).map(({ text }) => text);

  beforeEach(() => {
    video = { id: 'aaaaaaaaaaa', comments: listed(5) };
    ai.respond = () => answer('Because.');
  });

  it('keep working in a conversation that is long and full of long answers', async () => {
    const before = Array.from({ length: 15 }, (_, index) => [
      turn('user', `question ${index}`),
      turn('assistant', `answer ${index} ${'x'.repeat(6_000)}`),
    ]).flat();
    await saveVideoChat('aaaaaaaaaaa', before);
    expect(await page.answer(video.id, 'Why?', 'en')).toEqual({ ok: true, answer: 'Because.' });
    expect(ai.prompts[0]).toContain('question 14');
    expect(ai.prompts[0]).not.toContain('question 8"');
    expect((await texts()).slice(-2)).toEqual(['Why?', 'Because.']);
  });

  it('leave nothing behind when they fail', async () => {
    ai.replies = [refuse(400, '{}')];
    expect((await page.answer(video.id, 'Broken?', 'en')).ok).toBe(false);
    expect(await texts()).toEqual([]);
    expect((await page.answer(video.id, 'Why?', 'en')).ok).toBe(true);
    expect(await texts()).toEqual(['Why?', 'Because.']);
    expect(ai.prompts.at(-1)).not.toContain('Broken?');
  });

  it('forget failed questions that an older version saved', async () => {
    await saveVideoChat('aaaaaaaaaaa', [turn('user', 'Broken?'), turn('user', 'a'), turn('assistant', 'A')]);
    await page.answer(video.id, 'Why?', 'en');
    expect(ai.prompts[0]).not.toContain('Broken?');
    expect(await texts()).toEqual(['a', 'A', 'Why?', 'Because.']);
  });

  it('are answered from the notes of a long thread', async () => {
    video = { id: 'aaaaaaaaaaa', comments: listed(4_000) };
    ai.respond = (prompt) => answer(prompt.includes('<comments>') ? NOTES : 'From notes.');
    await page.summarize(video.id, 'en');
    ai.prompts.length = 0;
    expect((await page.answer(video.id, 'Why?', 'en')).answer).toBe('From notes.');
    expect(ai.prompts).toHaveLength(1);
    expect(ai.prompts[0]).toContain('The music');
  });

  it('are shown as running until there is an answer', async () => {
    await page.answer(video.id, 'Why?', 'en');
    expect(runs[0]).toMatchObject([{ videoId: 'aaaaaaaaaaa', question: 'Why?' }]);
    expect(runs.at(-1)).toEqual([]);
  });
});
