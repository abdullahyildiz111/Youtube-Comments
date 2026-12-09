import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_TOTAL_CHARS,
  selectCommentsForModel,
} from '../lib/comment-budget.ts';
import type { YouTubeComment } from '../lib/comments.ts';

function comment(index: number, likes: number, isReply = false): YouTubeComment {
  return {
    id: `c-${index}`,
    author: `user${index}`,
    authorUrl: null,
    avatarUrl: null,
    text: `Extension fixture ${index} ${'discussion '.repeat(40)}`,
    publishedAt: '',
    permalink: null,
    likeCount: String(likes),
    replyCount: null,
    parentId: isReply ? 'c-0' : null,
    isReply,
    isPinned: index === 0,
    pinnedLabel: index === 0 ? 'Pinned' : null,
    isCreatorHearted: false,
    featured: true,
  };
}

const comments = Array.from({ length: 5_000 }, (_, index) =>
  comment(index, 5_000 - index, index % 5 === 4),
);

const budgeted = selectCommentsForModel(comments);
assert.equal(budgeted.originalCount, 5_000);
assert.ok(budgeted.truncated);
assert.ok(budgeted.selectedCount < 5_000);
assert.ok(
  budgeted.comments.reduce((sum, item) => sum + item.text.length, 0) <=
    DEFAULT_MAX_TOTAL_CHARS,
);
assert.ok(budgeted.comments.some((item) => item.text.includes('Extension fixture 0')));

console.log(
  `comment-budget ok: selected ${budgeted.selectedCount}/${budgeted.originalCount}`,
);
