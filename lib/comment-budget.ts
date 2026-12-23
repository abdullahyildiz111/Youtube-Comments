import type { YouTubeComment } from '@/lib/comments';

/** What a backend accepts that does not say how much it accepts. */
export const DEFAULT_COMMENT_BYTES = 120_000;
// Keep these in step with backend/src/comment-budget.ts, which enforces them.
export const MAX_COMMENT_CHARACTERS = 500;
export const COMMENT_OVERHEAD_BYTES = 16;

// On a thread that does not fit, top-level comments may use this share before
// replies get their turn, so the model still sees some of the back-and-forth.
const TOP_LEVEL_SHARE = 0.75;
// Replies taken from each thread before any thread gets more than that.
const REPLIES_PER_THREAD = 5;

export interface ModelComment {
  text: string;
  isReply: boolean;
}

const encoder = new TextEncoder();

export function trimComment(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_COMMENT_CHARACTERS) return trimmed;
  // Cutting between the halves of an emoji would leave a broken character.
  const cut = trimmed
    .slice(0, MAX_COMMENT_CHARACTERS - 1)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();
  return `${cut}…`;
}

interface Candidate {
  index: number;
  text: string;
  isReply: boolean;
  size: number;
  threadRank: number;
  replyPosition: number;
}

/**
 * Picks the comments one AI request may carry. `listed` is every thread in
 * display order, each parent followed by its replies. The backend says what
 * `maxBytes` is, because it depends on the price of the AI model.
 *
 * A thread that fits is sent whole. A larger one is sampled by YouTube's own
 * Top ranking. Like counts are not used: YouTube localizes them, and "1,2 B"
 * means 1,200 in Turkish.
 */
export function selectCommentsForModel(
  listed: YouTubeComment[],
  maxBytes: number,
): ModelComment[] {
  const parents: Candidate[] = [];
  const replies: Candidate[] = [];
  let threadRank = Number.MAX_SAFE_INTEGER;
  let replyPosition = 0;
  let total = 0;

  listed.forEach((comment, index) => {
    const text = trimComment(comment.text);
    if (!comment.isReply) {
      threadRank =
        typeof comment.topRank === 'number' ? comment.topRank : Number.MAX_SAFE_INTEGER;
      replyPosition = 0;
    }
    // A comment can be only an image or a sticker YouTube returns no text for.
    if (!text) return;

    const size = encoder.encode(text).length + COMMENT_OVERHEAD_BYTES;
    total += size;
    const candidate = {
      index,
      text,
      isReply: comment.isReply,
      size,
      threadRank,
      replyPosition: comment.isReply ? replyPosition++ : 0,
    };
    (comment.isReply ? replies : parents).push(candidate);
  });

  const chosen = new Set<Candidate>();
  let used = 0;
  const take = (candidates: Candidate[], limit: number) => {
    for (const candidate of candidates) {
      if (chosen.has(candidate)) continue;
      if (used + candidate.size > limit) return;
      chosen.add(candidate);
      used += candidate.size;
    }
  };

  if (total <= maxBytes) {
    take(parents, maxBytes);
    take(replies, maxBytes);
  } else {
    const byRank = (first: Candidate, second: Candidate) =>
      first.threadRank - second.threadRank || first.index - second.index;
    parents.sort(byRank);
    replies.sort(byRank);

    take(parents, maxBytes * TOP_LEVEL_SHARE);
    take(
      replies.filter((reply) => reply.replyPosition < REPLIES_PER_THREAD),
      maxBytes,
    );
    take(parents, maxBytes);
    take(replies, maxBytes);
  }

  return [...chosen]
    .sort((first, second) => first.index - second.index)
    .map(({ text, isReply }) => ({ text, isReply }));
}
