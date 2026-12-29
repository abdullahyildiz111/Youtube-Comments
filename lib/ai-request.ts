// Sends a request to our API and follows its progress. A summary of 40,000
// comments is several megabytes to send, and takes minutes.

const PROGRESS_TYPE = 'application/x-ndjson';

// Covers the upload. The API answers as soon as it has everything.
const START_TIMEOUT_MS = 180_000;
// The API sends something every 10 seconds while the AI works.
const SILENCE_TIMEOUT_MS = 90_000;

export type OnProgress = (done: number, total: number) => void;

export interface AiRequest {
  url: string;
  token: string;
  body: unknown;
  signal?: AbortSignal;
  onProgress?: OnProgress;
  timeouts?: { start: number; silence: number };
}

export interface AiResponse {
  status: number;
  payload: Record<string, unknown>;
}

async function gzip(body: unknown): Promise<Blob> {
  const stream = new Blob([JSON.stringify(body)])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}

export async function sendAiRequest({
  url,
  token,
  body,
  signal,
  onProgress,
  timeouts = { start: START_TIMEOUT_MS, silence: SILENCE_TIMEOUT_MS },
}: AiRequest): Promise<AiResponse> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const allow = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(stop, ms);
  };
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop);

  try {
    const zipped = await gzip(body);
    const send = () => {
      allow(timeouts.start);
      return fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          Accept: PROGRESS_TYPE,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: zipped,
        signal: controller.signal,
      });
    };
    const response = await send().catch((error: unknown) => {
      // The connection broke before there was an answer. A long upload over a
      // weak network deserves a second try.
      if (error instanceof TypeError) return send();
      throw error;
    });

    allow(timeouts.silence);
    if (!response.body || !response.headers.get('Content-Type')?.includes(PROGRESS_TYPE)) {
      const payload = (await response.json().catch(() => ({}))) as AiResponse['payload'];
      return { status: response.status, payload };
    }

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { done, value = '' } = await reader.read();
      allow(timeouts.silence);
      const lines = (rest + value).split('\n');
      rest = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (!line.trim()) continue;
        const { type, status, ...payload } = JSON.parse(line) as Record<string, unknown>;
        if (type === 'progress') onProgress?.(Number(payload.done), Number(payload.total));
        if (type === 'result') return { status: Number(status), payload };
      }
      if (done) throw new TypeError('The connection ended before the answer was there.');
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}
