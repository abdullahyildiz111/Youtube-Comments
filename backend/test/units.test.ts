import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AiGate } from '../src/ai-gate.js';
import { clientKey, resolveClientIp } from '../src/client-ip.js';
import {
  COMMENT_OVERHEAD_BYTES,
  MAX_COMMENT_CHARACTERS,
  limitComments,
  trimComment,
} from '../src/comment-budget.js';
import { readConfig } from '../src/config.js';
import { AiError } from '../src/errors.js';
import { MinuteLimiter, UsageCounter } from '../src/limits.js';

const isError = (code: string) => (error: unknown) =>
  error instanceof AiError && error.code === code;

describe('client address', () => {
  it('believes only what our own proxy appended', () => {
    assert.equal(resolveClientIp('172.18.0.2', '6.6.6.6, 203.0.113.9', 1), '203.0.113.9');
    assert.equal(resolveClientIp('::ffff:10.0.0.4', '203.0.113.9', 1), '203.0.113.9');
    assert.equal(resolveClientIp('10.0.0.4', '6.6.6.6, 203.0.113.9, 198.51.100.7', 2), '203.0.113.9');
  });

  it('ignores the header on a direct connection from the internet', () => {
    assert.equal(resolveClientIp('203.0.113.9', '6.6.6.6', 1), '203.0.113.9');
  });

  it('falls back to the socket when the header is missing, junk or untrusted', () => {
    assert.equal(resolveClientIp('10.0.0.4', undefined, 1), '10.0.0.4');
    assert.equal(resolveClientIp('10.0.0.4', 'not-an-ip', 1), '10.0.0.4');
    assert.equal(resolveClientIp('10.0.0.4', '203.0.113.9', 0), '10.0.0.4');
    assert.equal(resolveClientIp(undefined, undefined, 1), 'unknown');
  });

  it('counts a whole IPv6 /64 as one client', () => {
    assert.equal(clientKey('2001:db8:1:2:aaaa::1'), clientKey('2001:0db8:0001:0002:bbbb:1:2:3'));
    assert.notEqual(clientKey('2001:db8:1:2::1'), clientKey('2001:db8:1:3::1'));
    assert.equal(clientKey('2001:db8::1'), '2001:db8:0:0::/64');
    assert.equal(clientKey('203.0.113.9'), '203.0.113.9');
  });
});

describe('comment budget', () => {
  const size = (comments: Array<{ text: string }>) =>
    comments.reduce((sum, { text }) => sum + Buffer.byteLength(text) + COMMENT_OVERHEAD_BYTES, 0);

  it('stays inside the budget in every alphabet', () => {
    for (const word of ['word ', 'слово ', '評論', 'تعليق ', '😀']) {
      const comments = Array.from({ length: 9_000 }, () => ({
        text: word.repeat(30),
        isReply: false,
      }));
      const kept = limitComments(comments, 120_000);
      assert.ok(kept.length > 100 && kept.length < comments.length, word);
      assert.ok(size(kept) <= 120_000, word);
    }
  });

  it('leaves a small thread alone', () => {
    const comments = [
      { text: 'First', isReply: false },
      { text: 'Second', isReply: true },
    ];
    assert.deepEqual(limitComments(comments, 120_000), comments);
  });

  it('shortens one very long comment without breaking an emoji', () => {
    const trimmed = trimComment('😀'.repeat(MAX_COMMENT_CHARACTERS));
    assert.ok(trimmed.length <= MAX_COMMENT_CHARACTERS);
    assert.ok(trimmed.isWellFormed());
    assert.ok(trimmed.endsWith('…'));
  });
});

describe('limits', () => {
  it('opens a new window after a minute', () => {
    const limiter = new MinuteLimiter(2);
    assert.deepEqual([0, 1, 2].map((now) => limiter.allow('a', now)), [true, true, false]);
    assert.equal(limiter.allow('b', 3), true);
    assert.equal(limiter.allow('a', 60_001), true);
  });

  it('starts again at midnight UTC and gives refunds', () => {
    const counter = new UsageCounter(1);
    const evening = Date.parse('2026-12-23T23:59:59Z');
    assert.equal(counter.take('a', evening), true);
    assert.equal(counter.take('a', evening), false);
    counter.refund('a', evening);
    assert.equal(counter.take('a', evening), true);
    assert.equal(counter.take('a', evening + 1_000), true);
  });

  it('can count per month', () => {
    const counter = new UsageCounter(1, 'month');
    assert.equal(counter.take('a', Date.parse('2026-12-01T00:00:00Z')), true);
    assert.equal(counter.take('a', Date.parse('2026-12-31T23:59:59Z')), false);
    assert.equal(counter.take('a', Date.parse('2027-01-01T00:00:00Z')), true);
  });
});

describe('config', () => {
  it('falls back to safe values when a setting is not a usable number', () => {
    const config = readConfig({ DAILY_AI_CALL_LIMIT: 'lots', AI_MAX_CONCURRENT: '0', AI_REQUEST_GAP_MS: '0' });
    assert.equal(config.dailyAiCallLimit, 500);
    assert.equal(config.aiMaxConcurrent, 4);
    assert.equal(config.aiRequestGapMs, 0);
  });

  it('finds the service and its key from the name of the model', () => {
    const keys = { GEMINI_API_KEY: 'google', OPENROUTER_API_KEY: 'router' };
    const pick = (env: NodeJS.ProcessEnv) => {
      const { aiProvider, aiModel, aiApiKey } = readConfig({ ...keys, ...env });
      return [aiProvider, aiModel, aiApiKey];
    };
    assert.deepEqual(pick({}), ['gemini', 'gemini-3.5-flash-lite', 'google']);
    assert.deepEqual(pick({ GEMINI_MODEL: 'gemini-x' }), ['gemini', 'gemini-x', 'google']);
    assert.deepEqual(pick({ GEMINI_MODEL: 'gemini-x', AI_MODEL: 'openai/gpt-6-luna' }), [
      'openrouter',
      'openai/gpt-6-luna',
      'router',
    ]);
    assert.deepEqual(pick({ AI_MODEL: '../../x y' }), ['gemini', 'gemini-3.5-flash-lite', 'google']);
  });

  it('keeps the size of a request within what the server can hold', () => {
    assert.equal(readConfig({}).commentBytes, 120_000);
    assert.equal(readConfig({ AI_COMMENT_BYTES: '700000' }).commentBytes, 700_000);
    assert.equal(readConfig({ AI_COMMENT_BYTES: '9000000' }).commentBytes, 1_000_000);
  });
});

describe('AI gate', () => {
  const options = { maxConcurrent: 2, gapMs: 0, maxQueue: 10, maxWaitMs: 1_000 };

  it('never runs more than the limit, and keeps the order', async () => {
    const gate = new AiGate(options);
    const started: number[] = [];
    let running = 0;
    let peak = 0;
    await Promise.all(
      [0, 1, 2, 3, 4, 5].map((id) =>
        gate.run(async () => {
          started.push(id);
          peak = Math.max(peak, (running += 1));
          await sleep(15);
          running -= 1;
        }),
      ),
    );
    assert.deepEqual(started, [0, 1, 2, 3, 4, 5]);
    assert.equal(peak, 2);
  });

  it('spaces out starts', async () => {
    const gate = new AiGate({ ...options, gapMs: 40 });
    const begin = Date.now();
    await Promise.all([0, 1, 2].map(() => gate.run(async () => undefined)));
    assert.ok(Date.now() - begin >= 78);
  });

  it('turns away a request that would wait too long, without delaying the rest', async () => {
    const gate = new AiGate({ ...options, maxConcurrent: 1, maxQueue: 1 });
    const first = gate.run(() => sleep(60));
    const second = gate.run(async () => 'second');
    const begin = Date.now();
    await assert.rejects(gate.run(async () => 'third'), isError('BUSY'));
    assert.ok(Date.now() - begin < 30);
    await first;
    assert.equal(await second, 'second');
    assert.equal(await gate.run(async () => 'later'), 'later');
  });

  it('gives up on a slot that never frees', async () => {
    const gate = new AiGate({ ...options, maxConcurrent: 1, maxWaitMs: 40 });
    const slow = gate.run(() => sleep(150));
    await assert.rejects(gate.run(async () => undefined), isError('BUSY'));
    await slow;
  });

  it('fails waiting requests at once during a long pause, then recovers', async () => {
    const gate = new AiGate({ ...options, maxConcurrent: 1, maxWaitMs: 100 });
    const slow = gate.run(() => sleep(50));
    const waiting = gate.run(async () => undefined);
    const outcome = assert.rejects(waiting, isError('BUSY'));
    gate.pause(200);
    await outcome;
    await slow;
    await assert.rejects(gate.run(async () => undefined), isError('BUSY'));
    await sleep(210);
    assert.equal(await gate.run(async () => 'ok'), 'ok');
  });

  it('drops a request whose user has gone, and frees the slot after a failure', async () => {
    const gate = new AiGate({ ...options, maxConcurrent: 1 });
    const failing = gate.run(async () => {
      await sleep(20);
      throw new Error('boom');
    });
    const controller = new AbortController();
    const gone = gate.run(async () => assert.fail('must not run'), controller.signal);
    controller.abort();
    await assert.rejects(gone, isError('CANCELLED'));
    await assert.rejects(failing, /boom/);
    assert.equal(await gate.run(async () => 'ok'), 'ok');
  });
});
