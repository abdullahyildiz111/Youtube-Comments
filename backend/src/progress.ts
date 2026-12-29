import type { Context } from 'hono';
import { stream } from 'hono/streaming';

export const PROGRESS_TYPE = 'application/x-ndjson';

// Browsers give up on an answer that does not start, and proxies on a silent one.
const PING_MS = 10_000;
// Some proxies hold back the beginning of an answer until they have this much.
const FIRST_LINE_BYTES = 2_048;

/** An answer that is not tied to how it is sent. */
export interface Outcome {
  status: number;
  /** Null when nobody is there to read it. */
  body: object | null;
  retryAfterSeconds?: number;
}

/**
 * Answers with one JSON object per line: `progress` as often as there is any,
 * `ping` in between, and `result` with the status and body a plain answer would
 * have had. The work is stopped when the person leaves.
 */
export function streamProgress(
  context: Context,
  work: (
    signal: AbortSignal,
    onProgress: (done: number, total: number) => void,
  ) => Promise<Outcome>,
): Response {
  context.header('Content-Type', PROGRESS_TYPE);
  context.header('Cache-Control', 'no-store, no-transform');
  context.header('X-Accel-Buffering', 'no');

  return stream(context, async (output) => {
    const gone = new AbortController();
    output.onAbort(() => gone.abort());
    const send = (message: object, padding = 0) =>
      output.write(`${JSON.stringify(message).padEnd(padding)}\n`);

    void send({ type: 'ping' }, FIRST_LINE_BYTES);
    const ping = setInterval(() => void send({ type: 'ping' }), PING_MS);
    try {
      const signal = AbortSignal.any([gone.signal, context.req.raw.signal]);
      const { status, body } = await work(signal, (done, total) => {
        void send({ type: 'progress', done, total });
      });
      await send({ type: 'result', status, ...body });
    } finally {
      clearInterval(ping);
    }
  });
}
