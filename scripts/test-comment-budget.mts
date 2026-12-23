// Checks which comments the extension picks for an AI request.
//
//   node scripts/test-comment-budget.mts
import assert from 'node:assert/strict';
import * as server from '../backend/src/comment-budget.ts';
import * as extension from '../lib/comment-budget.ts';
import type { YouTubeComment } from '../lib/comments.ts';

const { selectCommentsForModel, DEFAULT_COMMENT_BYTES, COMMENT_OVERHEAD_BYTES } = extension;

const comment = (text: string, extra: Partial<YouTubeComment> = {}) =>
  ({ text, isReply: false, ...extra }) as YouTubeComment;

for (const name of ['MAX_COMMENT_CHARACTERS', 'COMMENT_OVERHEAD_BYTES'] as const) {
  assert.equal(extension[name], server[name], `${name} differs between extension and backend`);
}

// A thread that fits is sent whole and in order, minus comments without text.
assert.deepEqual(
  selectCommentsForModel([
    comment('second best', { topRank: 1 }),
    comment('a reply', { isReply: true }),
    comment('  '),
    comment('best', { topRank: 0 }),
  ], DEFAULT_COMMENT_BYTES),
  [
    { text: 'second best', isReply: false },
    { text: 'a reply', isReply: true },
    { text: 'best', isReply: false },
  ],
);
assert.deepEqual(selectCommentsForModel([], DEFAULT_COMMENT_BYTES), []);

for (const word of ['word ', 'слово ', '評論']) {
  // Listed newest first, so the highest ranked thread is the last one.
  const threads = 2_000;
  const listed: YouTubeComment[] = [];
  for (let index = 0; index < threads; index += 1) {
    const rank = threads - 1 - index;
    listed.push(comment(`T${rank} ${word.repeat(20)}`, { topRank: rank === 1 ? null : rank }));
    for (let reply = 0; reply < 8; reply += 1) {
      listed.push(comment(`R${rank}.${reply} ${word.repeat(20)}`, { isReply: true }));
    }
  }

  // With room for everything, everything goes.
  assert.equal(selectCommentsForModel(listed, 10_000_000).length, listed.length);

  const chosen = selectCommentsForModel(listed, DEFAULT_COMMENT_BYTES);
  const texts = chosen.map(({ text }) => text.split(' ')[0]!);
  const size = chosen.reduce(
    (sum, { text }) => sum + Buffer.byteLength(text) + COMMENT_OVERHEAD_BYTES,
    0,
  );

  assert.ok(size <= DEFAULT_COMMENT_BYTES, 'over budget');
  assert.ok(size > DEFAULT_COMMENT_BYTES * 0.98, 'budget left unused');
  assert.ok(texts.includes('T0') && texts.includes('T2'), 'best threads missing');
  assert.ok(!texts.includes('T1'), 'a comment YouTube never ranked came before ranked ones');
  assert.ok(!texts.includes(`T${threads - 1}`), 'worst thread was kept');
  assert.ok(texts.includes('R0.4') && !texts.includes('R0.5'), 'replies are not shared out');

  const share = chosen.filter(({ isReply }) => isReply).length / chosen.length;
  assert.ok(share > 0.15 && share < 0.4, `replies are ${share} of the sample`);

  const positions = chosen.map(({ text }) => listed.findIndex((entry) => entry.text.trim() === text));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), 'order changed');

  // The backend must not have to cut what the extension already fitted.
  assert.equal(server.limitComments(chosen, DEFAULT_COMMENT_BYTES).length, chosen.length);
}

console.log('comment budget: ok');
