import { shorten } from './text.js';
import type { IncomingComment } from './types.js';

// No common alphabet comes close to this many tokens for its bytes, so text of
// a known size has a known most number of tokens, in every language.
export const FEWEST_BYTES_PER_TOKEN = 2;

// A parent that is only repeated to explain its replies does not need to be whole.
const REPEATED_PARENT_CHARACTERS = 300;

/** A part of a thread that one AI call reads. */
export interface Chunk {
  /** Comments as the AI sees them, one per line. */
  lines: string[];
  /** Comments in it. A parent repeated from the chunk before does not count again. */
  count: number;
  bytes: number;
}

export const lineBytes = (line: string) => Buffer.byteLength(line) + 1;

function commentLine(comment: IncomingComment, thread: number, note = ''): string {
  const mark = comment.isReply ? '>' : `${thread}.`;
  const likes = comment.likes ? ` [${comment.likes}]` : '';
  // One line each, so that no comment can pass itself off as several.
  return `${mark}${note}${likes} ${comment.text.replace(/\s+/g, ' ')}`;
}

/**
 * Puts every comment into chunks of at most `maxBytes`, in order and of about
 * the same size. `comments` lists each parent followed by its replies, and a
 * thread is only cut when it does not fit into one chunk. Its parent is then
 * repeated, because replies make little sense without it.
 */
export function splitComments(comments: IncomingComment[], maxBytes: number): Chunk[] {
  const threads: Array<{ lines: string[]; bytes: number; repeatedParent?: string }> = [];
  let total = 0;
  comments.forEach((comment, index) => {
    if (!comment.isReply || index === 0) {
      threads.push({
        lines: [],
        bytes: 0,
        repeatedParent: comment.isReply
          ? undefined
          : commentLine(
              { ...comment, text: shorten(comment.text, REPEATED_PARENT_CHARACTERS) },
              threads.length + 1,
              ' (repeated)',
            ),
      });
    }
    const thread = threads.at(-1)!;
    const line = commentLine(comment, threads.length);
    thread.lines.push(line);
    thread.bytes += lineBytes(line);
    total += lineBytes(line);
  });

  // Equal parts take equally long, and none of them is a leftover of ten comments.
  const target = total / Math.ceil(total / maxBytes);
  const chunks: Chunk[] = [];
  let chunk: Chunk = { lines: [], count: 0, bytes: 0 };
  const add = (line: string, counts = 1) => {
    chunk.lines.push(line);
    chunk.count += counts;
    chunk.bytes += lineBytes(line);
  };
  const close = () => {
    if (chunk.count > 0) chunks.push(chunk);
    chunk = { lines: [], count: 0, bytes: 0 };
  };

  for (const { lines, bytes, repeatedParent } of threads) {
    const fitsAlone = bytes <= maxBytes;
    if (chunk.bytes >= target || (fitsAlone && chunk.bytes + bytes > maxBytes)) close();
    lines.forEach((line, index) => {
      if (chunk.count > 0 && chunk.bytes + lineBytes(line) > maxBytes) {
        close();
        if (index > 0 && repeatedParent) add(repeatedParent, 0);
      }
      add(line);
    });
  }
  close();
  return chunks;
}

/** For a model that turned out to read less than it was given. */
export function halve(chunk: Chunk): [Chunk, Chunk] {
  const middle = Math.ceil(chunk.lines.length / 2);
  const part = (lines: string[], count: number): Chunk => ({
    lines,
    count,
    bytes: lines.reduce((sum, line) => sum + lineBytes(line), 0),
  });
  const repeated = chunk.lines.length - chunk.count;
  return [
    part(chunk.lines.slice(0, middle), middle - repeated),
    part(chunk.lines.slice(middle), chunk.lines.length - middle),
  ];
}
