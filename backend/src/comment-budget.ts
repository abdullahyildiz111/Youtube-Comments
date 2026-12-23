import type { IncomingComment } from './types.js';

// Every AI request is one Gemini call with at most this much comment text, so
// one request has a known maximum price. The limit is in UTF-8 bytes because
// they track tokens across languages far better than characters do: a Chinese
// character is three bytes and about one token, an English word is about one
// token for four or five bytes.
//
// The extension picks the comments (lib/comment-budget.ts, same numbers). This
// is the server-side guarantee for a request that did not come from it.
export const MAX_COMMENT_BYTES_TOTAL = 120_000;
export const MAX_COMMENT_CHARACTERS = 500;
// The line number, quotes and [reply] marker each comment gets in the prompt.
export const COMMENT_OVERHEAD_BYTES = 16;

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

/** Keeps comments from the start of the list until the budget is used up. */
export function limitComments(comments: IncomingComment[]): IncomingComment[] {
  const kept: IncomingComment[] = [];
  let bytes = 0;

  for (const comment of comments) {
    const text = trimComment(comment.text);
    const size = Buffer.byteLength(text, 'utf8') + COMMENT_OVERHEAD_BYTES;
    if (bytes + size > MAX_COMMENT_BYTES_TOTAL) break;
    kept.push({ text, isReply: comment.isReply });
    bytes += size;
  }

  return kept;
}
