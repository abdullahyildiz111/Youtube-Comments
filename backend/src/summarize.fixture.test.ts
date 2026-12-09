import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  DEFAULT_MAX_TOTAL_CHARS,
  estimateRequestCharacters,
  selectCommentsForModel,
} from './comment-budget.js';
import { buildPrompt } from './prompts.js';
import { resolveFallbackModelId } from './providers/catalog.js';
import { generateWithRetry } from './providers/generate.js';
import {
  __setGenerateForTests,
  requestChat,
  requestSummary,
} from './summarize.js';
import type { IncomingComment } from './types.js';

function makeComments(count: number): IncomingComment[] {
  const comments: IncomingComment[] = [];
  for (let index = 0; index < count; index += 1) {
    comments.push({
      text: `Viewer ${index}: ${'This section of the thread debates the editing, pacing, and claims. '.repeat(6)} #${index}`,
      isReply: index % 6 === 5,
      likeCount: String(Math.max(0, count - index)),
    });
  }
  return comments;
}

describe('large-thread summarizer fixtures', () => {
  afterEach(() => {
    __setGenerateForTests(null);
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.AI_FALLBACK_MODEL;
    delete process.env.SUMMARY_CHUNK_GAP_MS;
  });

  it('builds a bounded prompt from ~5,000 long comments', () => {
    const comments = makeComments(5_000);
    const budgeted = selectCommentsForModel(comments);
    assert.ok(budgeted.truncated);
    assert.ok(estimateRequestCharacters(budgeted.comments) <= DEFAULT_MAX_TOTAL_CHARS);

    const prompt = buildPrompt(
      {
        videoId: 'dQw4w9WgXcQ',
        videoTitle: 'Fixture video',
        comments,
        language: 'en',
        languageName: 'English',
      },
      budgeted.comments,
    );

    assert.match(prompt, /Captured comments: 5000/);
    assert.match(prompt, /Comments included in this summary:/);
    assert.ok(prompt.length < 200_000);
  });

  it('summarizes a large fixture through mocked providers', async () => {
    process.env.SUMMARY_CHUNK_GAP_MS = '0';
    const comments = makeComments(5_000);
    const calls: string[] = [];

    __setGenerateForTests(async (prompt, _language, format, modelId) => {
      calls.push(`${format}:${modelId ?? 'default'}:${prompt.length}`);
      if (format === 'paragraph') {
        return {
          text: 'Viewers mostly debate pacing and claims across the thread.',
          modelId: modelId || 'gemini:gemini-3.5-flash-lite',
          label: 'Mock Gemini',
        };
      }
      return {
        text: 'People ask about pacing.',
        modelId: modelId || 'gemini:gemini-3.5-flash-lite',
        label: 'Mock Gemini',
      };
    });

    const summary = await requestSummary({
      videoId: 'dQw4w9WgXcQ',
      videoTitle: 'Fixture video',
      comments,
      language: 'en',
      languageName: 'English',
      modelId: 'gemini:gemini-3.5-flash-lite',
    });

    assert.match(summary.summary, /pacing/);
    assert.equal(summary.model, 'Mock Gemini');
    assert.ok(summary.usedComments < comments.length);
    assert.ok(calls.length >= 1);

    const chat = await requestChat({
      videoId: 'dQw4w9WgXcQ',
      videoTitle: 'Fixture video',
      comments,
      language: 'en',
      languageName: 'English',
      question: 'What do people ask about?',
      history: [],
      modelId: 'gemini:gemini-3.5-flash-lite',
    });
    assert.match(chat.answer, /pacing/);
    assert.ok(chat.usedComments < comments.length);
  });

  it('falls over to a secondary model after primary quota errors', async () => {
    process.env.GEMINI_API_KEY = 'gemini-test';
    process.env.OPENAI_API_KEY = 'openai-test';
    process.env.AI_FALLBACK_MODEL = 'openai:gpt-4o-mini';

    assert.equal(
      resolveFallbackModelId('gemini:gemini-3.5-flash-lite'),
      'openai:gpt-4o-mini',
    );

    let openaiCalls = 0;
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            error: {
              message: 'You exceeded your current quota. PerDay quota.',
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('api.openai.com')) {
        openaiCalls += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: 'OpenAI fallback paragraph about the comments.',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as typeof fetch;

    try {
      const result = await generateWithRetry(
        'Summarize these comments in one paragraph.',
        'English',
        'paragraph',
        'gemini:gemini-3.5-flash-lite',
      );
      assert.match(result.text, /OpenAI fallback/);
      assert.equal(result.modelId, 'openai:gpt-4o-mini');
      assert.ok(openaiCalls >= 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
