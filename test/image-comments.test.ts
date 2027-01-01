import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { toModelComments } from '@/lib/cloud-summarizer';
import { CommentStore } from '@/lib/comment-store';
import type { CommentNode, CommentPatch, CommentSortOrder, YouTubeComment } from '@/lib/comments';
import { commentsToCsv, rowsForExport } from '@/lib/export-comments';
import { uiText } from '@/lib/ui-text';
import { fetchAllVideoComments } from '@/lib/innertube-comments';

// Cut down from https://www.youtube.com/watch?v=CB_v935laSk: the thread of
// @Grisly_Noems_Pup, where @ryancarterhere answers with a GIF and gets replies.
const PUP = 'UgzORzZDZqultYmAd2l4AaABAg';
const PLAIN = `${PUP}.Aey4RCR17HfAezQsXCjc4K`;
const GIF = `${PUP}.Aey4RCR17HfAey4nc0zAkL`;
const BELOW_GIF = `${PUP}.Aey4RCR17HfAeyaNIre-OS`;
const BELOW_THAT = `${PUP}.Aey4RCR17HfAeyjQxA7J39`;
const SPAM_GIF = `${PUP}.Aey4RCR17HfAeySpamGif0`;
const GIF_THREAD = 'UgxiiTLNKizQjizAY5N4AaABAg';
const PICTURE_THREAD = 'Ugwk59O6SoQ72fZq9yF4AaABAg';
const CAPTIONED = 'UgwWX5EIszehmd0JE0R4AaABAg';
const EMPTY = 'UgwoGwIbT1l64_KSjeJ4AaABAg';

const TEXTS: Record<string, string> = {
  [PUP]: 'Release the PD-Files!',
  [PLAIN]: 'plain reply',
  [BELOW_GIF]: 'Karl Pilkington is innocent!',
  [BELOW_THAT]: 'agreed',
  [CAPTIONED]: 'look at this',
};
const FORMATS: Record<string, string> = {
  [GIF]: 'IMAGE_FORMAT_ANIMATED_WEBP',
  [SPAM_GIF]: 'IMAGE_FORMAT_ANIMATED_WEBP',
  [GIF_THREAD]: 'IMAGE_FORMAT_ANIMATED_WEBP',
  [CAPTIONED]: 'IMAGE_FORMAT_ANIMATED_WEBP',
  [PICTURE_THREAD]: 'IMAGE_FORMAT_WEBP',
};

/** The text is on the comment entity, and the attachment on the surface entity. */
const entities = (ids: string[]) =>
  ids.flatMap((id) => [
    {
      entityKey: `comment-${id}`,
      payload: {
        commentEntityPayload: {
          key: `comment-${id}`,
          properties: {
            commentId: id,
            content: { content: TEXTS[id] ?? '' },
            publishedTime: '1 day ago',
            replyLevel: id.includes('.') ? 1 : 0,
          },
          author: { displayName: `@${id.slice(-6)}` },
          toolbar: { likeCountNotliked: '12', replyCount: '' },
        },
      },
    },
    {
      entityKey: `surface-${id}`,
      payload: {
        commentSurfaceEntityPayload: {
          key: `surface-${id}`,
          relativeNestingLevel: 1,
          ...(FORMATS[id] && {
            imageAttachmentViewModel: {
              commentImageAttachmentViewModel: {
                image: {
                  sources: [{ url: `https://i.ytimg.com/c_exp/${id}/image.webp`, width: 498, height: 282 }],
                  imageFormatHint: FORMATS[id],
                },
                unavailableText: 'GIF unavailable',
              },
            },
          }),
        },
      },
    },
  ]);

const rendered = (id: string, replies?: object) => ({
  commentThreadRenderer: {
    commentViewModel: {
      commentViewModel: { commentId: id, commentKey: `comment-${id}`, commentSurfaceKey: `surface-${id}` },
    },
    ...(replies && { replies: { commentRepliesRenderer: replies } }),
  },
});
const page = (ids: string[], continuationItems: object[]) => ({
  onResponseReceivedEndpoints: [{ appendContinuationItemsAction: { continuationItems } }],
  frameworkUpdates: { entityBatchUpdate: { mutations: entities(ids) } },
});

const REPLIES = 'continuation-replies';
const threads = (button: string) =>
  page(
    // YouTube also sends entities of comments that the page does not render.
    [PUP, GIF_THREAD, EMPTY, PICTURE_THREAD, CAPTIONED, GIF],
    [
      rendered(PUP, {
        viewReplies: { buttonRenderer: { text: { runs: [{ text: button }] } } },
        contents: [
          { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: REPLIES } } } },
        ],
      }),
      rendered(GIF_THREAD),
      rendered(EMPTY),
      rendered(PICTURE_THREAD),
      rendered(CAPTIONED),
      { commentFilterContextViewModel: {} },
    ],
  );
const replies = (...more: string[]) =>
  page(
    [PUP, GIF, BELOW_GIF, BELOW_THAT, PLAIN, ...more],
    [
      rendered(GIF, { subThreads: [rendered(BELOW_GIF, { subThreads: [rendered(BELOW_THAT)] })] }),
      rendered(PLAIN),
      ...more.map((id) => rendered(id)),
    ],
  );

async function load() {
  const store = new CommentStore();
  const crawl = fetchAllVideoComments(
    (_count, _label, added?: YouTubeComment[], patches?: CommentPatch[]) => {
      for (const comment of added ?? []) store.remember(comment);
      for (const patch of patches ?? []) store.applyPatch(patch);
    },
    undefined,
    'CB_v935laSk',
    undefined,
    async (token, _params, sort: CommentSortOrder = 'top') => {
      if (token === REPLIES) return sort === 'top' ? replies() : replies(SPAM_GIF);
      return threads(sort === 'top' ? '4 replies' : '5 replies');
    },
  );
  await vi.runAllTimersAsync();
  const { count, truncated, topThreads } = await crawl;
  expect([count, truncated]).toEqual([store.size, false]);
  store.noteTopView(topThreads);
  const list = (spam: boolean) =>
    store.threads(0, 100, { sortOrder: 'top', hideFiltered: !spam, loadedAll: true });
  return { store, list };
}

const ids = (comments: YouTubeComment[]) => comments.map(({ id }) => id);
const nested = (nodes: CommentNode[]): unknown[] =>
  nodes.map(({ comment, children }) => (children.length ? [comment.id, nested(children)] : comment.id));

describe('comments that are only an image', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(fakeBrowser.runtime, 'getPlatformInfo').mockResolvedValue({} as never);
  });
  afterEach(() => void vi.useRealTimers());

  it('are listed in their place, and only comments with nothing in them are left out', async () => {
    const { store, list } = await load();
    expect(ids(list(false).map(({ parent }) => parent))).toEqual([PUP, GIF_THREAD, PICTURE_THREAD, CAPTIONED]);
    expect(store.comments.has(EMPTY)).toBe(false);
    const text = (id: string) => store.comments.get(id)?.text;
    expect([GIF, GIF_THREAD, PICTURE_THREAD, CAPTIONED].map(text)).toEqual([
      '[GIF]',
      '[GIF]',
      '[Image]',
      'look at this',
    ]);
  });

  it('keep their thread, their place in it and the replies below them', async () => {
    const { store, list } = await load();
    expect(store.comments.get(GIF)).toMatchObject({
      parentId: PUP,
      replyToId: PUP,
      isReply: true,
      replyLevel: 1,
      replyRank: 0,
      featured: true,
      likeCount: '12',
    });
    expect(store.comments.get(BELOW_GIF)).toMatchObject({ parentId: PUP, replyToId: GIF });
    expect(nested(list(false)[0]?.tree ?? [])).toEqual([[GIF, [[BELOW_GIF, [BELOW_THAT]]]], PLAIN]);
  });

  it('count as replies, and are hidden like others when YouTube leaves them out of Top', async () => {
    const { list } = await load();
    // As many as the button says, in each of YouTube's two views.
    expect(ids(list(false)[0]?.replies ?? [])).toEqual([GIF, BELOW_GIF, BELOW_THAT, PLAIN]);
    expect(ids(list(true)[0]?.replies ?? [])).toEqual([GIF, BELOW_GIF, BELOW_THAT, PLAIN, SPAM_GIF]);
  });

  it('are exported and sent to the AI like the others', async () => {
    const { list } = await load();
    const listed = list(false).flatMap(({ parent, replies }) => [parent, ...replies]);
    const sent = toModelComments(listed, 'en').map(({ text }) => text);
    expect(sent).toHaveLength(listed.length);
    expect(sent.filter((text) => text === '[GIF]')).toHaveLength(2);

    const csv = commentsToCsv(rowsForExport(list(false)), {
      videoTitle: 'The US and Cuba',
      channelName: 'BBC News',
      pageUrl: 'https://www.youtube.com/watch?v=CB_v935laSk',
      sortLabel: 'Top',
      spamHidden: true,
      fetchedAll: true,
      truncated: false,
      exportedAt: new Date(),
    }, uiText('en'));
    for (const id of [GIF, GIF_THREAD]) expect(csv).toMatch(new RegExp(`,\\[GIF\\],\\S+lc=${id}\\r\\n`));
  });
});
