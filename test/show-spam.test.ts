import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { CommentStore } from '@/lib/comment-store';
import type { CommentPatch, CommentSortOrder, YouTubeComment } from '@/lib/comments';
import { fetchAllVideoComments } from '@/lib/innertube-comments';
import { uiText } from '@/lib/ui-text';
import { UI_CHROME } from '@/lib/ui-chrome';
import { UI_PACKS } from '@/lib/ui-translations';

interface Thread {
  name: string;
  /** What the button below the comment says, and the replies it opens. */
  button?: string;
  replies?: string[];
}
type Answer = object | Error;

const root = (name: string) => `Ug${name}AaABAg`;
const token = (name: string) => `continuation-${name}`;
const next = (name: string) => ({
  continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: token(name) } } },
});
const TOP_ENDS_HERE = {
  commentFilterContextViewModel: { text: { content: "Top is selected, so you'll see featured comments" } },
};

/** An answer of YouTube's, cut down to what the crawler reads. */
function answer(ids: string[], continuationItems: object[]) {
  return {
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
  };
}

const threadsPage = (threads: Thread[], ...after: object[]) =>
  answer(
    threads.map(({ name }) => root(name)),
    [
      ...threads.map(({ name, button, replies }) => ({
        commentThreadRenderer: {
          commentViewModel: { commentViewModel: { commentId: root(name) } },
          replies: button && {
            commentRepliesRenderer: {
              viewReplies: { buttonRenderer: { text: { runs: [{ text: button }] } } },
              contents: replies && [next(`${name}-replies`)],
            },
          },
        },
      })),
      ...after,
    ],
  );

/** Every page YouTube has for a video, by the order asked for and the page's name. */
function youTube(pages: Record<CommentSortOrder, { first: Answer; more?: Record<string, Answer>; threads: Thread[] }>) {
  return async (asked: string, _params?: string, sort: CommentSortOrder = 'top') => {
    const { first, more = {}, threads } = pages[sort];
    const named = Object.entries(more).find(([name]) => token(name) === asked)?.[1];
    const thread = threads.find(({ name }) => token(`${name}-replies`) === asked);
    const replies = thread?.replies?.map((name) => `${root(thread.name)}.${name}`);
    const page =
      named ??
      (replies ? answer(replies, replies.map((commentId) => ({ commentViewModel: { commentId } }))) : first);
    if (page instanceof Error) throw page;
    return page;
  };
}

// https://www.youtube.com/watch?v=NZfhfG7znAQ, "6 Comments": Top has two threads with one reply.
const TOP: Thread[] = [
  { name: 'dankelly', button: '1 reply', replies: ['nathan'] },
  { name: 'ogfuturestrader' },
];
const EVERYTHING: Thread[] = [...TOP, { name: 'supremetech' }, { name: 'bookyourclients' }, { name: 'ekkamailax' }];
const newest = { first: threadsPage(EVERYTHING), threads: EVERYTHING };
const top = { first: threadsPage(TOP, TOP_ENDS_HERE), threads: TOP };

async function load(fetchPage: ReturnType<typeof youTube>, lose?: (batch: number) => boolean) {
  const store = new CommentStore();
  let batch = 0;
  const crawl = fetchAllVideoComments(
    (_count, _label, added?: YouTubeComment[], patches?: CommentPatch[]) => {
      if (!added?.length && !patches?.length) return;
      if (lose?.(batch++)) return;
      for (const comment of added ?? []) store.remember(comment);
      for (const patch of patches ?? []) store.applyPatch(patch);
    },
    undefined,
    'NZfhfG7znAQ',
    undefined,
    fetchPage,
  );
  await vi.runAllTimersAsync();
  const { truncated, topThreads } = await crawl;
  store.noteTopView(topThreads);

  const show = (spam: boolean, sortOrder: CommentSortOrder = 'top') => {
    const view = { sortOrder, hideFiltered: !spam, loadedAll: !truncated };
    const listed = store
      .threads(0, 100, view)
      .flatMap(({ parent, replies }) => [parent, ...replies])
      .map(({ id }) => id.replace(/^Ug|AaABAg/g, ''));
    // Every count has to agree with the list.
    expect(store.listedCount(view)).toBe(listed.length);
    expect(store.hiddenCount(view)).toBe(store.size - listed.length);
    expect(store.countRoots(view)).toBe(listed.filter((name) => !name.includes('.')).length);
    return listed;
  };
  return { show, store, truncated };
}

const ON_YOUTUBE = ['dankelly', 'dankelly.nathan', 'ogfuturestrader'];
const ALL = [...ON_YOUTUBE, 'supremetech', 'bookyourclients', 'ekkamailax'];

describe('Show spam', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // The crawler calls it to stay awake while it waits.
    vi.spyOn(fakeBrowser.runtime, 'getPlatformInfo').mockResolvedValue({} as never);
  });
  afterEach(() => void vi.useRealTimers());

  it('lists what the YouTube page shows when off, and everything when on', async () => {
    const { show, truncated } = await load(youTube({ top, newest }));
    expect(truncated).toBe(false);
    expect(show(false)).toEqual(ON_YOUTUBE);
    expect(show(true)).toEqual(ALL);
  });

  it('hides nothing under Newest, where YouTube shows everything too', async () => {
    const { show } = await load(youTube({ top, newest }));
    expect(show(false, 'newest')).toEqual(ALL);
    expect(show(true, 'newest')).toEqual(ALL);
  });

  it('leaves out the replies that YouTube leaves out of a thread', async () => {
    const some: Thread[] = [
      { name: 'some', button: '1 reply', replies: ['fine'] },
      // All replies of this one are spam. YouTube then writes no number on the button.
      { name: 'none', button: 'Replies' },
    ];
    const all: Thread[] = [
      { name: 'some', button: '2 replies', replies: ['fine', 'spam'] },
      { name: 'none', button: '1 reply', replies: ['spam'] },
    ];
    const { show } = await load(
      youTube({
        top: { first: threadsPage(some, TOP_ENDS_HERE), threads: some },
        newest: { first: threadsPage(all), threads: all },
      }),
    );
    expect(show(false)).toEqual(['some', 'some.fine', 'none']);
    expect(show(true)).toEqual(['some', 'some.fine', 'some.spam', 'none', 'none.spam']);
  });

  it('lists nothing if YouTube says that nothing is in its Top view', async () => {
    const { show } = await load(
      youTube({ top: { first: answer([], [TOP_ENDS_HERE]), threads: [] }, newest }),
    );
    expect(show(false)).toEqual([]);
    expect(show(true)).toHaveLength(ALL.length);
  });

  const [firstThread, ...otherThreads] = TOP as [Thread, ...Thread[]];
  it.each<[string, Answer, Record<string, Answer>?]>([
    ['fails', new Error('YouTube returned 500')],
    ['comes back empty', answer([], [])],
    ['stops halfway', threadsPage([firstThread], next('second')), { second: new Error('YouTube returned 500') }],
    ['stops halfway with an empty answer', threadsPage([firstThread], next('second')), { second: answer([], []) }],
  ])('hides nothing if the Top view %s', async (_what, first, more) => {
    const { show, store } = await load(youTube({ top: { first, more, threads: TOP }, newest }));
    expect(store.knowsTopView).toBe(false);
    expect(show(false)).toHaveLength(ALL.length);
  });

  it('reads a Top view of several pages, also without the line that closes it', async () => {
    const first = threadsPage([firstThread], next('second'));
    const { show } = await load(
      youTube({ top: { first, more: { second: threadsPage(otherThreads) }, threads: TOP }, newest }),
    );
    expect(show(false)).toEqual(ON_YOUTUBE);
  });

  it('hides nothing if a part of the Top view got lost on its way to the page', async () => {
    const { store } = await load(youTube({ top, newest }), (batch) => batch === 0);
    expect(store.knowsTopView).toBe(false);
    const view = { sortOrder: 'top', hideFiltered: true, loadedAll: true } as const;
    expect(store.rootIds(view)).toEqual(['supremetech', 'bookyourclients', 'ekkamailax'].map(root));
    expect(store.hiddenCount(view)).toBe(0);
  });

  it('keeps replies whole, but still hides threads, if only the rest was cut short', async () => {
    const threads: Thread[] = [
      { name: 'dankelly', button: '2 replies', replies: ['nathan', 'late'] },
      ...EVERYTHING.slice(1),
    ];
    const { show, truncated } = await load(
      youTube({
        top,
        newest: {
          first: threadsPage(threads, next('second')),
          more: { second: new Error('YouTube returned 500') },
          threads,
        },
      }),
    );
    expect(truncated).toBe(true);
    expect(show(false)).toEqual(['dankelly', 'dankelly.nathan', 'dankelly.late', 'ogfuturestrader']);
  });

  it('forgets the Top view when another load starts', async () => {
    const { store } = await load(youTube({ top, newest }));
    expect(store.knowsTopView).toBe(true);
    store.clear();
    expect(store.knowsTopView).toBe(false);
  });

  it('is explained in every language', () => {
    const english = uiText('en');
    const languages = [...new Set([...Object.keys(UI_PACKS), ...Object.keys(UI_CHROME)])];
    expect(languages.length).toBeGreaterThan(15);
    for (const language of languages) {
      const copy = uiText(language);
      expect(copy.spamHidden, language).toContain('{count}');
      for (const key of ['showSpam', 'spamHidden', 'showSpamTitle', 'showSpamNewest', 'showSpamUnavailable'] as const) {
        expect(copy[key], `${language} ${key}`).not.toBe(english[key]);
      }
    }
  });
});
