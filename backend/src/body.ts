import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { Context } from 'hono';

const unzip = promisify(gunzip);

/** The largest body as it is sent. 40,000 comments are about 3 MB with gzip. */
export const MAX_BODY_BYTES = 16_000_000;
const MAX_UNZIPPED_BYTES = 30_000_000;
// All large bodies being worked on at once. Four with 40,000 comments, about
// 9 MB each, take the server to 460 MB of memory.
const MAX_BYTES_AT_ONCE = 40_000_000;
// Smaller ones never have to wait for the large ones.
const SMALL_BYTES = 1_000_000;

export type BodyProblem = 'invalid' | 'too large' | 'busy';

/** Reads JSON bodies, which the extension compresses with gzip. */
export class BodyReader {
  private held = 0;

  constructor(private readonly maxBytesAtOnce = MAX_BYTES_AT_ONCE) {}

  /** Call `release` once the request is answered. Its comments are in memory until then. */
  async read(
    context: Context,
  ): Promise<{ value: unknown; release: () => void } | { problem: BodyProblem }> {
    let json = Buffer.from(await context.req.arrayBuffer());
    try {
      if (context.req.header('Content-Encoding') === 'gzip') {
        json = await unzip(json, { maxOutputLength: MAX_UNZIPPED_BYTES });
      }
    } catch (error) {
      const { code } = error as { code?: string };
      return { problem: code === 'ERR_BUFFER_TOO_LARGE' ? 'too large' : 'invalid' };
    }

    let bytes = json.length;
    if (bytes > SMALL_BYTES && this.held + bytes > this.maxBytesAtOnce) return { problem: 'busy' };
    try {
      const value = JSON.parse(json.toString('utf8')) as unknown;
      this.held += bytes;
      return {
        value,
        release: () => {
          this.held -= bytes;
          bytes = 0;
        },
      };
    } catch {
      return { problem: 'invalid' };
    }
  }
}
