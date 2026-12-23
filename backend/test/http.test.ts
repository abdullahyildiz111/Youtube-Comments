import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { serve, type ServerType } from '@hono/node-server';
import { createApp } from '../src/app.js';
import { readConfig, type AppConfig } from '../src/config.js';

type Reply = (response: ServerResponse, request: IncomingMessage) => void | Promise<void>;

const answer =
  (text: string): Reply =>
  (response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
  };
const refuse =
  (status: number, body: string): Reply =>
  (response) => {
    response.statusCode = status;
    response.end(body);
  };

// Stands in for Gemini. Uses queued replies first, then always "Fine."
const prompts: string[] = [];
let replies: Reply[] = [];
const gemini = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  prompts.push(JSON.parse(body).contents[0].parts[0].text);
  await (replies.shift() ?? answer('Fine.'))(response, request);
});

const servers: ServerType[] = [];

async function start(overrides: Partial<AppConfig> = {}): Promise<string> {
  const { port } = gemini.address() as AddressInfo;
  const app = createApp({
    ...readConfig({ GEMINI_API_KEY: 'test' }),
    geminiApiBase: `http://127.0.0.1:${port}/models`,
    aiRequestGapMs: 0,
    rateLimitPerMinute: 1_000,
    ...overrides,
  });
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
  servers.push(server);
  if (!server.listening) await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const thread = { videoId: 'dQw4w9WgXcQ', videoTitle: 'Test', comments: [{ text: 'Nice', isReply: false }] };

function post(url: string, body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal,
  });
}

before(async () => {
  gemini.listen(0, '127.0.0.1');
  await once(gemini, 'listening');
});
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  prompts.length = 0;
  replies = [];
});
after(() => gemini.close());

describe('API', () => {
  it('answers a summary and a question', async () => {
    const url = await start();
    const summary = await post(`${url}/summarize`, { ...thread, totalComments: 900 });
    assert.equal(summary.status, 200);
    assert.deepEqual(await summary.json(), {
      summary: 'Fine.',
      commentCount: 900,
      usedComments: 1,
      model: 'gemini-3.5-flash-lite',
    });
    assert.match(prompts[0]!, /1 of the 900 on this video/);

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

  it('keeps an oversized request to one call of bounded size', async () => {
    const url = await start();
    const comments = Array.from({ length: 5_000 }, (_, index) => ({ text: `${index} ${'word '.repeat(30)}` }));
    const response = await post(`${url}/summarize`, { ...thread, comments });
    const body = (await response.json()) as { commentCount: number; usedComments: number };
    assert.equal(body.commentCount, 5_000);
    assert.ok(body.usedComments > 500 && body.usedComments < 1_000);
    assert.equal(prompts.length, 1);
    assert.ok(Buffer.byteLength(prompts[0]!) < 125_000);
  });

  it('refuses a huge body', async () => {
    const url = await start();
    assert.equal((await post(`${url}/summarize`, 'x'.repeat(1_000_001))).status, 413);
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
    replies = [answer('')];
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

  it('retries a short Gemini rate limit once', async () => {
    const url = await start();
    replies = [refuse(429, '{"error":{"details":[{"retryDelay":"0.05s"}]}}')];
    assert.equal((await post(`${url}/summarize`, thread)).status, 200);
    assert.equal(prompts.length, 2);
  });

  it('answers at once when Gemini asks for a long wait, and refunds the client', async () => {
    const url = await start({ dailyLimitPerClient: 1 });
    replies = [refuse(429, '{"error":{"details":[{"retryDelay":"45s"}]}}')];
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

  it('reports a slow Gemini as a timeout', async () => {
    const url = await start({ geminiTimeoutMs: 50 });
    replies = [async (response) => void (await sleep(200), response.end('{}'))];
    assert.equal((await post(`${url}/summarize`, thread)).status, 504);
  });

  it('cancels the Gemini call when the user leaves', async () => {
    const url = await start({ aiMaxConcurrent: 1 });
    let hungUp = false;
    let reached = () => {};
    const called = new Promise<void>((resolve) => (reached = resolve));
    replies = [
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
