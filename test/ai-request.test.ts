import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sendAiRequest } from '@/lib/ai-request';

let handle: (response: ServerResponse, body: Buffer, request: IncomingMessage) => void;
const server = createServer(async (request, response) => {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  handle(response, Buffer.concat(parts), request);
});
let url = '';

beforeEach(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

const stream = (response: ServerResponse) =>
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson' });

describe('requests to the API', () => {
  it('are compressed, and report progress however the lines arrive', async () => {
    let received: unknown;
    handle = (response, body, request) => {
      received = [JSON.parse(gunzipSync(body).toString()), request.headers.authorization];
      stream(response);
      const lines = [
        { type: 'ping' },
        { type: 'progress', done: 1, total: 3 },
        { type: 'progress', done: 2, total: 3 },
        { type: 'result', status: 200, summary: 'Çok güzel 😀' },
      ];
      const bytes = Buffer.from(lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
      // Cut in the middle of lines and characters.
      for (let index = 0; index < bytes.length; index += 7) {
        response.write(bytes.subarray(index, index + 7));
      }
      response.end();
    };
    const progress: number[][] = [];
    const result = await sendAiRequest({
      url,
      token: 'abc',
      body: { comments: ['ş'] },
      onProgress: (...step) => progress.push(step),
    });
    expect(received).toEqual([{ comments: ['ş'] }, 'Bearer abc']);
    expect(progress).toEqual([[1, 3], [2, 3]]);
    expect(result).toEqual({ status: 200, payload: { summary: 'Çok güzel 😀' } });
  });

  it('understand plain answers, with JSON or without', async () => {
    handle = (response) => response.writeHead(402).end('{"code":"PLAN_LIMIT"}');
    expect(await sendAiRequest({ url, token: '', body: {} })).toEqual({
      status: 402,
      payload: { code: 'PLAN_LIMIT' },
    });
    handle = (response) => response.writeHead(502).end('<html>Bad gateway</html>');
    expect(await sendAiRequest({ url, token: '', body: {} })).toEqual({ status: 502, payload: {} });
  });

  it('are sent again once when the connection breaks', async () => {
    let calls = 0;
    handle = (response) => {
      calls += 1;
      if (calls === 1) response.destroy();
      else response.end('{}');
    };
    expect((await sendAiRequest({ url, token: '', body: {} })).status).toBe(200);
    handle = (response) => {
      calls += 1;
      response.destroy();
    };
    await expect(sendAiRequest({ url, token: '', body: {} })).rejects.toThrow(TypeError);
    expect(calls).toBe(4);
  });

  it('fail when the answer stops halfway', async () => {
    handle = (response) => stream(response).end('{"type":"ping"}\n');
    await expect(sendAiRequest({ url, token: '', body: {} })).rejects.toThrow(TypeError);
  });

  it('do not wait forever for a silent server, or for one nobody needs any more', async () => {
    handle = (response) => void stream(response).write('{"type":"ping"}\n');
    const timeouts = { start: 1_000, silence: 50 };
    await expect(sendAiRequest({ url, token: '', body: {}, timeouts })).rejects.toMatchObject({
      name: 'AbortError',
    });
    const signal = AbortSignal.timeout(50);
    await expect(sendAiRequest({ url, token: '', body: {}, signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});
