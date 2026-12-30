import { generateText, priceCeiling, promptBytes, type AiDependencies } from './ai.js';
import { Allowance, type AllowanceSources, type Estimate } from './allowance.js';
import { FEWEST_BYTES_PER_TOKEN, halve, splitComments, type Chunk } from './chunks.js';
import type { AppConfig } from './config.js';
import { AiError, type AiErrorCode } from './errors.js';
import { parseNotes, renderNotes, type Notes } from './notes.js';
import {
  fromNotesPrompt,
  joinNotesPrompt,
  quickAnswerPrompt,
  READ_COMMENTS,
  takeNotesPrompt,
  wholeThreadPrompt,
  type ThreadRequest,
} from './prompts.js';
import type { AnswerFormat, ChatRequest } from './types.js';

// How long the notes on one chunk get at most, to know the price beforehand.
const NOTES_BYTES = 20_000;
// Below this, the size of a chunk is not what a model has a problem with.
const SMALLEST_CHUNK_BYTES = 20_000;

// Trying another chunk would end the same way.
const FATAL: ReadonlySet<AiErrorCode> = new Set([
  'CANCELLED',
  'DAILY_LIMIT',
  'MONTHLY_BUDGET',
  'ACCOUNT_BUDGET',
]);

export interface ReadingPlan extends Estimate {
  chunks: Chunk[];
}

export interface Reading {
  text: string;
  /** How many comments it is based on. */
  used: number;
  /** What the summary of a long thread was written from. Quick answers need it. */
  notes?: string;
}

export interface ReadingOptions {
  signal: AbortSignal;
  onProgress: (done: number, total: number) => void;
}

type Ai = AiDependencies & AllowanceSources;

const chunkBytes = (config: AppConfig) => config.aiChunkTokens * FEWEST_BYTES_PER_TOKEN;
const formatOf = (request: ThreadRequest): AnswerFormat =>
  'question' in request ? 'answer' : 'paragraph';

/** Splits a thread into what one call can read, and says what reading all of it takes at most. */
export function planReading(config: AppConfig, request: ThreadRequest): ReadingPlan {
  const maxBytes = chunkBytes(config);
  const chunks = splitComments(request.comments, maxBytes);
  const nothing: Chunk = { lines: [], count: 0, bytes: 0 };
  const price = (promptSize: number, format: AnswerFormat) =>
    priceCeiling(config, promptSize, format);

  if (chunks.length === 1) {
    const prompt = wholeThreadPrompt(request, chunks[0]!);
    return { chunks, calls: 1, ceiling: price(promptBytes(prompt), formatOf(request)) };
  }

  const aroundChunk = promptBytes(takeNotesPrompt(request, nothing));
  const aroundNotes = promptBytes(joinNotesPrompt(request, ''));
  const notesBytes = chunks.length * NOTES_BYTES;
  const joins = notesBytes > maxBytes ? Math.ceil(notesBytes / maxBytes) : 0;
  return {
    chunks,
    calls: chunks.length + joins + 1,
    ceiling:
      chunks.reduce((sum, { bytes }) => sum + price(aroundChunk + bytes, 'notes'), 0) +
      joins * price(aroundNotes + maxBytes, 'notes') +
      price(
        promptBytes(fromNotesPrompt(request, '')) + Math.min(notesBytes, maxBytes),
        formatOf(request),
      ),
  };
}

/**
 * Writes a summary or an answer. A thread that fits into one call takes one.
 * A longer one is read in chunks at the same time, each call takes notes on its
 * chunk, and a last call writes the text from all notes.
 */
export async function readThread(
  ai: Ai,
  request: ThreadRequest,
  plan: ReadingPlan,
  { signal: stopped, onProgress }: ReadingOptions,
): Promise<Reading> {
  const signal = AbortSignal.any([stopped, AbortSignal.timeout(ai.config.aiRunTimeoutMs)]);

  if (plan.chunks.length > 1 && 'question' in request && request.notes) {
    const answer = await answerFromNotes(ai, request, signal);
    if (answer) return { text: answer, used: request.comments.length };
  }

  const allowance = await Allowance.open(ai, plan);
  try {
    if (plan.chunks.length > 1) {
      return await readInParts({ ai, allowance, request, signal, onProgress }, plan.chunks);
    }
    const chunk = plan.chunks[0]!;
    try {
      const prompt = wholeThreadPrompt(request, chunk);
      const text = await generateText(ai, allowance, prompt, formatOf(request), { signal });
      return { text, used: chunk.count };
    } catch (error) {
      if (!isTooLong(error, chunk)) throw error;
      return await readInParts({ ai, allowance, request, signal, onProgress }, halve(chunk));
    }
  } finally {
    allowance.close();
  }
}

/** Null if the notes do not say enough to answer the question. */
async function answerFromNotes(
  ai: Ai,
  request: ChatRequest,
  signal: AbortSignal,
): Promise<string | null> {
  const prompt = quickAnswerPrompt(request);
  const ceiling = priceCeiling(ai.config, promptBytes(prompt), 'answer');
  const allowance = await Allowance.open(ai, { calls: 1, ceiling });
  try {
    const answer = await generateText(ai, allowance, prompt, 'answer', { signal });
    return answer.includes(READ_COMMENTS) ? null : answer;
  } finally {
    allowance.close();
  }
}

const isTooLong = (error: unknown, chunk: Chunk) =>
  error instanceof AiError &&
  error.code === 'TOO_LONG' &&
  chunk.lines.length > 1 &&
  chunk.bytes > SMALLEST_CHUNK_BYTES;

interface Run extends ReadingOptions {
  ai: Ai;
  allowance: Allowance;
  request: ThreadRequest;
}

async function readInParts(run: Run, chunks: Chunk[]): Promise<Reading> {
  const { ai, allowance, request, signal, onProgress } = run;
  const total = chunks.length + 1;
  let done = 0;
  let lastError: unknown;
  onProgress(done, total);

  const takeNotes = async (chunk: Chunk, signal: AbortSignal): Promise<Notes[]> => {
    try {
      const prompt = takeNotesPrompt(request, chunk);
      const answer = await generateText(ai, allowance, prompt, 'notes', { signal, patient: true });
      return [parseNotes(answer, chunk.count)!];
    } catch (error) {
      if (!(error instanceof AiError) || signal.aborted || FATAL.has(error.code)) throw error;
      // A service that refuses a chunk because of a single comment returns nothing,
      // so smaller parts help there too.
      const canSplit = error.code === 'EMPTY' && chunk.bytes > SMALLEST_CHUNK_BYTES;
      if (isTooLong(error, chunk) || (canSplit && chunk.lines.length > 1)) {
        const [first, second] = halve(chunk);
        return [...(await takeNotes(first, signal)), ...(await takeNotes(second, signal))];
      }
      console.error(`${chunk.count} comments were skipped`, error);
      lastError = error;
      return [];
    }
  };

  const taken = await inParallel(chunks, ai.config.aiMaxConcurrent, signal, async (chunk, signal) => {
    const notes = await takeNotes(chunk, signal);
    done += 1;
    onProgress(done, total);
    return notes;
  });
  const used = taken.flat().reduce((sum, { comments }) => sum + comments, 0);
  // Leaving out a few is said with the result. Without most of them it would be wrong.
  if (used < request.comments.length / 2) throw lastError;

  const notes = renderNotes(await joinNotes(run, taken.flat()));
  const text = await generateText(
    ai,
    allowance,
    fromNotesPrompt(request, notes),
    formatOf(request),
    { signal, patient: true },
  );
  return { text, used, notes: 'question' in request ? undefined : notes };
}

/** Makes fewer notes out of many until one call can read them. Most threads need none of it. */
async function joinNotes(run: Run, parts: Notes[]): Promise<Notes[]> {
  const { ai, allowance, request, signal } = run;
  const maxBytes = chunkBytes(ai.config);
  const size = (notes: Notes[]) => Buffer.byteLength(renderNotes(notes));
  if (parts.length < 2 || size(parts) <= maxBytes) return parts;

  const groups: Notes[][] = [[]];
  for (const part of parts) {
    const group = groups.at(-1)!;
    // Two at least, or there would be as many as before.
    if (group.length >= 2 && size([...group, part]) > maxBytes) groups.push([part]);
    else group.push(part);
  }
  const joined = await inParallel(groups, ai.config.aiMaxConcurrent, signal, async (group, signal) => {
    if (group.length === 1) return group[0]!;
    const prompt = joinNotesPrompt(request, renderNotes(group));
    const answer = await generateText(ai, allowance, prompt, 'notes', { signal, patient: true });
    return parseNotes(answer, group.reduce((sum, { comments }) => sum + comments, 0))!;
  });
  return joinNotes(run, joined);
}

/**
 * Works on `limit` items at a time and returns the results in order. The first
 * failure stops the rest, and nothing is running any more when this returns.
 */
async function inParallel<T, R>(
  items: T[],
  limit: number,
  signal: AbortSignal,
  work: (item: T, signal: AbortSignal) => Promise<R>,
): Promise<R[]> {
  const stop = new AbortController();
  const either = AbortSignal.any([signal, stop.signal]);
  const results: R[] = new Array(items.length);
  let next = 0;
  let failure: { error: unknown } | undefined;

  const worker = async () => {
    while (next < items.length && !failure) {
      const index = next;
      next += 1;
      try {
        results[index] = await work(items[index]!, either);
      } catch (error) {
        failure ??= { error };
        stop.abort();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw failure.error;
  return results;
}
