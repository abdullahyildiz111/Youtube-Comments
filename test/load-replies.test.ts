import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { runCommentCrawl } from '@/lib/comment-crawl';
import {
  COMMENT_MESSAGES,
  CRAWL_MESSAGES,
  type CommentPatch,
  type LoadAllCommentsResponse,
  type YouTubeComment,
} from '@/lib/comments';
import { CommentStore } from '@/lib/comment-store';
import { ACCOUNT_KEY } from '@/lib/account';
import { markOpened } from '@/lib/consent';
import { INNERTUBE_BRIDGE, fetchAllVideoComments } from '@/lib/innertube-comments';
import { AUTO_SUMMARIZE_KEY, setAutoEnabled, setReplyLanguage } from '@/lib/settings';

const VIDEO = 'CB_v935laSk';
const ORIGIN = 'https://www.youtube.com';
// Cut down from the thread of @Grisly_Noems_Pup: the button counts answers to a
// reply that was removed, and the nested thread leaves them out.
const PUP = 'UgzORzZDZqultYmAd2l4AaABAg';
const reply = (name: string) => `${PUP}.${name}`;
const token = (name: string) => `continuation-${name}`;
const more = (name: string) => ({
  continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: token(name) } } },
});

const page = (ids: string[], continuationItems: object[]) => ({
  onResponseReceivedEndpoints: [{ appendContinuationItemsAction: { continuationItems } }],
  frameworkUpdates: {
    entityBatchUpdate: {
      mutations: ids.map((id) => ({
        payload: {
          commentEntityPayload: {
            key: `key-${id}`,
            properties: { commentId: id, content: { content: `Text of ${id}` } },
            author: { displayName: id },
          },
        },
      })),
    },
  },
});
const listing = (button: string, replies: string) =>
  page(
    [PUP],
    [
      {
        commentThreadRenderer: {
          commentViewModel: { commentViewModel: { commentId: PUP } },
          replies: {
            commentRepliesRenderer: {
              viewReplies: { buttonRenderer: { text: { runs: [{ text: button }] } } },
              subThreads: [more(replies)],
            },
          },
        },
      },
      { commentFilterContextViewModel: {} },
    ],
  );
const replies = (names: string[], ...after: object[]) =>
  page(names.map(reply), [...names.map((name) => ({ commentViewModel: { commentId: reply(name) } })), ...after]);
/** What YouTube sends when it has nothing to say: no action at all. */
const HICCUP = { responseContext: {} };
/** What it sends for a thread it has no replies for. */
const NOTHING_LEFT = { onResponseReceivedEndpoints: [{ appendContinuationItemsAction: { targetId: 'x' } }] };

type Asked = { token: string; plain: boolean };

/** Loads the thread. `answers` holds what comes back for each continuation, in turn. */
async function load(buttons: [top: string, newest: string], answers: Record<string, unknown[]>) {
  const store = new CommentStore();
  const asked: Asked[] = [];
  const crawl = fetchAllVideoComments(
    (_count, _label, added?: YouTubeComment[], patches?: CommentPatch[]) => {
      for (const comment of added ?? []) store.remember(comment);
      for (const patch of patches ?? []) store.applyPatch(patch);
    },
    undefined,
    VIDEO,
    undefined,
    async (wanted, _params, sort, plain = false) => {
      const name = Object.keys(answers).find((key) => key === `${plain ? 'plain ' : ''}${wanted.replace('continuation-', '')}`);
      if (!name) {
        if (wanted.startsWith('continuation-')) throw new Error(`Not expected: ${wanted}`);
        return sort === 'newest' ? listing(buttons[1], 'newest') : listing(buttons[0], 'top');
      }
      asked.push({ token: wanted, plain });
      const queue = answers[name] ?? [];
      const next = queue.length > 1 ? queue.shift() : queue[0];
      if (next instanceof Error) throw next;
      return next;
    },
  );
  await vi.runAllTimersAsync();
  const { truncated, topThreads } = await crawl;
  store.noteTopView(topThreads);
  const shown = (spam: boolean) =>
    (store.thread(PUP, { sortOrder: 'top', hideFiltered: !spam, loadedAll: !truncated })?.replies ?? []).map(({ id }) =>
      id.slice(PUP.length + 1),
    );
  return { off: shown(false), on: shown(true), truncated, plain: asked.filter((one) => one.plain).length, asked };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(fakeBrowser.runtime, 'getPlatformInfo').mockResolvedValue({} as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fakeBrowser.reset();
});

describe('Replies of a thread', () => {
  it('are as many as the button says, also when the page leaves some out', async () => {
    const { off, on, truncated } = await load(['3 yanıt', '4 yanıt'], {
      top: [replies(['one', 'two'])],
      newest: [replies(['one', 'two'])],
      'plain newest': [replies(['one', 'orphan'], more('second'))],
      'plain second': [replies(['two', 'spam'])],
    });
    expect(truncated).toBe(false);
    expect(off).toEqual(['one', 'two', 'orphan']);
    expect(on).toEqual(['one', 'two', 'orphan', 'spam']);
  });

  it('are asked for only once when all of them came', async () => {
    const { on, plain } = await load(['2 replies', '2 replies'], {
      top: [replies(['one', 'two'])],
      newest: [replies(['one', 'two'])],
    });
    expect(on).toEqual(['one', 'two']);
    expect(plain).toBe(0);
  });

  it.each([['fails', new Error('YouTube returned 500')], ['brings nothing', NOTHING_LEFT]])(
    'stay as they are when asking again %s',
    async (_what, answer) => {
      const { off, on, truncated, plain } = await load(['3 replies', '3 replies'], {
        top: [replies(['one'])],
        newest: [replies(['one', 'two'])],
        'plain newest': [answer],
      });
      expect(truncated).toBe(false);
      expect(plain).toBe(1);
      expect(off).toEqual(['one', 'two']);
      expect(on).toEqual(['one', 'two']);
    },
  );

  it('are asked for again when YouTube sends an answer without any', async () => {
    const { on, truncated } = await load(['1 reply', '1 reply'], {
      top: [HICCUP, replies(['one'])],
      newest: [HICCUP, HICCUP, replies(['one'])],
    });
    expect(on).toEqual(['one']);
    expect(truncated).toBe(false);
  });

  it('are reported as cut short when no answer ever comes', async () => {
    const { truncated, plain } = await load(['1 reply', '1 reply'], { top: [HICCUP], newest: [HICCUP] });
    expect(truncated).toBe(true);
    expect(plain).toBe(0);
  });

  it('reach the page with a later batch if the tab did not take them', async () => {
    const store = new CommentStore();
    let batches = 0;
    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation((async (_tab: number, message: any) => {
      if (message.type === CRAWL_MESSAGES.pageFetch) {
        const top = message.authorize;
        const body =
          { [token('top')]: replies(['one', 'two']), [token('newest')]: replies(['one', 'two', 'three']) }[
            message.token as string
          ] ?? listing(top ? '2 replies' : '3 replies', top ? 'top' : 'newest');
        return { body: JSON.stringify(body) };
      }
      if (!message.comments && !message.patches) return undefined;
      batches += 1;
      // Every second one, the last one included.
      if (batches % 2 === 0) throw new Error('Could not establish connection.');
      for (const comment of message.comments ?? []) store.remember(comment);
      return undefined;
    }) as never);
    const crawl = runCommentCrawl({ tabId: 1, requestId: 'request', videoId: VIDEO });
    await vi.runAllTimersAsync();
    expect((await crawl).count).toBe(4);
    expect(batches).toBeGreaterThan(2);
    expect([...store.comments.keys()].sort()).toEqual([PUP, reply('one'), reply('three'), reply('two')].sort());
  });
});

describe('Load all', () => {
  // Someone asks for each load here. Auto has its own tests below.
  beforeEach(() => setAutoEnabled(false));

  type Handler = (message: unknown) => unknown;

  /** The content script on a watch page that has not drawn any comments. */
  async function openPage({ popupOpened = true } = {}) {
    const page = Object.assign(new EventTarget(), {
      location: { href: `${ORIGIN}/watch?v=${VIDEO}`, origin: ORIGIN },
      setTimeout: (run: () => void, ms?: number) => setTimeout(run, ms),
      clearTimeout: (timer: number) => clearTimeout(timer),
      postMessage(data: { type?: string; requestId?: string }) {
        if (data.type !== INNERTUBE_BRIDGE.clientRequest || !page.ready) return;
        say({ type: INNERTUBE_BRIDGE.clientResult, requestId: data.requestId, ready: true });
      },
      ready: true,
    });
    const say = (data: unknown) =>
      page.dispatchEvent(Object.assign(new Event('message'), { data, origin: ORIGIN, source: page }));
    const document = Object.assign(new EventTarget(), {
      visibilityState: 'visible',
      title: 'A video - YouTube',
      documentElement: { lang: 'en', appendChild: () => undefined },
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => ({}),
    });
    vi.stubGlobal('window', Object.assign(page, { top: page }));
    vi.stubGlobal('document', document);
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });

    let handle: Handler = () => undefined;
    let started = false;
    vi.spyOn(fakeBrowser.runtime.onMessage, 'addListener').mockImplementation((listener) => {
      // A summary listens for its own progress later on.
      if (!started) handle = listener as Handler;
    });
    /** Loads the background was asked for, and how to end them. */
    const crawls: Array<{ requestId: string; videoId: string; end: (result: object) => void; die: () => void }> = [];
    const cancelled: string[] = [];
    /** Everything the page sent for the AI. */
    const toAi: string[] = [];
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation((async (message: any) => {
      if (/comment-catcher:ai-/.test(message.type)) toAi.push(message.type);
      if (message.type === CRAWL_MESSAGES.cancel) cancelled.push(message.requestId);
      if (message.type !== CRAWL_MESSAGES.start) return undefined;
      return new Promise((resolve, reject) => {
        crawls.push({ ...message, end: resolve, die: () => reject(new Error('message channel closed')) });
      });
    }) as never);

    if (popupOpened) await markOpened();
    const { default: collector } = await import('@/entrypoints/content');
    void collector.main({
      isInvalid: false,
      onInvalidated: () => undefined,
      addEventListener: (target: EventTarget, type: string, run: EventListener) => target.addEventListener(type, run),
      setTimeout: (run: () => void, ms?: number) => setTimeout(run, ms),
      setInterval: (run: () => void, ms?: number) => setInterval(run, ms),
    } as never);
    await vi.advanceTimersByTimeAsync(100);
    started = true;

    const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
    const send = (index: number, ...ids: string[]) => {
      const { requestId, videoId } = crawls[index]!;
      const comments = ids.map((id) => ({ id, author: id, text: id, isReply: id.includes('.'), topRank: 0 }));
      handle({ type: CRAWL_MESSAGES.batch, requestId, videoId, count: ids.length, comments });
    };
    const show = (state: 'visible' | 'hidden') => {
      document.visibilityState = state;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const loadAll = async () => {
      const response = handle({ type: COMMENT_MESSAGES.loadAllComments }) as Promise<LoadAllCommentsResponse>;
      await wait(1);
      return response;
    };
    const snapshot = async () => (await handle({ type: COMMENT_MESSAGES.getSnapshot })) as any;
    const goTo = (videoId: string) => {
      page.location.href = `${ORIGIN}/watch?v=${videoId}`;
      page.dispatchEvent(new Event('wxt:locationchange'));
    };
    return { page, document, crawls, cancelled, toAi, wait, send, show, loadAll, snapshot, goTo };
  }

  const start = async (opened: Awaited<ReturnType<typeof openPage>>) => {
    const answer: { value?: LoadAllCommentsResponse } = {};
    void opened.loadAll().then((value) => (answer.value = value));
    await opened.wait(2);
    return answer;
  };
  const DONE = { ok: true, count: 2, truncated: false, topThreads: null, totalCommentsLabel: '2' };

  it('goes on while the person is in another tab', async () => {
    const opened = await openPage();
    const answer = await start(opened);
    opened.send(0, PUP);
    opened.show('hidden');
    for (let minute = 0; minute < 3; minute += 1) {
      await opened.wait(60);
      opened.send(0, PUP);
    }
    opened.show('visible');
    await opened.wait(2);
    expect(opened.cancelled).toEqual([]);
    expect(opened.crawls).toHaveLength(1);

    opened.send(0, PUP, reply('one'));
    opened.crawls[0]!.end(DONE);
    await opened.wait(1);
    expect(answer.value).toMatchObject({ ok: true, count: 2, truncated: false });
    expect((await opened.snapshot()).comments.map(({ id }: YouTubeComment) => id)).toEqual([PUP, reply('one')]);
  });

  it.each(['got stuck', 'was frozen'])('starts again when it %s in the background', async (what) => {
    const opened = await openPage();
    const answer = await start(opened);
    opened.send(0, PUP);
    opened.show('hidden');
    await opened.wait(what === 'got stuck' ? 100 : 30);
    // Chrome says so before the tab is visible again.
    if (what === 'was frozen') opened.document.dispatchEvent(new Event('resume'));
    expect(opened.crawls).toHaveLength(1);
    opened.show('visible');
    await opened.wait(2);
    expect(opened.cancelled).toEqual([opened.crawls[0]!.requestId]);
    expect(opened.crawls).toHaveLength(2);
    expect((await opened.snapshot()).status).toBe('loading-all');

    // The popup that asked for the first load hears about the second one.
    opened.crawls[0]!.die();
    opened.send(1, PUP, reply('one'));
    opened.crawls[1]!.end(DONE);
    await opened.wait(1);
    expect(answer.value).toMatchObject({ ok: true, count: 2 });
  });

  it('of a video that was left does not touch the next one', async () => {
    const opened = await openPage();
    opened.page.ready = false;
    void opened.loadAll();
    await opened.wait(2);
    opened.goTo('dQw4w9WgXcQ');
    await opened.wait(15);
    expect(opened.crawls).toHaveLength(0);
    expect((await opened.snapshot()).status).not.toBe('loading-all');

    opened.page.ready = true;
    const answer = await start(opened);
    expect(opened.crawls.map(({ videoId }) => videoId)).toEqual(['dQw4w9WgXcQ']);
    opened.send(0, PUP);
    opened.goTo(VIDEO);
    await start(opened);
    opened.send(1, PUP);
    // The background stops, which ends both loads.
    opened.crawls[0]!.die();
    await opened.wait(1);
    expect(answer.value).toMatchObject({ ok: false });
    expect(await opened.snapshot()).toMatchObject({ status: 'loading-all', fetchedAll: false });
  });

  describe('with Auto', () => {
    const NEXT = 'dQw4w9WgXcQ';
    // On, because nobody has used the switch yet.
    beforeEach(async () => {
      await fakeBrowser.storage.local.remove(AUTO_SUMMARIZE_KEY);
      await setReplyLanguage('en');
    });
    const signedIn = (plan: 'free' | 'paid') => ({ kind: 'signed-in', token: 't', status: { plan } });
    const store = (values: Record<string, unknown>) => fakeBrowser.storage.local.set(values);
    const finish = async (opened: Awaited<ReturnType<typeof openPage>>, index: number) => {
      opened.send(index, PUP, reply('one'));
      opened.crawls[index]!.end(DONE);
      await opened.wait(1);
    };

    it.each([
      ['signed out', { kind: 'signed-out' }, undefined],
      ['on the free plan', signedIn('free'), undefined],
      ['not known to the server yet', undefined, undefined],
      ['signed out and have switched it on', { kind: 'signed-out' }, true],
    ])('loads every video and asks no AI for people who are %s', async (_who, account, value) => {
      if (account) await store({ [ACCOUNT_KEY]: account });
      if (value) await setAutoEnabled(value);
      const opened = await openPage();
      await opened.wait(2);
      expect(opened.crawls.map(({ videoId }) => videoId)).toEqual([VIDEO]);
      // The popup shows a load, not a summary on its way.
      expect(await opened.snapshot()).toMatchObject({ status: 'loading-all', autoPhase: 'idle' });
      await finish(opened, 0);
      expect(await opened.snapshot()).toMatchObject({ fetchedAll: true, capturedCount: 2, autoPhase: 'idle', aiRuns: [] });

      opened.goTo(NEXT);
      await opened.wait(2);
      expect(opened.crawls.map(({ videoId }) => videoId)).toEqual([VIDEO, NEXT]);
      await finish(opened, 1);
      expect(await opened.snapshot()).toMatchObject({ autoError: null, summaryError: null });
      expect(opened.toAi).toEqual([]);
      expect(await fakeBrowser.storage.local.get(AUTO_SUMMARIZE_KEY)).toEqual(
        value ? { [AUTO_SUMMARIZE_KEY]: value } : {},
      );
    });

    it.each([
      ['signed out', { kind: 'signed-out' }],
      ['on the paid plan', signedIn('paid')],
    ])('loads nothing by itself once it is switched off, for people who are %s', async (_who, account) => {
      await store({ [AUTO_SUMMARIZE_KEY]: false, [ACCOUNT_KEY]: account });
      const opened = await openPage();
      await opened.wait(5);
      opened.goTo(NEXT);
      await opened.wait(5);
      expect(opened.crawls).toEqual([]);
      expect(opened.toAi).toEqual([]);
      expect(await opened.snapshot()).toMatchObject({ videoId: NEXT, autoPhase: 'off' });
    });

    it('asks YouTube for nothing before the popup was opened once', async () => {
      const opened = await openPage({ popupOpened: false });
      await opened.wait(60);
      opened.show('hidden');
      opened.show('visible');
      await opened.wait(60);
      expect(opened.crawls).toEqual([]);
      await markOpened();
      await opened.wait(2);
      expect(opened.crawls.map(({ videoId }) => videoId)).toEqual([VIDEO]);
    });

    it('shows no error without the paid plan when a load fails', async () => {
      await store({ [ACCOUNT_KEY]: { kind: 'signed-out' } });
      const opened = await openPage();
      opened.page.ready = false;
      await opened.wait(60);
      expect(await opened.snapshot()).toMatchObject({ fetchedAll: false, autoPhase: 'idle', autoError: null });
    });

    it('does not load a thread again that is already there', async () => {
      await store({ [AUTO_SUMMARIZE_KEY]: false, [ACCOUNT_KEY]: { kind: 'signed-out' } });
      const opened = await openPage();
      await start(opened);
      await finish(opened, 0);
      await store({ [AUTO_SUMMARIZE_KEY]: true });
      await opened.wait(3);
      expect(opened.crawls).toHaveLength(1);
      expect((await opened.snapshot()).capturedCount).toBe(2);
    });

    it('summarizes with the paid plan, also right after upgrading', async () => {
      await store({ [ACCOUNT_KEY]: signedIn('free') });
      const opened = await openPage();
      await opened.wait(2);
      await finish(opened, 0);
      expect(opened.toAi).toEqual([]);

      await store({ [ACCOUNT_KEY]: signedIn('paid') });
      await opened.wait(2);
      expect(opened.toAi).not.toEqual([]);
      expect(opened.crawls).toHaveLength(1);

      opened.goTo(NEXT);
      await opened.wait(2);
      expect(await opened.snapshot()).toMatchObject({ videoId: NEXT, autoPhase: 'fetching' });
    });
  });
});
