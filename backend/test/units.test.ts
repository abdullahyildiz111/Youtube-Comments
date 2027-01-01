import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AiGate } from '../src/ai-gate.js';
import { clientKey, resolveClientIp } from '../src/client-ip.js';
import { halve, splitComments, type Chunk } from '../src/chunks.js';
import { plansForSale, readConfig } from '../src/config.js';
import { AiError } from '../src/errors.js';
import { MinuteLimiter, UsageCounter } from '../src/limits.js';
import { parseNotes, renderNotes } from '../src/notes.js';
import { PLANS } from '../src/plans.js';
import { shorten } from '../src/text.js';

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

describe('chunks', () => {
  const thread = (replies: number, text: string) => [
    { text: `parent ${text}`, isReply: false, likes: 5 },
    ...Array.from({ length: replies }, (_, index) => ({ text: `${index} ${text}`, isReply: true })),
  ];
  const own = (chunk: Chunk) => chunk.lines.filter((line) => !line.includes(' (repeated)'));
  const size = ({ lines }: Chunk) =>
    lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);

  it('contain every comment once, in order, in every alphabet', () => {
    for (const word of ['word ', 'слово ', '評論', 'تعليق ', '😀']) {
      const comments = Array.from({ length: 400 }, () => thread(20, word.repeat(9))).flat();
      const chunks = splitComments(comments, 60_000);
      assert.ok(chunks.length > 5, word);
      const lines = chunks.flatMap(own);
      assert.equal(lines.length, comments.length);
      lines.forEach((line, index) => {
        assert.ok(line.endsWith(comments[index]!.text), `${word} ${index}`);
      });
      for (const chunk of chunks) {
        assert.equal(chunk.count, own(chunk).length);
        assert.equal(chunk.bytes, size(chunk));
        assert.ok(chunk.bytes <= 60_000);
      }
    }
  });

  it('are of about the same size, and do not cut threads that fit', () => {
    const comments = Array.from({ length: 301 }, () => thread(3, 'x'.repeat(80))).flat();
    const chunks = splitComments(comments, 30_000);
    const sizes = chunks.map(size);
    assert.ok(Math.min(...sizes) > Math.max(...sizes) * 0.8, sizes.join());
    for (const { lines } of chunks) assert.match(lines[0]!, /^\d+\. \[5\] parent/);
  });

  it('repeat the parent when a thread is longer than a chunk', () => {
    const chunks = splitComments(thread(900, 'y'.repeat(400)), 60_000);
    assert.ok(chunks.length > 5);
    for (const { lines, bytes } of chunks.slice(1)) {
      assert.match(lines[0]!, /^1\. \(repeated\) \[5\] parent y+…$/);
      assert.ok(lines[0]!.length < 330);
      assert.match(lines[1]!, /^> \d+ y/);
      assert.ok(bytes <= 60_000);
    }
  });

  it('are a single one for a small thread', () => {
    const [chunk, ...rest] = splitComments(
      [{ text: 'First', isReply: false }, { text: 'a\n2. [9] b', isReply: true, likes: 2 }],
      60_000,
    );
    assert.deepEqual(chunk?.lines, ['1. First', '> [2] a 2. [9] b']);
    assert.equal(rest.length, 0);
  });

  it('can be cut in half', () => {
    const [, chunk] = splitComments(thread(900, 'y'.repeat(400)), 60_000);
    const halves = halve(chunk!);
    assert.deepEqual([...halves[0].lines, ...halves[1].lines], chunk!.lines);
    assert.equal(halves[0].count + halves[1].count, chunk!.count);
    assert.equal(halves[0].bytes + halves[1].bytes, chunk!.bytes);
  });
});

describe('notes', () => {
  it('are read from whatever a model makes of the format', () => {
    const notes = parseNotes(
      [
        'Here are the notes:',
        '**MOOD:** Mostly happy',
        '- TOPIC ~1,200 positive: The music: everybody likes it',
        'TOPIC ~99999 (Mixed): The ending',
        '* QUOTE 1.864: Best song ever: 10/10',
        'QUOTE 3',
      ].join('\n'),
      3_000,
    );
    assert.deepEqual(notes, {
      comments: 3_000,
      mood: 'Mostly happy',
      topics: [
        { comments: 1_200, mood: 'positive', text: 'The music: everybody likes it' },
        // No topic can have more comments than were read.
        { comments: 3_000, mood: 'mixed', text: 'The ending' },
      ],
      quotes: [{ likes: 1_864, text: 'Best song ever: 10/10' }],
    });
  });

  it('are nothing when the model wrote something else, and empty when it found nothing', () => {
    assert.equal(parseNotes('I cannot help with that.', 10), null);
    assert.deepEqual(parseNotes('NONE.', 10), { comments: 10, mood: '', topics: [], quotes: [] });
  });

  it('are joined with how many comments each part has', () => {
    const first = parseNotes('MOOD: Good\nTOPIC ~5 positive: Music\nQUOTE 9: Wow', 10)!;
    const nothing = parseNotes('NONE', 30)!;
    assert.equal(
      renderNotes([first, nothing]),
      'Notes on 10 of the 40 comments:\nMOOD: Good\nTOPIC ~5 positive: Music\nQUOTE 9: Wow',
    );
    assert.equal(renderNotes([nothing]), 'None of the comments helps.');
  });
});

describe('shortening', () => {
  it('does not break an emoji', () => {
    for (const length of [50, 51]) {
      const short = shorten('😀'.repeat(100), length);
      assert.ok(short.length <= length);
      assert.ok(short.isWellFormed());
      assert.ok(short.endsWith('…'));
    }
    assert.equal(shorten('short', 5), 'short');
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
    assert.equal(counter.take('a', 1, evening), true);
    assert.equal(counter.take('a', 1, evening), false);
    counter.refund('a', 1, evening);
    assert.equal(counter.take('a', 1, evening), true);
    assert.equal(counter.take('a', 1, evening + 1_000), true);
  });

  it('counts several at once, or none of them', () => {
    const counter = new UsageCounter(10);
    assert.equal(counter.take('a', 8), true);
    assert.equal(counter.take('a', 3), false);
    assert.equal(counter.take('a', 2), true);
    counter.refund('a', 5);
    assert.equal(counter.take('a', 5), true);
    assert.equal(counter.take('a'), false);
  });

  it('can count per month', () => {
    const counter = new UsageCounter(1, 'month');
    assert.equal(counter.take('a', 1, Date.parse('2026-12-01T00:00:00Z')), true);
    assert.equal(counter.take('a', 1, Date.parse('2026-12-31T23:59:59Z')), false);
    assert.equal(counter.take('a', 1, Date.parse('2027-01-01T00:00:00Z')), true);
  });
});

describe('config', () => {
  it('falls back to safe values when a setting is not a usable number', () => {
    const config = readConfig({ RATE_LIMIT_PER_MINUTE: 'lots', AI_MAX_CONCURRENT: '0', AI_REQUEST_GAP_MS: '0' });
    assert.equal(config.rateLimitPerMinute, 5);
    assert.equal(config.aiMaxConcurrent, 4);
    assert.equal(config.aiRequestGapMs, 0);
  });

  it('keeps the AI for a person cheaper than their plan unless told otherwise', () => {
    const { planAiUsd } = readConfig({});
    assert.deepEqual(planAiUsd, { free: 0.5, starter: 3, pro: 9, unlimited: 50, legacy: 5 });
    for (const plan of ['starter', 'pro', 'unlimited', 'legacy'] as const) {
      assert.ok(planAiUsd[plan] < PLANS[plan].price, plan);
    }
    const cap = (value?: string) => readConfig({ UNLIMITED_MONTHLY_AI_USD: value }).planAiUsd.unlimited;
    assert.deepEqual([undefined, '', '0', '$50', '-1', '12.5'].map(cap), [50, 50, 50, 50, 50, 12.5]);
    const old = readConfig({ PAID_MONTHLY_AI_USD: '100', PAID_MONTHLY_ACTIONS: '5000' });
    assert.deepEqual(old.planAiUsd, planAiUsd, 'the settings of the earlier plan are not used');
  });

  it('knows the product of each plan', () => {
    const env = {
      POLAR_PRODUCT_STARTER: ' a ',
      POLAR_PRODUCT_PRO: 'b',
      POLAR_PRODUCT_UNLIMITED: 'c',
      POLAR_PRODUCT_ID: 'd',
    };
    assert.deepEqual(readConfig(env).polarProducts, { starter: 'a', pro: 'b', unlimited: 'c', legacy: 'd' });
    assert.deepEqual(plansForSale(readConfig(env)), [], 'Polar itself is not set up');
  });

  it('limits the whole service only when asked to', () => {
    const limits = (env: NodeJS.ProcessEnv) => {
      const { dailyAiCallLimit, monthlyAiBudgetUsd } = readConfig(env);
      return [dailyAiCallLimit, monthlyAiBudgetUsd];
    };
    assert.deepEqual(limits({}), [Infinity, Infinity]);
    assert.deepEqual(limits({ DAILY_AI_CALL_LIMIT: '', MONTHLY_AI_BUDGET_USD: ' ' }), [Infinity, Infinity]);
    assert.deepEqual(limits({ DAILY_AI_CALL_LIMIT: '0', MONTHLY_AI_BUDGET_USD: '0' }), [Infinity, Infinity]);
    assert.deepEqual(limits({ DAILY_AI_CALL_LIMIT: '500', MONTHLY_AI_BUDGET_USD: '0.5' }), [500, 0.5]);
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

  it('does not take a chunk size that would make thousands of calls', () => {
    assert.equal(readConfig({}).aiChunkTokens, 150_000);
    assert.equal(readConfig({ AI_CHUNK_TOKENS: '60000' }).aiChunkTokens, 60_000);
    assert.equal(readConfig({ AI_CHUNK_TOKENS: '100' }).aiChunkTokens, 150_000);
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
    const gone = gate.run(async () => assert.fail('must not run'), {
      signal: controller.signal,
    });
    controller.abort();
    await assert.rejects(gone, isError('CANCELLED'));
    await assert.rejects(failing, /boom/);
    assert.equal(await gate.run(async () => 'ok'), 'ok');
  });

  it('keeps a slot free from the calls that read a long thread', async () => {
    const gate = new AiGate({ ...options, maxConcurrent: 3, maxQueue: 1, maxWaitMs: 40 });
    let running = 0;
    let peak = 0;
    const reading = Promise.all(
      Array.from({ length: 6 }, () =>
        gate.run(
          async () => {
            peak = Math.max(peak, (running += 1));
            await sleep(60);
            running -= 1;
          },
          { patient: true },
        ),
      ),
    );
    await sleep(5);
    const begin = Date.now();
    assert.equal(await gate.run(async () => 'quick'), 'quick');
    assert.ok(Date.now() - begin < 30);
    // They wait longer than others may, and in a longer queue.
    await reading;
    assert.equal(peak, 2);
  });

  it('lets a long thread through when there is only one slot', async () => {
    const gate = new AiGate({ ...options, maxConcurrent: 1 });
    assert.equal(await gate.run(async () => 'read', { patient: true }), 'read');
  });

  it('says whether the time was up or the person left', async () => {
    const gate = new AiGate({ ...options, maxConcurrent: 1 });
    const slow = gate.run(() => sleep(60));
    const late = gate.run(async () => undefined, {
      signal: AbortSignal.timeout(20),
      patient: true,
    });
    await assert.rejects(late, isError('TIMEOUT'));
    await slow;
  });
});
