import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { app } from './index.js';
import { __setGenerateForTests } from './summarize.js';
import type { IncomingComment } from './types.js';

function makeComments(count: number): IncomingComment[] {
  return Array.from({ length: count }, (_, index) => ({
    text: `HTTP fixture comment ${index} ${'discussion '.repeat(30)}`,
    isReply: index % 4 === 3,
    likeCount: String(count - index),
  }));
}

describe('backend HTTP handling for large payloads', () => {
  afterEach(() => {
    __setGenerateForTests(null);
    delete process.env.GEMINI_API_KEY;
    delete process.env.SUMMARY_CHUNK_GAP_MS;
  });

  it('accepts a large summarize request and returns a mocked summary', async () => {
    process.env.GEMINI_API_KEY = 'gemini-test';
    process.env.SUMMARY_CHUNK_GAP_MS = '0';
    __setGenerateForTests(async () => ({
      text: 'A concise summary of the large fixture thread.',
      modelId: 'gemini:gemini-3.5-flash-lite',
      label: 'Gemini 3.5 Flash-Lite',
    }));

    const response = await app.request('/summarize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        videoId: 'dQw4w9WgXcQ',
        videoTitle: 'Large fixture',
        language: 'en',
        modelId: 'gemini:gemini-3.5-flash-lite',
        comments: makeComments(5_000),
      }),
    });

    assert.equal(response.status, 200);
    const payload = (await response.json()) as {
      summary?: string;
      commentCount?: number;
      usedComments?: number;
      model?: string;
    };
    assert.match(payload.summary || '', /concise summary/i);
    assert.equal(payload.commentCount, 5_000);
    assert.ok((payload.usedComments || 0) < 5_000);
    assert.equal(payload.model, 'Gemini 3.5 Flash-Lite');
  });

  it('lists only configured models', async () => {
    process.env.GEMINI_API_KEY = 'gemini-test';
    const response = await app.request('/models');
    assert.equal(response.status, 200);
    const payload = (await response.json()) as {
      models?: Array<{ id: string; provider: string }>;
      defaultModel?: string;
    };
    assert.ok(payload.models?.some((model) => model.provider === 'gemini'));
    assert.ok(!payload.models?.some((model) => model.provider === 'openai'));
    assert.equal(payload.defaultModel, 'gemini:gemini-3.5-flash-lite');
  });
});
