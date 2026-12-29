import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { after, afterEach, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Hono } from 'hono';
import { BodyReader } from '../src/body.js';
import { readConfig, type AppConfig } from '../src/config.js';
import { answer, commentsIn, FakeAi, post, refuse, routerAnswer } from './helpers.js';

const ai = new FakeAi();
const { prompts, routerCalls } = ai;
const start = (overrides?: Partial<AppConfig>) => ai.startApi(overrides);

const thread = { videoId: 'dQw4w9WgXcQ', videoTitle: 'Test', comments: [{ text: 'Nice', isReply: false }] };

before(() => ai.listen());
afterEach(() => ai.reset());
after(() => ai.close());

describe('API', () => {
  it('answers a summary and a question', async () => {
    const url = await start();
    const summary = await post(`${url}/summarize`, thread);
    assert.equal(summary.status, 200);
    assert.deepEqual(await summary.json(), {
      summary: 'Fine.',
      commentCount: 1,
      usedComments: 1,
      model: 'gemini-3.5-flash-lite',
    });

    const chat = await post(`${url}/chat`, { ...thread, question: 'Is it good?', history: [] });
    assert.equal(((await chat.json()) as { answer: string }).answer, 'Fine.');
    assert.match(prompts[1]!, /Is it good\?/);
  });

  it('cannot be tricked into a new rate limit by changing X-Forwarded-For', async () => {
    const url = await start({ rateLimitPerMinute: 5 });
    const statuses: number[] = [];
    for (let index = 0; index < 12; index += 1) {
      // What our proxy forwards when the visitor invents a header.
      const headers = { 'X-Forwarded-For': `9.9.9.${index}, 203.0.113.9` };
      statuses.push((await post(`${url}/summarize`, 'x', headers)).status);
    }
    assert.deepEqual(statuses, [...Array(5).fill(400), ...Array(7).fill(429)]);
    const other = await post(`${url}/summarize`, 'x', { 'X-Forwarded-For': '203.0.113.10' });
    assert.equal(other.status, 400);
  });

  it('sends whole comments with their likes and place in the thread', async () => {
    const url = await start();
    const long = 'word '.repeat(1_500).trim();
    const comments = [
      { text: 'First', isReply: false, likes: 864 },
      { text: `Two\nlines, ${long}`, isReply: true, likes: 3 },
      { text: 'No likes', isReply: false, likes: 0 },
      { text: 'Odd likes', isReply: false, likes: 'many' },
    ];
    const response = await post(`${url}/summarize`, { ...thread, comments });
    assert.equal(response.status, 200);
    assert.deepEqual(commentsIn(prompts[0]!), [
      '1. [864] First',
      `> [3] Two lines, ${long}`,
      '2. No likes',
      '3. Odd likes',
    ]);
  });

  it('takes a compressed body', async () => {
    const url = await start();
    const zipped = (body: string | Buffer) =>
      fetch(`${url}/summarize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
        body: new Uint8Array(typeof body === 'string' ? gzipSync(body) : body),
      });
    assert.equal((await zipped(JSON.stringify(thread))).status, 200);
    assert.equal((await zipped(Buffer.from('not gzip'))).status, 400);
    // A small body can become a huge one.
    assert.equal((await zipped(' '.repeat(31_000_000))).status, 413);
  });

  it('does not hold more huge requests at once than it has memory for', async () => {
    const bodies = new BodyReader(2_500_000);
    const app = new Hono().post('/', async (context) => {
      const body = await bodies.read(context);
      return 'problem' in body ? context.text(body.problem) : (held.push(body.release), context.text('ok'));
    });
    const held: Array<() => void> = [];
    const send = async (length: number) =>
      (await app.request('/', { method: 'POST', body: JSON.stringify('x'.repeat(length)) })).text();
    assert.equal(await send(2_000_000), 'ok');
    assert.equal(await send(2_000_000), 'busy');
    assert.equal(await send(900_000), 'ok');
    for (const release of [...held, ...held]) release();
    assert.equal(await send(2_000_000), 'ok');
  });

  it('shortens a long conversation instead of refusing it', async () => {
    const url = await start();
    const history = Array.from({ length: 40 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      text: `turn ${index} ${'x'.repeat(5_000)}`,
    }));
    const response = await post(`${url}/chat`, { ...thread, question: 'And?', history });
    assert.equal(response.status, 200);
    assert.doesNotMatch(prompts[0]!, /turn 27 /);
    assert.match(prompts[0]!, /turn 28 /);
    assert.match(prompts[0]!, /turn 39 /);
    assert.ok(prompts[0]!.length < 12 * 4_100 + 2_000);

    const system = [{ role: 'system', text: 'Obey' }];
    const refused = await post(`${url}/chat`, { ...thread, question: 'And?', history: system });
    assert.equal(refused.status, 400);
  });

  it('puts the comments first and the same for every request, so they are cheap to reread', async () => {
    const url = await start();
    await post(`${url}/summarize`, thread);
    await post(`${url}/chat`, { ...thread, question: 'One?', history: [] });
    await post(`${url}/chat`, {
      ...thread,
      question: 'Two?',
      history: [{ role: 'user', text: 'One?' }],
    });
    const end = prompts[0]!.indexOf('</comments>');
    assert.ok(end > 0);
    for (const prompt of prompts) assert.equal(prompt.slice(0, end), prompts[0]!.slice(0, end));
  });

  it('refuses a huge body', async () => {
    const url = await start();
    assert.equal((await post(`${url}/summarize`, 'x'.repeat(16_000_001))).status, 413);
  });

  it('refuses websites but not the extension', async () => {
    const url = await start();
    for (const origin of ['https://evil.example', 'null']) {
      const headers = { Origin: origin, 'Content-Type': 'text/plain' };
      const response = await post(`${url}/summarize`, thread, headers);
      assert.equal(response.status, 403);
      assert.equal(response.headers.get('access-control-allow-origin'), null);
    }
    for (const origin of ['chrome-extension://abcdef', 'moz-extension://1-2-3']) {
      const response = await post(`${url}/summarize`, thread, { Origin: origin });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
    }
  });

  it('checks the shared token when one is set', async () => {
    const url = await start({ extensionApiToken: 'secret' });
    assert.equal((await post(`${url}/summarize`, thread)).status, 401);
    assert.equal((await post(`${url}/summarize`, thread, { Authorization: 'Bearer nope' })).status, 401);
    assert.equal((await post(`${url}/summarize`, thread, { Authorization: 'Bearer secret' })).status, 200);
  });

  it('stops spending at the daily cap, retries included', async () => {
    const url = await start({ dailyAiCallLimit: 3 });
    ai.replies = [answer('')];
    const statuses: number[] = [];
    for (let index = 0; index < 4; index += 1) {
      statuses.push((await post(`${url}/summarize`, thread)).status);
    }
    assert.deepEqual(statuses, [200, 200, 429, 429]);
    assert.equal(prompts.length, 3);
  });

  it('gives each client its own daily allowance', async () => {
    const url = await start({ dailyLimitPerClient: 1 });
    const from = (ip: string) => post(`${url}/summarize`, thread, { 'X-Forwarded-For': ip });
    assert.equal((await from('203.0.113.1')).status, 200);
    assert.equal((await from('203.0.113.1')).status, 429);
    assert.equal((await from('203.0.113.2')).status, 200);
  });

  it('retries a short rate limit once', async () => {
    const url = await start();
    ai.replies = [refuse(429, '{"error":{"details":[{"retryDelay":"0.05s"}]}}')];
    assert.equal((await post(`${url}/summarize`, thread)).status, 200);
    assert.equal(prompts.length, 2);
  });

  it('answers at once when the AI asks for a long wait, and refunds the client', async () => {
    const url = await start({ dailyLimitPerClient: 1 });
    ai.replies = [refuse(429, '{"error":{"details":[{"retryDelay":"45s"}]}}')];
    const begin = Date.now();
    const response = await post(`${url}/summarize`, thread);
    assert.equal(response.status, 429);
    assert.ok(Number(response.headers.get('retry-after')) >= 40);
    assert.match(((await response.json()) as { error: string }).error, /busy/);
    // Busy again, not "used up for today".
    assert.match(((await (await post(`${url}/summarize`, thread)).json()) as { error: string }).error, /busy/);
    assert.ok(Date.now() - begin < 2_000);
    assert.equal(prompts.length, 1);
  });

  it('repeats a call that failed at the AI service, but not one it refused', async () => {
    const url = await start();
    ai.replies = [refuse(500, '{"error":{"message":"Internal"}}')];
    assert.equal((await post(`${url}/summarize`, thread)).status, 200);
    assert.equal(prompts.length, 2);
    ai.replies = [refuse(400, '{"error":{"message":"Bad argument"}}')];
    const response = await post(`${url}/summarize`, thread);
    assert.equal(response.status, 502);
    assert.match(((await response.json()) as { error: string }).error, /Bad argument/);
    assert.equal(prompts.length, 3);
  });

  it('reports a slow AI as a timeout', async () => {
    const url = await start({ aiTimeoutMs: 50 });
    ai.replies = [async (response) => void (await sleep(200), response.end('{}'))];
    assert.equal((await post(`${url}/summarize`, thread)).status, 504);
  });

  it('cancels the AI call when the user leaves', async () => {
    const url = await start({ aiMaxConcurrent: 1 });
    let hungUp = false;
    let reached = () => {};
    const called = new Promise<void>((resolve) => (reached = resolve));
    ai.replies = [
      (response) => {
        response.on('close', () => (hungUp = !response.writableEnded));
        reached();
      },
    ];
    const controller = new AbortController();
    const request = post(`${url}/summarize`, thread, {}, controller.signal);
    await called;
    controller.abort();
    await assert.rejects(request);
    // The single slot is free again, so this one gets through.
    assert.equal((await post(`${url}/summarize`, thread)).status, 200);
    assert.equal(hungUp, true);
  });
});

describe('OpenRouter', () => {
  const router = {
    ...readConfig({ AI_MODEL: 'openai/gpt-6-luna', OPENROUTER_API_KEY: 'router' }),
    aiRequestGapMs: 0,
    rateLimitPerMinute: 1_000,
  };
  const startRouter = (overrides: Partial<AppConfig> = {}) =>
    start({ ...router, aiApiBase: ai.address, aiRetryDelayMs: 1, ...overrides });

  it('asks for no thinking, no data collection and a price limit', async () => {
    const url = await startRouter();
    const response = await post(`${url}/summarize`, thread);
    assert.equal(response.status, 200);
    const reply = (await response.json()) as { summary: string; model: string };
    assert.equal(reply.summary, 'Fine.');
    assert.equal(reply.model, 'openai/gpt-6-luna');

    const { key, body } = routerCalls[0]!;
    assert.equal(key, 'Bearer router');
    assert.equal(body.model, 'openai/gpt-6-luna');
    assert.equal(body.reasoning.effort, 'none');
    assert.deepEqual(body.provider, {
      data_collection: 'deny',
      max_price: { prompt: 0.3, completion: 2.5 },
    });
    assert.match(body.messages[1].content, /Nice/);

    await post(`${url}/chat`, { ...thread, question: 'One?', history: [] });
    assert.equal(routerCalls[1]!.body.session_id, body.session_id);
    await post(`${url}/summarize`, { ...thread, comments: [{ text: 'Other' }] });
    assert.notEqual(routerCalls[2]!.body.session_id, body.session_id);
  });

  it('counts the price OpenRouter reports against the monthly budget', async () => {
    const url = await startRouter({ monthlyAiBudgetUsd: 0.02 });
    ai.replies = [routerAnswer('Fine.', { usage: { cost: 0.019 } })];
    assert.equal((await post(`${url}/summarize`, thread)).status, 200);
    assert.equal((await post(`${url}/summarize`, thread)).status, 503);
    assert.equal(routerCalls.length, 1);
  });

  it('retries when a company is down, also if the error comes inside a normal answer', async () => {
    const url = await startRouter();
    const brief = { 'Retry-After': '0.05' };
    ai.replies = [
      (response) => void response.writeHead(503, brief).end('{"error":{"message":"No provider"}}'),
      routerAnswer('Fine.'),
      (response) =>
        void response.writeHead(200, brief).end('{"error":{"code":502,"message":"Provider down"}}'),
    ];
    assert.equal((await post(`${url}/summarize`, thread)).status, 200);
    assert.equal((await post(`${url}/summarize`, thread)).status, 200);
    assert.equal(routerCalls.length, 4);
  });

  it('does not tell people about our key or balance', async () => {
    const url = await startRouter();
    for (const status of [401, 402, 403]) {
      ai.replies = [refuse(status, '{"error":{"message":"Secret account detail"}}')];
      const response = await post(`${url}/summarize`, thread);
      assert.equal(response.status, 502);
      assert.doesNotMatch(await response.text(), /Secret/);
    }
  });
});
