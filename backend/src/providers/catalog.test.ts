import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  assertAllowedModelId,
  listAvailableModels,
  resolveDefaultModelId,
  resolveFallbackModelId,
} from './catalog.js';

const ENV_KEYS = [
  'GEMINI_API_KEY',
  'OPENROUTER_API_KEY',
  'DEEPSEEK_API_KEY',
  'GROQ_API_KEY',
  'OPENAI_API_KEY',
  'DEFAULT_AI_MODEL',
  'GEMINI_MODEL',
  'AI_FALLBACK_MODEL',
] as const;

const original = new Map<string, string | undefined>();

function clearProviderEnv(): void {
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
}

describe('provider catalog', () => {
  beforeEach(() => {
    for (const key of ENV_KEYS) {
      original.set(key, process.env[key]);
    }
    clearProviderEnv();
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = original.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('lists only providers with configured API keys', () => {
    process.env.GEMINI_API_KEY = 'gemini-test';
    process.env.OPENROUTER_API_KEY = 'openrouter-test';

    const models = listAvailableModels();
    assert.ok(models.some((model) => model.provider === 'gemini'));
    assert.ok(models.some((model) => model.provider === 'openrouter'));
    assert.ok(!models.some((model) => model.provider === 'openai'));
  });

  it('resolves the default Gemini model when available', () => {
    process.env.GEMINI_API_KEY = 'gemini-test';
    assert.equal(resolveDefaultModelId(), 'gemini:gemini-3.5-flash-lite');
  });

  it('falls back to another configured provider on quota', () => {
    process.env.GEMINI_API_KEY = 'gemini-test';
    process.env.OPENAI_API_KEY = 'openai-test';

    const fallback = resolveFallbackModelId('gemini:gemini-3.5-flash-lite');
    assert.ok(fallback);
    assert.match(fallback!, /^openai:/);
  });

  it('honors AI_FALLBACK_MODEL when that provider is configured', () => {
    process.env.GEMINI_API_KEY = 'gemini-test';
    process.env.GROQ_API_KEY = 'groq-test';
    process.env.AI_FALLBACK_MODEL = 'groq:llama-3.1-8b-instant';

    assert.equal(
      resolveFallbackModelId('gemini:gemini-3.5-flash-lite'),
      'groq:llama-3.1-8b-instant',
    );
  });

  it('rejects models whose provider key is missing', () => {
    process.env.GEMINI_API_KEY = 'gemini-test';
    const result = assertAllowedModelId('openai:gpt-4o-mini');
    assert.equal(typeof result, 'string');
  });

  it('accepts allowlisted configured models', () => {
    process.env.OPENAI_API_KEY = 'openai-test';
    const result = assertAllowedModelId('openai:gpt-4o-mini');
    assert.equal(typeof result, 'object');
    if (typeof result !== 'object') return;
    assert.equal(result.id, 'openai:gpt-4o-mini');
  });
});
