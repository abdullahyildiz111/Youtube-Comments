import type { IncomingComment } from './types.js';

/** Trim each comment so a few long posts cannot dominate the prompt. */
export const DEFAULT_MAX_COMMENT_CHARS = 500;

/**
 * Keep the total prompt well under free-tier Gemini input TPM (~250k tokens /
 * ~750k characters per minute). Sampling leaves headroom for system text,
 * JSON quoting, and retries in the same minute.
 */
export const DEFAULT_MAX_TOTAL_CHARS = 120_000;

/** Hard cap on how many comments enter the model after sampling. */
export const DEFAULT_MAX_MODEL_COMMENTS = 2_000;

/** Pack map-reduce chunks small enough that one call rarely burns a full TPM window. */
export const DEFAULT_CHUNK_CHARS = 80_000;

export interface CommentBudgetOptions {
  maxCommentChars?: number;
  maxTotalChars?: number;
  maxComments?: number;
}

export interface BudgetedComments {
  comments: IncomingComment[];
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

export function trimCommentText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  if (maxChars <= 1) return trimmed.slice(0, maxChars);
  return `${trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/**
 * Prefer highly liked top-level comments and keep their replies when budget
 * allows. Falls back to input order when like counts are missing (YouTube Top
 * order is already a useful quality signal).
 */
export function selectCommentsForModel(
  comments: IncomingComment[],
  options: CommentBudgetOptions = {},
): BudgetedComments {
  const maxCommentChars = options.maxCommentChars ?? DEFAULT_MAX_COMMENT_CHARS;
  const maxTotalChars = options.maxTotalChars ?? DEFAULT_MAX_TOTAL_CHARS;
  const maxComments = options.maxComments ?? DEFAULT_MAX_MODEL_COMMENTS;

  const prepared = comments.map((comment, index) => ({
    index,
    isReply: comment.isReply === true,
    likeCount: parseLikeCount(comment.likeCount),
    text: trimCommentText(comment.text, maxCommentChars),
  }));

  const tops = prepared
    .filter((comment) => !comment.isReply)
    .sort((a, b) => b.likeCount - a.likeCount || a.index - b.index);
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

  // Preserve relative discussion order for the model.
  selected.sort((a, b) => a.index - b.index);

  const truncated =
    selected.length < comments.length ||
    comments.some((comment, index) => {
      const chosen = selectedIndexes.has(index);
      if (!chosen) return true;
      return comment.text.trim().length > maxCommentChars;
    });

  return {
    comments: selected.map((item) => ({
      text: item.text,
      isReply: item.isReply,
      likeCount: comments[item.index]?.likeCount ?? null,
    })),
    selectedCount: selected.length,
    originalCount: comments.length,
    truncated,
  };
}

export function packCommentChunks(
  comments: IncomingComment[],
  maxChunkChars = DEFAULT_CHUNK_CHARS,
): IncomingComment[][] {
  const chunks: IncomingComment[][] = [];
  let current: IncomingComment[] = [];
  let characters = 0;

  for (const comment of comments) {
    const size = comment.text.length + 32;
    if (current.length > 0 && characters + size > maxChunkChars) {
      chunks.push(current);
      current = [];
      characters = 0;
    }
    current.push(comment);
    characters += size;
  }

  if (current.length > 0) chunks.push(current);
  return chunks;
}

export function estimateRequestCharacters(comments: IncomingComment[]): number {
  return comments.reduce((sum, comment) => sum + comment.text.length + 24, 0);
}
