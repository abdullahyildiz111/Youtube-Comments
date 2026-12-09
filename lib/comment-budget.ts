import type { YouTubeComment } from '@/lib/comments';

export const DEFAULT_MAX_COMMENT_CHARS = 500;
export const DEFAULT_MAX_TOTAL_CHARS = 120_000;
export const DEFAULT_MAX_MODEL_COMMENTS = 2_000;

export interface ModelCommentPayload {
  text: string;
  isReply: boolean;
  likeCount?: string | null;
}

export interface CommentBudgetOptions {
  maxCommentChars?: number;
  maxTotalChars?: number;
  maxComments?: number;
}

export interface BudgetedCommentPayload {
  comments: ModelCommentPayload[];
  selectedCount: number;
  originalCount: number;
  truncated: boolean;
}

export function parseLikeCount(value: string | null | undefined): number {
  if (!value) return 0;
  const normalized = value.replace(/\s+/g, '').replace(',', '.');
  const match = normalized.match(/^([\d.]+)([KMB])?$/i);
  if (!match) return Number.parseInt(value.replace(/[^\d]/g, ''), 10) || 0;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return 0;
  const suffix = (match[2] || '').toUpperCase();
  return amount * (suffix === 'K' ? 1_000 : suffix === 'M' ? 1_000_000 : suffix === 'B' ? 1_000_000_000 : 1);
}

function trimCommentText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  if (maxChars <= 1) return trimmed.slice(0, maxChars);
  return `${trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/**
 * Sample comments before upload so large videos stay under free-tier TPM and
 * proxy body/time limits. Prefer top-liked tops and keep high-signal replies.
 */
export function selectCommentsForModel(
  comments: YouTubeComment[],
  options: CommentBudgetOptions = {},
): BudgetedCommentPayload {
  const maxCommentChars = options.maxCommentChars ?? DEFAULT_MAX_COMMENT_CHARS;
  const maxTotalChars = options.maxTotalChars ?? DEFAULT_MAX_TOTAL_CHARS;
  const maxComments = options.maxComments ?? DEFAULT_MAX_MODEL_COMMENTS;

  const prepared = comments.map((comment, index) => ({
    index,
    isReply: comment.isReply,
    likeCount: parseLikeCount(comment.likeCount),
    pinnedBoost: comment.isPinned || comment.isCreatorHearted ? 1 : 0,
    text: trimCommentText(comment.text, maxCommentChars),
    rawLikeCount: comment.likeCount,
  }));

  const tops = prepared
    .filter((comment) => !comment.isReply)
    .sort(
      (a, b) =>
        b.pinnedBoost - a.pinnedBoost ||
        b.likeCount - a.likeCount ||
        a.index - b.index,
    );
  const replies = prepared
    .filter((comment) => comment.isReply)
    .sort((a, b) => b.likeCount - a.likeCount || a.index - b.index);

  const selected: typeof prepared = [];
  const selectedIndexes = new Set<number>();
  let characters = 0;

  const tryAdd = (item: (typeof prepared)[number]): boolean => {
    if (selectedIndexes.has(item.index)) return true;
    if (selected.length >= maxComments) return false;
    const size = item.text.length + 24;
    if (characters + size > maxTotalChars) return false;
    selected.push(item);
    selectedIndexes.add(item.index);
    characters += size;
    return true;
  };

  for (const top of tops) {
    if (!tryAdd(top)) break;
  }
  for (const reply of replies) {
    if (!tryAdd(reply)) break;
  }

  selected.sort((a, b) => a.index - b.index);

  return {
    comments: selected.map((item) => ({
      text: item.text,
      isReply: item.isReply,
      likeCount: item.rawLikeCount,
    })),
    selectedCount: selected.length,
    originalCount: comments.length,
    truncated: selected.length < comments.length,
  };
}
