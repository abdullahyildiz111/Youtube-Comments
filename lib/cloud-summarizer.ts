import type { YouTubeComment } from '@/lib/comments';
import {
  selectCommentsForModel,
  type ModelCommentPayload,
} from '@/lib/comment-budget';
import { DEFAULT_AI_MODEL_ID, getSelectedAiModel } from '@/lib/settings';

const LOCAL_API_ORIGIN = 'http://localhost:3000';
const REQUEST_TIMEOUT_MS = 180_000;
const MAX_REQUEST_TIMEOUT_MS = 480_000;

function modelTimeoutMs(commentCount: number): number {
  // Comments are sampled before upload, so requests finish much sooner than the
  // old multi-minute free-tier chunk waits. Keep a generous but bounded ceiling.
  return Math.min(
    MAX_REQUEST_TIMEOUT_MS,
    Math.max(REQUEST_TIMEOUT_MS, 90_000 + commentCount * 40),
  );
}

export const SUMMARY_UPLOAD_MESSAGE = 'comment-catcher:summary-upload' as const;

export interface SummaryUploadMessage {
  type: typeof SUMMARY_UPLOAD_MESSAGE;
  phase: 'begin' | 'chunk' | 'finish';
  uploadId: string;
  kind: 'summary' | 'chat';
  videoId?: string;
  videoTitle?: string;
  language?: string;
  modelId?: string;
  question?: string;
  history?: ChatTurn[];
  comments?: ModelCommentPayload[];
}

export const SUMMARIZE_MESSAGE = 'comment-catcher:summarize' as const;
export const CHAT_MESSAGE = 'comment-catcher:chat' as const;

interface SummaryApiResponse {
  summary?: string;
  commentCount?: number;
  usedComments?: number;
  model?: string;
  error?: string;
  code?: string;
}

export interface CloudSummary {
  text: string;
  commentCount: number;
  model: string;
}

export interface SummarizeRequest {
  type: typeof SUMMARIZE_MESSAGE;
  videoId: string;
  videoTitle: string;
  language: string;
  modelId?: string;
  comments: ModelCommentPayload[];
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
  modelId?: string;
  question: string;
  history: ChatTurn[];
  comments: ModelCommentPayload[];
}

export interface CloudChatAnswer {
  text: string;
  commentCount: number;
  model: string;
}

export interface AvailableAiModel {
  id: string;
  provider: string;
  label: string;
  description: string;
}

export interface ModelsApiResponse {
  defaultModel?: string;
  models?: AvailableAiModel[];
  error?: string;
}

type SummarizeResponse =
  | { ok: true; summary: CloudSummary }
  | {
      ok: false;
      errorMessage: string;
      errorName?: string;
      status?: number;
    };

export class SummaryBackendNotConfiguredError extends Error {
  constructor() {
    super('The summary backend URL is not configured.');
    this.name = 'SummaryBackendNotConfiguredError';
  }
}

export class CloudSummaryRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'CloudSummaryRequestError';
  }
}

function getBackendUrl(path: '/summarize' | '/chat' | '/models'): string {
  const configuredUrl = import.meta.env.WXT_SUMMARY_API_URL?.trim();
  const rawUrl = configuredUrl || (import.meta.env.DEV ? LOCAL_API_ORIGIN : '');

  if (!rawUrl) throw new SummaryBackendNotConfiguredError();

  try {
    const url = new URL(rawUrl);
    url.pathname = path;
    return url.href;
  } catch {
    throw new SummaryBackendNotConfiguredError();
  }
}

function apiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const apiToken = import.meta.env.WXT_SUMMARY_API_TOKEN?.trim();
  if (apiToken) {
    headers.Authorization = `Bearer ${apiToken}`;
  }
  return headers;
}

export async function fetchAvailableModels(): Promise<{
  defaultModel: string;
  models: AvailableAiModel[];
}> {
  const response = await fetch(getBackendUrl('/models'), {
    method: 'GET',
    headers: apiHeaders(),
  });

  let payload: ModelsApiResponse = {};
  try {
    payload = (await response.json()) as ModelsApiResponse;
  } catch {
    // Fall through to status handling.
  }

  if (!response.ok) {
    throw new CloudSummaryRequestError(
      response.status,
      payload.error || 'The model list could not be loaded.',
    );
  }

  return {
    defaultModel: payload.defaultModel || DEFAULT_AI_MODEL_ID,
    models: Array.isArray(payload.models) ? payload.models : [],
  };
}

export async function performSummaryFetch(
  comments: ModelCommentPayload[],
  videoId: string,
  videoTitle: string,
  language: string,
  modelId?: string,
): Promise<CloudSummary> {
  if (comments.length === 0) {
    throw new Error('There are no captured comments to summarize.');
  }

  const controller = new AbortController();
  const timeout = globalThis.setTimeout(
    () => controller.abort(),
    modelTimeoutMs(comments.length),
  );

  try {
    const response = await fetch(getBackendUrl('/summarize'), {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({
        videoId,
        videoTitle,
        language,
        modelId: modelId || (await getSelectedAiModel()),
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

    if (!response.ok) {
      throw new CloudSummaryRequestError(
        response.status,
        payload.error || 'The summary service returned an error.',
        payload.code,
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
      model: payload.model || 'Gemini 3.5 Flash-Lite',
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
  modelId?: string;
  yieldBetween?: () => Promise<void>;
}): Promise<CloudSummary | CloudChatAnswer> {
  const uploadId = crypto.randomUUID();
  const modelId = options.modelId || (await getSelectedAiModel());
  const budgeted = selectCommentsForModel(options.comments);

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
    modelId,
    question: options.question,
    history: options.history,
  })) as { ok?: boolean; errorMessage?: string; errorName?: string; status?: number } | undefined;
  if (!begin?.ok) fail(begin, 'The summary backend could not be reached.');

  for (let index = 0; index < budgeted.comments.length; index += 400) {
    const comments = budgeted.comments.slice(index, index + 400);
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
  const budgeted = selectCommentsForModel(comments);
  const request: SummarizeRequest = {
    type: SUMMARIZE_MESSAGE,
    videoId,
    videoTitle,
    language,
    modelId: await getSelectedAiModel(),
    comments: budgeted.comments,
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

interface ChatApiResponse {
  answer?: string;
  commentCount?: number;
  model?: string;
  error?: string;
  code?: string;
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
  comments: ModelCommentPayload[],
  videoId: string,
  videoTitle: string,
  question: string,
  history: ChatTurn[],
  language: string,
  modelId?: string,
): Promise<CloudChatAnswer> {
  if (comments.length === 0) {
    throw new Error('There are no captured comments to ask about.');
  }

  const controller = new AbortController();
  const timeout = globalThis.setTimeout(
    () => controller.abort(),
    modelTimeoutMs(comments.length),
  );

  try {
    const response = await fetch(getBackendUrl('/chat'), {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({
        videoId,
        videoTitle,
        language,
        modelId: modelId || (await getSelectedAiModel()),
        question,
        history,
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

    if (!response.ok) {
      throw new CloudSummaryRequestError(
        response.status,
        payload.error || 'The chat service returned an error.',
        payload.code,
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
      model: payload.model || 'Gemini 3.5 Flash-Lite',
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
  const budgeted = selectCommentsForModel(comments);
  const request: ChatRequest = {
    type: CHAT_MESSAGE,
    videoId,
    videoTitle,
    language,
    modelId: await getSelectedAiModel(),
    question,
    history,
    comments: budgeted.comments,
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
    if (error.status === 401) {
      return 'The summary backend rejected this extension. Check WXT_SUMMARY_API_TOKEN.';
    }

    if (error.code === 'DAILY_QUOTA' || /quota for today/i.test(error.message)) {
      return (
        error.message ||
        'The AI quota for today is used up. Please try again tomorrow or switch models in settings.'
      );
    }

    if (error.status === 429) {
      return (
        error.message ||
        'The AI service is rate-limited. Please wait a minute and try again, or switch models in settings.'
      );
    }

    if (error.status === 413 || error.code === 'CONTEXT_TOO_LARGE') {
      return (
        error.message ||
        'The captured comments are too large for one summary request.'
      );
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
