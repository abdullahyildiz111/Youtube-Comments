import {
  forgetToken,
  readAccount,
  saveAccountStatus,
  type AccountStatus,
} from '@/lib/account';
import { SummaryBackendNotConfiguredError, getBackendUrl } from '@/lib/backend';
import { DEFAULT_COMMENT_BYTES, selectCommentsForModel } from '@/lib/comment-budget';
import type { YouTubeComment } from '@/lib/comments';

// The backend waits at most 20 seconds for a slot and 60 for the AI, and may
// repeat that once.
const REQUEST_TIMEOUT_MS = 180_000;

export const SUMMARY_UPLOAD_MESSAGE = 'comment-catcher:summary-upload' as const;

export interface SummaryUploadMessage {
  type: typeof SUMMARY_UPLOAD_MESSAGE;
  phase: 'begin' | 'chunk' | 'finish';
  uploadId: string;
  kind: 'summary' | 'chat';
  videoId?: string;
  videoTitle?: string;
  language?: string;
  question?: string;
  history?: ChatTurn[];
  /** Comments on the page, which can be more than the ones being sent. */
  totalComments?: number;
  comments?: Array<{ text: string; isReply: boolean }>;
}

export const SUMMARIZE_MESSAGE = 'comment-catcher:summarize' as const;
export const CHAT_MESSAGE = 'comment-catcher:chat' as const;

interface AccountApiResponse {
  code?: 'SIGN_IN' | 'PLAN_LIMIT';
  account?: AccountStatus;
}

interface SummaryApiResponse extends AccountApiResponse {
  summary?: string;
  commentCount?: number;
  usedComments?: number;
  model?: string;
  error?: string;
}

export interface CloudSummary {
  text: string;
  commentCount: number;
  /** Comments the model read. Less than commentCount on a sampled thread. */
  usedComments?: number;
  model: string;
}

export interface SummarizeRequest {
  type: typeof SUMMARIZE_MESSAGE;
  videoId: string;
  videoTitle: string;
  language: string;
  comments: Array<{ text: string; isReply: boolean }>;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatRequest {
  type: typeof CHAT_MESSAGE;
  videoId: string;
  videoTitle: string;
  language: string;
  question: string;
  history: ChatTurn[];
  comments: Array<{ text: string; isReply: boolean }>;
}

export interface CloudChatAnswer {
  text: string;
  commentCount: number;
  model: string;
}

type SummarizeResponse =
  | { ok: true; summary: CloudSummary }
  | {
      ok: false;
      errorMessage: string;
      errorName?: string;
      status?: number;
    };

export class CloudSummaryRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'CloudSummaryRequestError';
  }
}

async function readToken(): Promise<string> {
  const account = await readAccount();
  if (account?.kind === 'signed-in') return account.token;
  return import.meta.env.WXT_SUMMARY_API_TOKEN?.trim() ?? '';
}

function apiHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/** Every AI reply says what is left this month, or that the sign-in has ended. */
async function updateAccount(token: string, payload: AccountApiResponse): Promise<void> {
  if (payload.code === 'SIGN_IN') await forgetToken(token);
  else if (payload.account) await saveAccountStatus(token, payload.account);
}

/** How much comment text the backend accepts now, in bytes. */
export async function fetchCommentLimit(): Promise<number> {
  try {
    const response = await fetch(getBackendUrl('/'), { signal: AbortSignal.timeout(5_000) });
    const { commentBytes } = (await response.json()) as { commentBytes?: unknown };
    if (typeof commentBytes === 'number' && commentBytes > 0) return commentBytes;
  } catch {
    // If the backend is down, the request itself says so.
  }
  return DEFAULT_COMMENT_BYTES;
}

export async function performSummaryFetch(
  comments: Array<{ text: string; isReply: boolean }>,
  videoId: string,
  videoTitle: string,
  language: string,
  totalComments = comments.length,
): Promise<CloudSummary> {
  if (comments.length === 0) {
    throw new Error('There are no captured comments to summarize.');
  }

  const controller = new AbortController();
  const timeout = globalThis.setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const token = await readToken();
    const response = await fetch(getBackendUrl('/summarize'), {
      method: 'POST',
      headers: apiHeaders(token),
      body: JSON.stringify({
        videoId,
        videoTitle,
        language,
        totalComments,
        comments,
      }),
      signal: controller.signal,
    });

    let payload: SummaryApiResponse = {};
    try {
      payload = (await response.json()) as SummaryApiResponse;
    } catch {
      // The status-specific message below is more useful than a JSON error.
    }
    await updateAccount(token, payload);

    if (!response.ok) {
      throw new CloudSummaryRequestError(
        response.status,
        payload.error || 'The summary service returned an error.',
      );
    }

    if (
      typeof payload.summary !== 'string' ||
      !payload.summary.trim() ||
      typeof payload.commentCount !== 'number'
    ) {
      throw new Error('The summary service returned an invalid response.');
    }

    return {
      text: payload.summary.trim(),
      commentCount: payload.commentCount,
      usedComments: payload.usedComments,
      model: payload.model || 'AI',
    };
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

export async function uploadCommentsForModel(options: {
  kind: 'summary' | 'chat';
  videoId: string;
  videoTitle: string;
  language: string;
  comments: YouTubeComment[];
  question?: string;
  history?: ChatTurn[];
  yieldBetween?: () => Promise<void>;
}): Promise<CloudSummary | CloudChatAnswer> {
  const uploadId = crypto.randomUUID();
  const fail = (response: { ok?: boolean; errorMessage?: string; errorName?: string; status?: number } | undefined, fallback: string): never => {
    if (response?.errorName === 'SummaryBackendNotConfiguredError') {
      throw new SummaryBackendNotConfiguredError();
    }
    if (typeof response?.status === 'number') {
      throw new CloudSummaryRequestError(response.status, response.errorMessage || fallback);
    }
    if (response?.errorName === 'AbortError') {
      throw new DOMException(response.errorMessage || fallback, 'AbortError');
    }
    throw new Error(response?.errorMessage || fallback);
  };

  const begin = (await browser.runtime.sendMessage({
    type: SUMMARY_UPLOAD_MESSAGE,
    phase: 'begin',
    uploadId,
    kind: options.kind,
    videoId: options.videoId,
    videoTitle: options.videoTitle,
    language: options.language,
    question: options.question,
    history: options.history,
    // A comment that is only a picture has nothing to read, so it does not count.
    totalComments: options.comments.filter(({ text }) => text.trim()).length,
  })) as
    | {
        ok?: boolean;
        commentBytes?: number;
        errorMessage?: string;
        errorName?: string;
        status?: number;
      }
    | undefined;
  if (!begin?.ok) fail(begin, 'The summary backend could not be reached.');

  const selected = selectCommentsForModel(
    options.comments,
    begin?.commentBytes ?? DEFAULT_COMMENT_BYTES,
  );

  for (let index = 0; index < selected.length; index += 400) {
    const comments = selected.slice(index, index + 400);
    const chunk = (await browser.runtime.sendMessage({
      type: SUMMARY_UPLOAD_MESSAGE,
      phase: 'chunk',
      uploadId,
      kind: options.kind,
      comments,
    })) as { ok?: boolean; errorMessage?: string; errorName?: string; status?: number } | undefined;
    if (!chunk?.ok) fail(chunk, 'The summary backend could not be reached.');
    if (options.yieldBetween) await options.yieldBetween();
  }

  const finished = (await browser.runtime.sendMessage({
    type: SUMMARY_UPLOAD_MESSAGE,
    phase: 'finish',
    uploadId,
    kind: options.kind,
  })) as
    | {
        ok?: boolean;
        summary?: CloudSummary;
        answer?: CloudChatAnswer;
        errorMessage?: string;
        errorName?: string;
        status?: number;
      }
    | undefined;
  const ready = finished ?? { ok: false };
  if (!ready.ok) fail(finished, 'The comments could not be summarized.');
  if (options.kind === 'summary' && ready.summary) return ready.summary;
  if (options.kind === 'chat' && ready.answer) return ready.answer;
  throw new Error('The summary service returned an invalid response.');
}

export async function summarizeCommentsInCloud(
  comments: YouTubeComment[],
  videoId: string,
  videoTitle: string,
  language: string,
): Promise<CloudSummary> {
  const request: SummarizeRequest = {
    type: SUMMARIZE_MESSAGE,
    videoId,
    videoTitle,
    language,
    comments: comments.map((comment) => ({
      text: comment.text,
      isReply: comment.isReply,
    })),
  };

  const response = (await browser.runtime.sendMessage(
    request,
  )) as SummarizeResponse | undefined;

  if (!response) {
    throw new TypeError('The summary backend could not be reached.');
  }

  if (response.ok) return response.summary;

  if (response.errorName === 'SummaryBackendNotConfiguredError') {
    throw new SummaryBackendNotConfiguredError();
  }

  if (typeof response.status === 'number') {
    throw new CloudSummaryRequestError(response.status, response.errorMessage);
  }

  if (response.errorName === 'AbortError') {
    const error = new DOMException(response.errorMessage, 'AbortError');
    throw error;
  }

  throw new Error(response.errorMessage);
}

interface ChatApiResponse extends AccountApiResponse {
  answer?: string;
  commentCount?: number;
  model?: string;
  error?: string;
}

type ChatResponse =
  | { ok: true; answer: CloudChatAnswer }
  | {
      ok: false;
      errorMessage: string;
      errorName?: string;
      status?: number;
    };

export async function performChatFetch(
  comments: Array<{ text: string; isReply: boolean }>,
  videoId: string,
  videoTitle: string,
  question: string,
  history: ChatTurn[],
  language: string,
  totalComments = comments.length,
): Promise<CloudChatAnswer> {
  if (comments.length === 0) {
    throw new Error('There are no captured comments to ask about.');
  }

  const controller = new AbortController();
  const timeout = globalThis.setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const token = await readToken();
    const response = await fetch(getBackendUrl('/chat'), {
      method: 'POST',
      headers: apiHeaders(token),
      body: JSON.stringify({
        videoId,
        videoTitle,
        language,
        question,
        history,
        totalComments,
        comments,
      }),
      signal: controller.signal,
    });

    let payload: ChatApiResponse = {};
    try {
      payload = (await response.json()) as ChatApiResponse;
    } catch {
      // The status-specific message below is more useful than a JSON error.
    }
    await updateAccount(token, payload);

    if (!response.ok) {
      throw new CloudSummaryRequestError(
        response.status,
        payload.error || 'The chat service returned an error.',
      );
    }

    if (
      typeof payload.answer !== 'string' ||
      !payload.answer.trim() ||
      typeof payload.commentCount !== 'number'
    ) {
      throw new Error('The chat service returned an invalid response.');
    }

    return {
      text: payload.answer.trim(),
      commentCount: payload.commentCount,
      model: payload.model || 'AI',
    };
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

export async function askCommentsInCloud(
  comments: YouTubeComment[],
  videoId: string,
  videoTitle: string,
  question: string,
  history: ChatTurn[],
  language: string,
): Promise<CloudChatAnswer> {
  const request: ChatRequest = {
    type: CHAT_MESSAGE,
    videoId,
    videoTitle,
    language,
    question,
    history,
    comments: comments.map((comment) => ({
      text: comment.text,
      isReply: comment.isReply,
    })),
  };

  const response = (await browser.runtime.sendMessage(
    request,
  )) as ChatResponse | undefined;

  if (!response) {
    throw new TypeError('The summary backend could not be reached.');
  }

  if (response.ok) return response.answer;

  if (response.errorName === 'SummaryBackendNotConfiguredError') {
    throw new SummaryBackendNotConfiguredError();
  }

  if (typeof response.status === 'number') {
    throw new CloudSummaryRequestError(response.status, response.errorMessage);
  }

  if (response.errorName === 'AbortError') {
    const error = new DOMException(response.errorMessage, 'AbortError');
    throw error;
  }

  throw new Error(response.errorMessage);
}

export function getCloudSummaryErrorMessage(error: unknown): string {
  if (error instanceof SummaryBackendNotConfiguredError) {
    return 'The cloud summary service is not configured. Set WXT_SUMMARY_API_URL to your Coolify backend and rebuild the extension.';
  }

  if (error instanceof CloudSummaryRequestError) {
    if (error.status === 401 && error.message === 'Unauthorized.') {
      return 'The summary backend rejected this extension. Check WXT_SUMMARY_API_TOKEN.';
    }

    if (error.status === 429) {
      return (
        error.message ||
        'The free AI service is busy or rate-limited. Please wait a minute and try again.'
      );
    }

    if (error.status === 413) {
      return 'The captured comments are too large for one summary request.';
    }

    return error.message;
  }

  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'The cloud AI took too long to respond. Please try again.';
  }

  if (error instanceof TypeError) {
    return 'The summary backend could not be reached. Check its URL and your internet connection.';
  }

  return error instanceof Error
    ? error.message
    : 'The comments could not be summarized.';
}
