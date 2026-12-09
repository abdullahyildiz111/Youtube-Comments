import {
  DEFAULT_CHUNK_CHARS,
  packCommentChunks,
  selectCommentsForModel,
} from './comment-budget.js';
import {
  buildChatChunkPrompt,
  buildChatMergePrompt,
  buildChatPrompt,
  buildChunkPrompt,
  buildMergePrompt,
  buildPrompt,
} from './prompts.js';
import { generateWithRetry } from './providers/generate.js';
import type { ChatRequest, IncomingComment, SummaryRequest } from './types.js';

const MAX_PARALLEL_CHUNKS = 2;

function chunkGapMs(): number {
  const configured = process.env.SUMMARY_CHUNK_GAP_MS;
  if (configured == null || configured === '') return 4_000;
  const parsed = Number(configured);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 4_000;
}

type GenerateFn = typeof generateWithRetry;
let generateImpl: GenerateFn = generateWithRetry;

/** Test-only hook so fixture suites can mock providers without live network calls. */
export function __setGenerateForTests(fn: GenerateFn | null): void {
  generateImpl = fn ?? generateWithRetry;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function mapChunksSequentially<T>(
  chunks: IncomingComment[][],
  mapper: (chunk: IncomingComment[], index: number) => Promise<T>,
): Promise<T[]> {
  const results: T[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    if (index > 0) await sleep(chunkGapMs());
    const chunk = chunks[index];
    if (!chunk) continue;
    results.push(await mapper(chunk, index));
  }
  return results;
}

/**
 * Bound concurrency without flooding free-tier RPM/TPM. Two workers is enough
 * for OpenAI-compatible providers; Gemini still benefits from the gap between
 * waves because mapChunksSequentially is used when only one chunk fits.
 */
async function mapChunksBounded<T>(
  chunks: IncomingComment[][],
  mapper: (chunk: IncomingComment[], index: number) => Promise<T>,
  concurrency = MAX_PARALLEL_CHUNKS,
): Promise<T[]> {
  if (chunks.length <= 1 || concurrency <= 1) {
    return mapChunksSequentially(chunks, mapper);
  }

  const results: T[] = new Array(chunks.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < chunks.length) {
      const index = nextIndex;
      nextIndex += 1;
      const chunk = chunks[index];
      if (!chunk) continue;
      if (index > 0) await sleep(chunkGapMs());
      results[index] = await mapper(chunk, index);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, chunks.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}

function budgetComments(comments: IncomingComment[]) {
  return selectCommentsForModel(comments, {
    maxCommentChars: Number(process.env.SUMMARY_MAX_COMMENT_CHARS) || undefined,
    maxTotalChars: Number(process.env.SUMMARY_MAX_TOTAL_CHARS) || undefined,
    maxComments: Number(process.env.SUMMARY_MAX_COMMENTS) || undefined,
  });
}

export async function requestSummary(
  request: SummaryRequest,
): Promise<{ summary: string; model: string; usedComments: number }> {
  const budgeted = budgetComments(request.comments);
  const chunks = packCommentChunks(
    budgeted.comments,
    Number(process.env.SUMMARY_CHUNK_CHARS) || DEFAULT_CHUNK_CHARS,
  );

  if (chunks.length <= 1) {
    const result = await generateImpl(
      buildPrompt(request, budgeted.comments),
      request.languageName,
      'paragraph',
      request.modelId,
    );
    return {
      summary: result.text,
      model: result.label,
      usedComments: budgeted.selectedCount,
    };
  }

  const partials = await mapChunksBounded(chunks, async (chunk, index) => {
    const startIndex =
      chunks.slice(0, index).reduce((sum, item) => sum + item.length, 0) + 1;
    const result = await generateImpl(
      buildChunkPrompt(request, chunk, index, chunks.length, startIndex),
      request.languageName,
      'paragraph',
      request.modelId,
    );
    return result.text;
  });

  const merged = await generateImpl(
    buildMergePrompt(request, partials),
    request.languageName,
    'paragraph',
    request.modelId,
  );

  return {
    summary: merged.text,
    model: merged.label,
    usedComments: budgeted.selectedCount,
  };
}

export async function requestChat(
  request: ChatRequest,
): Promise<{ answer: string; model: string; usedComments: number }> {
  const budgeted = budgetComments(request.comments);
  const chunks = packCommentChunks(
    budgeted.comments,
    Number(process.env.SUMMARY_CHUNK_CHARS) || DEFAULT_CHUNK_CHARS,
  );

  if (chunks.length <= 1) {
    const result = await generateImpl(
      buildChatPrompt(request, budgeted.comments),
      request.languageName,
      'answer',
      request.modelId,
    );
    return {
      answer: result.text,
      model: result.label,
      usedComments: budgeted.selectedCount,
    };
  }

  const notes = (
    await mapChunksBounded(chunks, async (chunk, index) => {
      const startIndex =
        chunks.slice(0, index).reduce((sum, item) => sum + item.length, 0) + 1;
      const result = await generateImpl(
        buildChatChunkPrompt(request, chunk, index, chunks.length, startIndex),
        request.languageName,
        'answer',
        request.modelId,
      );
      return result.text;
    })
  ).filter((note) => !/^none\.?$/i.test(note));

  if (notes.length === 0) {
    const result = await generateImpl(
      `The supplied comment notes are empty. In one sentence, tell the user in ${request.languageName} that the loaded comments do not contain enough information to answer this question: ${JSON.stringify(request.question)}`,
      request.languageName,
      'answer',
      request.modelId,
    );
    return {
      answer: result.text,
      model: result.label,
      usedComments: budgeted.selectedCount,
    };
  }

  const merged = await generateImpl(
    buildChatMergePrompt(request, notes),
    request.languageName,
    'answer',
    request.modelId,
  );

  return {
    answer: merged.text,
    model: merged.label,
    usedComments: budgeted.selectedCount,
  };
}
