import {
  countGuestSummary,
  forgetToken,
  isGuest,
  readAccount,
  saveAccountStatus,
  type AccountStatus,
} from '@/lib/account';
import { sendAiRequest, type OnProgress } from '@/lib/ai-request';
import { SummaryBackendNotConfiguredError, getBackendUrl } from '@/lib/backend';
import type { ChatTurn } from '@/lib/chat-history';
import type { YouTubeComment } from '@/lib/comments';
import { hasAgreedToAi } from '@/lib/consent';
import { parseLikeCount } from '@/lib/like-count';

// Pages may not call the API, so the page hands the comments to the background
// in parts, and hears about the progress and the result in messages. A pending
// reply would not do: Chrome stops a background that is busy with one message
// for more than 5 minutes.
export const AI_UPLOAD_MESSAGE = 'comment-catcher:ai-upload' as const;
const AI_RUN_MESSAGE = 'comment-catcher:ai-run' as const;

const COMMENTS_PER_MESSAGE = 400;
// Chrome also stops a background that has done nothing for 30 seconds.
const HEARTBEAT_MS = 15_000;
// Checks without a sign of life until the page gives up.
const MAX_SILENT_CHECKS = 4;

export interface ModelComment {
  text: string;
  isReply: boolean;
  likes?: number;
}

export interface AiTask {
  kind: 'summary' | 'question';
  videoId: string;
  videoTitle: string;
  language: string;
  question?: string;
  history?: ChatTurn[];
  /** What a summary of this thread was written from. Most questions need no more. */
  notes?: string;
}

export interface AiResult {
  text: string;
  commentCount: number;
  /** Comments the AI read. Less than commentCount if some had to be skipped. */
  usedComments?: number;
  /** Only for summaries of long threads. */
  notes?: string;
  model: string;
}

export type AiUploadMessage = { type: typeof AI_UPLOAD_MESSAGE; uploadId: string } & (
  | { phase: 'begin'; task: AiTask }
  | { phase: 'comments'; comments: ModelComment[] }
  | { phase: 'run' }
);

interface AiFailure {
  message: string;
  name?: string;
  status?: number;
}

type AiRunMessage = { type: typeof AI_RUN_MESSAGE; uploadId: string } & (
  | { event: 'alive' }
  | { event: 'progress'; done: number; total: number }
  | { event: 'done'; result: AiResult }
  | { event: 'failed'; failure: AiFailure }
);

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

/** Asks our API for a summary or an answer. Runs in the background. */
async function requestResult(
  { kind, ...task }: AiTask,
  comments: ModelComment[],
  signal: AbortSignal,
  onProgress: OnProgress,
): Promise<AiResult> {
  if (comments.length === 0) throw new Error('No comments were found to summarize.');
  // The popup asks at the button. Nothing leaves the browser if that did not happen.
  if (isGuest(await readAccount()) && !(await hasAgreedToAi())) {
    throw new Error('The comments could not be summarized.');
  }

  const token = await readToken();
  const { status, payload } = await sendAiRequest({
    url: getBackendUrl(kind === 'summary' ? '/summarize' : '/chat'),
    token,
    body: { ...task, comments },
    signal,
    onProgress,
  });

  // Every AI reply says what is left this month, or that the sign-in has ended.
  if (payload.code === 'SIGN_IN') await forgetToken(token);
  else if (payload.account) await saveAccountStatus(token, payload.account as AccountStatus);

  const { error, usedComments, notes } = payload;
  if (status !== 200) {
    throw new CloudSummaryRequestError(
      status,
      typeof error === 'string' && error ? error : 'The AI service returned an error.',
    );
  }
  const text = kind === 'summary' ? payload.summary : payload.answer;
  if (typeof text !== 'string' || !text.trim() || typeof payload.commentCount !== 'number') {
    throw new Error('The AI service returned an invalid response.');
  }
  if (kind === 'summary' && !token) await countGuestSummary();

  return {
    text: text.trim(),
    commentCount: payload.commentCount,
    usedComments: typeof usedComments === 'number' ? usedComments : undefined,
    notes: typeof notes === 'string' ? notes : undefined,
    model: typeof payload.model === 'string' ? payload.model : 'AI',
  };
}

/** Runs in the background, and tells the page that asked how it goes. */
export async function runAiTask(
  uploadId: string,
  task: AiTask,
  comments: ModelComment[],
  sendToPage: (message: unknown) => Promise<unknown>,
): Promise<void> {
  const controller = new AbortController();
  const tell = async (event: DistributiveOmit<AiRunMessage, 'type' | 'uploadId'>) => {
    const heard = await sendToPage({ type: AI_RUN_MESSAGE, uploadId, ...event }).catch(() => false);
    // The page is gone, so nobody would get the answer.
    if (heard !== true) controller.abort();
  };

  const heartbeat = setInterval(() => void tell({ event: 'alive' }), HEARTBEAT_MS);
  try {
    const result = await requestResult(task, comments, controller.signal, (done, total) => {
      void tell({ event: 'progress', done, total });
    });
    await tell({ event: 'done', result });
  } catch (error) {
    const { message, name, status } = error as Partial<CloudSummaryRequestError>;
    await tell({
      event: 'failed',
      failure: { message: message || 'The comments could not be summarized.', name, status },
    });
  } finally {
    clearInterval(heartbeat);
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function toError({ message, name, status }: AiFailure): Error {
  if (name === 'SummaryBackendNotConfiguredError') return new SummaryBackendNotConfiguredError();
  if (name === 'AbortError') return new DOMException(message, name);
  if (name === 'TypeError') return new TypeError(message);
  return status === undefined ? new Error(message) : new CloudSummaryRequestError(status, message);
}

/**
 * What the AI gets to see of the comments. `listed` is every thread in display
 * order, each parent followed by its replies.
 */
export function toModelComments(listed: YouTubeComment[], pageLanguage: string): ModelComment[] {
  return listed.flatMap(({ text, isReply, likeCount }) => {
    // The API takes no comment without text. One that is only a GIF or a picture says so in its text.
    if (!text.trim()) return [];
    return [{ text: text.trim(), isReply, likes: parseLikeCount(likeCount, pageLanguage) || undefined }];
  });
}

/** Sends a task and all comments to the background, and waits for the result. Runs in the page. */
export async function askAi(
  task: AiTask,
  comments: ModelComment[],
  onProgress: OnProgress = () => {},
): Promise<AiResult> {
  const uploadId = crypto.randomUUID();
  const send = async (part: DistributiveOmit<AiUploadMessage, 'type' | 'uploadId'>) => {
    const message = { type: AI_UPLOAD_MESSAGE, uploadId, ...part };
    if ((await browser.runtime.sendMessage(message)) !== true) {
      throw new TypeError('The background did not answer.');
    }
  };

  let onMessage: Parameters<typeof browser.runtime.onMessage.addListener>[0] | undefined;
  let checks: ReturnType<typeof setInterval> | undefined;
  try {
    const result = new Promise<AiResult>((resolve, reject) => {
      let silentChecks = 0;
      onMessage = (message: unknown, _sender: unknown, reply: (heard: boolean) => void) => {
        const update = message as AiRunMessage;
        if (update?.type !== AI_RUN_MESSAGE || update.uploadId !== uploadId) return undefined;
        reply(true);
        silentChecks = 0;
        if (update.event === 'progress') onProgress(update.done, update.total);
        if (update.event === 'done') resolve(update.result);
        if (update.event === 'failed') reject(toError(update.failure));
        return undefined;
      };
      browser.runtime.onMessage.addListener(onMessage);
      // Counted instead of timed. After a tab was frozen, the first check comes
      // before the messages that were waiting for it.
      checks = setInterval(() => {
        silentChecks += 1;
        if (silentChecks < MAX_SILENT_CHECKS) return;
        reject(new DOMException('The background went silent.', 'AbortError'));
      }, HEARTBEAT_MS);
    });
    // Its failure is handled below, also when sending fails first.
    result.catch(() => {});

    await send({ phase: 'begin', task });
    for (let index = 0; index < comments.length; index += COMMENTS_PER_MESSAGE) {
      await send({
        phase: 'comments',
        comments: comments.slice(index, index + COMMENTS_PER_MESSAGE),
      });
    }
    await send({ phase: 'run' });
    return await result;
  } finally {
    clearInterval(checks);
    if (onMessage) browser.runtime.onMessage.removeListener(onMessage);
  }
}

export function getCloudSummaryErrorMessage(error: unknown): string {
  if (error instanceof SummaryBackendNotConfiguredError) {
    return 'The AI service is not available right now. Please try again later.';
  }

  if (error instanceof CloudSummaryRequestError) {
    if (error.status === 401 && error.message === 'Unauthorized.') {
      return 'The AI service is not available right now. Please try again later.';
    }

    if (error.status === 429) {
      return error.message || 'The AI service is busy. Please try again shortly.';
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
    return 'Our server could not be reached. Check your internet connection and try again.';
  }

  return error instanceof Error
    ? error.message
    : 'The comments could not be summarized.';
}
