import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_MAX_TOTAL_CHARS,
  estimateRequestCharacters,
  packCommentChunks,
  parseLikeCount,
  selectCommentsForModel,
  trimCommentText,
} from './comment-budget.js';
import type { IncomingComment } from './types.js';

function makeComments(count: number): IncomingComment[] {
  const comments: IncomingComment[] = [];
  for (let index = 0; index < count; index += 1) {
    const isReply = index % 5 === 4;
    comments.push({
      text: `Comment ${index} ${'word '.repeat(40)} long filler about the video topic ${index}`,
      isReply,
      likeCount: isReply ? String((count - index) % 50) : String(count - index),
    });
  }
  return comments;
}

describe('comment-budget', () => {
  it('parses abbreviated like counts', () => {
    assert.equal(parseLikeCount('1.2K'), 1_200);
    assert.equal(parseLikeCount('3M'), 3_000_000);
    assert.equal(parseLikeCount('42'), 42);
  });

  it('trims long comments with an ellipsis', () => {
    assert.equal(trimCommentText('abcdefghij', 5), 'abcd…');
  });

  it('samples ~5,000 long comments under the total character budget', () => {
    const comments = makeComments(5_000);
    const rawChars = estimateRequestCharacters(comments);
    assert.ok(rawChars > DEFAULT_MAX_TOTAL_CHARS);

    const budgeted = selectCommentsForModel(comments);
    assert.equal(budgeted.originalCount, 5_000);
    assert.ok(budgeted.truncated);
    assert.ok(budgeted.selectedCount < 5_000);
    assert.ok(budgeted.selectedCount > 50);
    assert.ok(estimateRequestCharacters(budgeted.comments) <= DEFAULT_MAX_TOTAL_CHARS);

    const selectedTops = new Set(
      budgeted.comments
        .filter((comment) => !comment.isReply)
        .map((comment) => comment.text),
    );
    assert.ok(selectedTops.has(comments[0]!.text));
    assert.ok(!selectedTops.has(comments[comments.length - 2]!.text));

    const chunks = packCommentChunks(budgeted.comments, 80_000);
    assert.ok(chunks.length >= 1);
    assert.ok(chunks.length <= 3);
  });

  it('keeps short threads intact', () => {
    const comments = Array.from({ length: 20 }, (_, index) => ({
      text: `Short comment ${index}`,
      isReply: false,
      likeCount: String(index),
    }));
    const budgeted = selectCommentsForModel(comments);
    assert.equal(budgeted.selectedCount, 20);
    assert.equal(budgeted.truncated, false);
  });
});
