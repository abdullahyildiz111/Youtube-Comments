import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AiGate } from '../src/ai-gate.js';
import { MonthlyBudget } from '../src/budget.js';
import { readConfig } from '../src/config.js';
import { AiError } from '../src/errors.js';
import { UsageCounter } from '../src/limits.js';
import type { ThreadRequest } from '../src/prompts.js';
import { planReading, readThread } from '../src/reading.js';
import { validateSummaryRequest } from '../src/validation.js';
import { answer, commentsIn, FakeAi, post, refuse, type Reply } from './helpers.js';

const ai = new FakeAi();

before(() => ai.listen());
afterEach(() => ai.reset());
after(() => ai.close());

// About 1 MB, which is 4 chunks.
const comments = Array.from({ length: 6_000 }, (_, index) => ({
  text: `comment-${index} ${'word '.repeat(30).trim()}`,
  isReply: index % 4 !== 0,
  likes: index,
}));
const thread = { videoId: 'dQw4w9WgXcQ', videoTitle: 'Test', comments, language: 'tr' };

const NOTES = 'MOOD: Good\nTOPIC ~900 positive: The music\nQUOTE 12: Wow';
const isReading = (prompt: string) => prompt.includes('<comments>');
/** Answers like an AI that reads a long thread. */
const reader =
  (notes: (prompt: string) => Reply = () => answer(NOTES)) =>
  (prompt: string) =>
    isReading(prompt) ? notes(prompt) : answer('All in all.');

const idsIn = (prompts: string[]) =>
  prompts
    .flatMap(commentsIn)
    .map((line) => Number(/comment-(\d+)/.exec(line)?.[1]))
    .sort((first, second) => first - second);
const allIds = comments.map((_, index) => index);

interface Result {
  summary?: string;
  answer?: string;
  error?: string;
  commentCount: number;
  usedComments: number;
  notes?: string;
}

describe('long threads', () => {
  it('are read completely, in parallel, and summarized from the notes', async () => {
    const url = await ai.startApi({ aiMaxConcurrent: 3 });
    ai.respond = reader(() => async (response, request) => {
      await sleep(30);
      await answer(NOTES)(response, request);
    });
    const response = await post(`${url}/summarize`, thread);
    const result = (await response.json()) as Result;
    assert.equal(response.status, 200);
    assert.equal(result.summary, 'All in all.');
    assert.equal(result.commentCount, 6_000);
    assert.equal(result.usedComments, 6_000);

    const reading = ai.prompts.filter(isReading);
    assert.ok(reading.length >= 3);
    assert.deepEqual(idsIn(reading), allIds);
    // One slot stays free for others.
    assert.equal(ai.mostAtOnce, 2);

    const [last, ...others] = ai.prompts.filter((prompt) => !isReading(prompt));
    assert.equal(others.length, 0);
    assert.equal(last!.match(/TOPIC ~900 positive: The music/g)?.length, reading.length);
    assert.match(last!, /in Turkish/);
    assert.ok(last!.includes(result.notes!));
  });

  it('take one call when they fit into one', async () => {
    const url = await ai.startApi();
    const response = await post(`${url}/summarize`, { ...thread, comments: comments.slice(0, 900) });
    const result = (await response.json()) as Result;
    assert.equal(ai.prompts.length, 1);
    assert.equal(result.usedComments, 900);
    assert.equal(result.notes, undefined);
  });

  it('survive an AI service that is down for a moment', async () => {
    const url = await ai.startApi();
    ai.respond = reader();
    const busy = refuse(429, '{"error":{"details":[{"retryDelay":"0.02s"}]}}');
    ai.replies = [busy, refuse(500, '{}'), busy, (response) => void response.destroy(), answer('?')];
    const result = (await (await post(`${url}/summarize`, thread)).json()) as Result;
    assert.equal(result.usedComments, 6_000);
    assert.equal(result.summary, 'All in all.');
  });

  it('say how many comments could not be read', async () => {
    const url = await ai.startApi();
    const failing = (prompt: string) => prompt.includes('comment-0 ');
    ai.respond = reader((prompt) => (failing(prompt) ? refuse(500, '{}') : answer(NOTES)));
    const result = (await (await post(`${url}/summarize`, thread)).json()) as Result;
    const attempts = ai.prompts.filter(failing);
    assert.equal(attempts.length, 5);
    assert.equal(result.commentCount, 6_000);
    assert.equal(result.usedComments, 6_000 - commentsIn(attempts[0]!).length);
    assert.equal(result.summary, 'All in all.');
  });

  it('fail when most of them could not be read', async () => {
    const url = await ai.startApi();
    ai.respond = reader(() => refuse(500, '{"error":{"message":"Down"}}'));
    const response = await post(`${url}/summarize`, thread);
    assert.equal(response.status, 502);
    assert.equal(ai.prompts.filter((prompt) => !isReading(prompt)).length, 0);
  });

  it('are read in smaller parts by a model that takes less', async () => {
    const url = await ai.startApi();
    const tooLong = refuse(400, '{"error":{"message":"This is over the maximum context length."}}');
    const accepted: string[] = [];
    ai.respond = reader((prompt) => {
      if (prompt.length > 100_000) return tooLong;
      accepted.push(prompt);
      return answer(NOTES);
    });
    const result = (await (await post(`${url}/summarize`, thread)).json()) as Result;
    assert.equal(result.usedComments, 6_000);
    assert.deepEqual(idsIn(accepted), allIds);

    // Also when it looked like one call would do.
    const short = { ...thread, comments: comments.slice(0, 900) };
    const small = (await (await post(`${url}/summarize`, short)).json()) as Result;
    assert.equal(small.summary, 'All in all.');
    assert.equal(small.usedComments, 900);
  });

  it('lose only a few comments when the AI refuses one of them', async () => {
    const url = await ai.startApi();
    ai.respond = reader((prompt) => answer(prompt.includes('comment-77 ') ? '' : NOTES));
    const result = (await (await post(`${url}/summarize`, thread)).json()) as Result;
    assert.ok(result.usedComments < 6_000 && result.usedComments > 5_800, `${result.usedComments}`);
  });

  it('join their notes first when those are too many for one call', async () => {
    const url = await ai.startApi({ aiChunkTokens: 5_000 });
    const long = `MOOD: Good\n${'TOPIC ~9 mixed: A topic with many words in it, as an example\n'.repeat(40)}`;
    ai.respond = (prompt) => answer(/Take notes on|Join these/.test(prompt) ? long : 'All in all.');
    const response = await post(`${url}/summarize`, thread);
    const result = (await response.json()) as Result;
    assert.equal(result.summary, 'All in all.');
    assert.equal(result.usedComments, 6_000);
    assert.ok(ai.prompts.some((prompt) => prompt.includes('Join these')));
    assert.ok(Buffer.byteLength(result.notes!) <= 10_000);
    assert.match(result.notes!, /of the 6000 comments/);
  });
});

describe('questions about long threads', () => {
  const question = { ...thread, question: 'Who plays the drums?', history: [] };

  it('are answered from the notes when those are enough', async () => {
    const url = await ai.startApi();
    const response = await post(`${url}/chat`, { ...question, notes: NOTES });
    assert.equal(((await response.json()) as Result).answer, 'Fine.');
    assert.equal(ai.prompts.length, 1);
    assert.match(ai.prompts[0]!, /The music/);
  });

  it('search all comments when they are not, or when there are none', async () => {
    const url = await ai.startApi();
    ai.respond = (prompt) => {
      if (isReading(prompt)) return answer(NOTES);
      return answer(prompt.includes('READ_COMMENTS') ? 'READ_COMMENTS' : 'Ringo.');
    };
    for (const notes of [NOTES, undefined]) {
      ai.prompts.length = 0;
      const response = await post(`${url}/chat`, { ...question, notes });
      const result = (await response.json()) as Result;
      assert.equal(result.answer, 'Ringo.');
      assert.equal(result.usedComments, 6_000);
      const reading = ai.prompts.filter(isReading);
      assert.deepEqual(idsIn(reading), allIds);
      for (const prompt of reading) assert.match(prompt, /Who plays the drums\?/);
    }
  });
});

describe('limits on long threads', () => {
  it('count one summary for the person, and every call for the service', async () => {
    const url = await ai.startApi({ dailyLimitPerClient: 1, dailyAiCallLimit: 100 });
    ai.respond = reader();
    assert.equal((await post(`${url}/summarize`, thread)).status, 200);
    assert.equal((await post(`${url}/summarize`, thread)).status, 429);
  });

  it('refuse what cannot be finished before anything is paid', async () => {
    const url = await ai.startApi({ dailyAiCallLimit: 3 });
    assert.equal((await post(`${url}/summarize`, thread)).status, 429);
    const poor = await ai.startApi({ monthlyAiBudgetUsd: 0.05 });
    assert.equal((await post(`${poor}/summarize`, thread)).status, 503);
    assert.equal(ai.prompts.length, 0);
    // Shorter ones still work.
    const short = { ...thread, comments: comments.slice(0, 9) };
    assert.equal((await post(`${url}/summarize`, short)).status, 200);
    assert.equal((await post(`${poor}/summarize`, short)).status, 200);
  });

  it('end the whole reading when the account reaches its cost limit on the way', async () => {
    const config = { ...readConfig({ GEMINI_API_KEY: 'test' }), aiApiBase: ai.address, aiRetryDelayMs: 1 };
    const request = validateSummaryRequest(thread) as ThreadRequest;
    const plan = planReading(config, request);
    // One chunk has to be read again, and the account has nothing left for that.
    ai.respond = reader((prompt) => answer(prompt.includes('comment-0 ') ? 'Not notes' : NOTES));
    const reading = readThread(
      {
        config,
        gate: new AiGate({ maxConcurrent: 4, gapMs: 0, maxQueue: 1, maxWaitMs: 1_000 }),
        budget: new MonthlyBudget(Infinity),
        accountBudget: new MonthlyBudget(plan.ceiling, undefined, 'ACCOUNT_BUDGET'),
        dailyCalls: new UsageCounter(Infinity),
      },
      request,
      plan,
      { signal: new AbortController().signal, onProgress: () => {} },
    );
    await assert.rejects(
      reading,
      (error) => error instanceof AiError && error.code === 'ACCOUNT_BUDGET',
      'a summary without that chunk would be wrong',
    );
    assert.ok(ai.prompts.every(isReading), 'no summary was written');
  });

  it('stop everything when the time is up', async () => {
    const url = await ai.startApi({ aiRunTimeoutMs: 80 });
    ai.respond = () => async (response, request) => {
      await sleep(200);
      await answer(NOTES)(response, request);
    };
    const response = await post(`${url}/summarize`, thread);
    assert.equal(response.status, 504);
    const calls = ai.prompts.length;
    await sleep(100);
    assert.equal(ai.prompts.length, calls);
  });
});

describe('progress', () => {
  const lines = async (response: Response) =>
    (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  const stream = { Accept: 'application/x-ndjson' };

  it('is reported while a long thread is read', async () => {
    const url = await ai.startApi();
    ai.respond = reader();
    const response = await post(`${url}/summarize`, thread, stream);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /x-ndjson/);
    const messages = await lines(response);
    const progress = messages.filter(({ type }) => type === 'progress');
    const total = progress[0]!.total as number;
    assert.deepEqual(progress.map(({ done }) => done), Array.from({ length: total }, (_, i) => i));
    const { type, status, summary, usedComments } = messages.at(-1)!;
    assert.deepEqual([type, status, summary, usedComments], ['result', 200, 'All in all.', 6_000]);
  });

  it('starts before the AI has answered', async () => {
    const url = await ai.startApi();
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    ai.respond = () => async (response, request) => {
      await held;
      await answer('Fine.')(response, request);
    };
    const short = { ...thread, comments: comments.slice(0, 9) };
    const response = await post(`${url}/summarize`, short, stream);
    finish();
    assert.equal((await lines(response)).at(-1)!.summary, 'Fine.');
  });

  it('ends with the error, and plain errors stay plain', async () => {
    const url = await ai.startApi();
    ai.replies = [refuse(400, '{"error":{"message":"Bad argument"}}')];
    const short = { ...thread, comments: comments.slice(0, 9) };
    const last = (await lines(await post(`${url}/summarize`, short, stream))).at(-1)!;
    assert.deepEqual([last.type, last.status], ['result', 502]);
    assert.match(String(last.error), /Bad argument/);
    assert.equal((await post(`${url}/summarize`, {}, stream)).status, 400);
  });

  it('stops the AI calls when the person leaves', async () => {
    const url = await ai.startApi();
    let hungUp = 0;
    ai.respond = () => (response) =>
      void response.on('close', () => (hungUp += response.writableEnded ? 0 : 1));
    const controller = new AbortController();
    const response = await post(`${url}/summarize`, thread, stream, controller.signal);
    while (ai.running < 3) await sleep(5);
    const calls = ai.prompts.length;
    controller.abort();
    await assert.rejects(response.text());
    while (hungUp < 3) await sleep(5);
    await sleep(30);
    assert.equal(ai.prompts.length, calls);
  });
});
