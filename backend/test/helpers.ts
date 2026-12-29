import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve, type ServerType } from '@hono/node-server';
import { createApp } from '../src/app.js';
import { readConfig, type AppConfig } from '../src/config.js';

export type Reply = (response: ServerResponse, request: IncomingMessage) => void | Promise<void>;

/** What Gemini sends back. */
export const answer =
  (text: string): Reply =>
  (response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
  };

export const refuse =
  (status: number, body: string): Reply =>
  (response) => {
    response.statusCode = status;
    response.end(body);
  };

/** What OpenRouter sends back. */
export const routerAnswer =
  (content: string | null, extra: object = {}): Reply =>
  (response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(
      JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }], ...extra }),
    );
  };

/** Stands in for the AI services. Uses queued replies first, then `respond`. */
export class FakeAi {
  /** What Gemini was asked. */
  readonly prompts: string[] = [];
  readonly routerCalls: Array<{ key?: string; body: Record<string, any> }> = [];
  replies: Reply[] = [];
  respond: (prompt: string) => Reply = () => answer('Fine.');
  running = 0;
  mostAtOnce = 0;

  private readonly apis: ServerType[] = [];
  private readonly server = createServer(async (request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    this.running += 1;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.running);
    response.on('close', () => (this.running -= 1));
    if (request.url === '/chat/completions') {
      this.routerCalls.push({ key: request.headers.authorization, body });
      await (this.replies.shift() ?? routerAnswer('Fine.'))(response, request);
      return;
    }
    const prompt = body.contents[0].parts.map((part: { text: string }) => part.text).join('\n\n');
    this.prompts.push(prompt);
    await (this.replies.shift() ?? this.respond(prompt))(response, request);
  });

  get address(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async listen(): Promise<void> {
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
  }

  /** Starts our API on top of it, and returns its address. */
  async startApi(overrides: Partial<AppConfig> = {}): Promise<string> {
    const app = createApp({
      ...readConfig({ GEMINI_API_KEY: 'test' }),
      aiApiBase: this.address,
      aiRequestGapMs: 0,
      aiRetryDelayMs: 1,
      rateLimitPerMinute: 1_000,
      ...overrides,
    });
    const api = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
    this.apis.push(api);
    if (!api.listening) await once(api, 'listening');
    return `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  }

  /** Between two tests. */
  reset(): void {
    for (const api of this.apis.splice(0)) api.close();
    this.prompts.length = 0;
    this.routerCalls.length = 0;
    this.replies = [];
    this.respond = () => answer('Fine.');
    this.mostAtOnce = 0;
  }

  close(): void {
    this.server.close();
  }
}

/** The comments a prompt contains, without the parents it only repeats. */
export const commentsIn = (prompt: string): string[] =>
  (/<comments>\n([^]*)\n<\/comments>/.exec(prompt)?.[1] ?? '')
    .split('\n')
    .filter((line) => line && !line.includes(' (repeated)'));

export function post(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal,
  });
}
