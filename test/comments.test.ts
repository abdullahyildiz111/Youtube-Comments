import { describe, expect, it } from 'vitest';
import { toModelComments } from '@/lib/cloud-summarizer';
import { selectShownReplies, type YouTubeComment } from '@/lib/comments';

const comment = (fields: Partial<YouTubeComment>) => fields as YouTubeComment;

describe('comments for the AI', () => {
  it('are whole and in order, without the ones that have no text', () => {
    const long = 'word '.repeat(2_000).trim();
    expect(
      toModelComments(
        [
          comment({ text: 'first', isReply: false, likeCount: '1,2 B' }),
          comment({ text: ` ${long}\n`, isReply: true, likeCount: '0' }),
          comment({ text: '  ', isReply: false, likeCount: '5' }),
          comment({ text: 'last', isReply: false, likeCount: null }),
        ],
        'tr-TR',
      ),
    ).toEqual([
      { text: 'first', isReply: false, likes: 1_200 },
      { text: long, isReply: true, likes: undefined },
      { text: 'last', isReply: false, likes: undefined },
    ]);
  });
});

describe('replies shown while spam is hidden', () => {
  const reply = (id: string, featured: boolean, replyRank: number | null = null) =>
    comment({ id, featured, replyRank, isReply: true, parentId: 'root' });
  const replies = [
    ...Array.from({ length: 141 }, (_, index) => reply(`top-${index}`, true, index)),
    ...Array.from({ length: 75 }, (_, index) => reply(`new-${index}`, false)),
  ];
  const featured = (kept: YouTubeComment[]) => kept.filter((item) => item.featured).length;

  it('are as many as the reply button on the page says', () => {
    const kept = selectShownReplies(replies, 182);
    expect([kept.length, featured(kept)]).toEqual([182, 141]);
    const fewer = selectShownReplies(replies, 100);
    expect([fewer.length, featured(fewer)]).toEqual([100, 100]);
  });

  it('are the ones in the Top view when the button has no number', () => {
    const kept = selectShownReplies(replies, null);
    expect([kept.length, featured(kept)]).toEqual([141, 141]);
    expect(selectShownReplies(replies.slice(141), null)).toEqual([]);
  });
});
