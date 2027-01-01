import { SOLD_PLANS, isSoldPlan, type SoldPlan } from './plans.js';
import { shorten } from './text.js';
import type { ChatRequest, ChatTurn, IncomingComment, SummaryRequest } from './types.js';

// Only a guard against nonsense. The size of the body is limited before this.
const MAX_COMMENTS = 300_000;
// YouTube allows 10,000 characters.
const MAX_COMMENT_CHARACTERS = 20_000;
const MAX_QUESTION_CHARACTERS = 800;
// The extension sends no more than this (lib/chat-history.ts).
export const MAX_HISTORY_TURNS = 12;
export const MAX_TURN_CHARACTERS = 4_000;
// Notes on a hundred chunks. Real ones are a small part of this.
const MAX_NOTES_CHARACTERS = 300_000;

const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

function readReplyLanguage(value: unknown): { code: string; name: string } | string {
  const code = value == null || value === '' ? 'en' : value;
  if (typeof code !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z]{4})?(?:-[A-Za-z]{2})?$/.test(code)) {
    return 'Choose a supported language.';
  }

  let name: string | undefined;
  try {
    name = languageNames.of(code);
  } catch {
    return 'Choose a supported language.';
  }

  if (!name || name.toLowerCase() === code.toLowerCase()) {
    return 'Choose a supported language.';
  }

  return { code, name };
}

/** Returns the request, or what is wrong with it. */
export function validateSummaryRequest(value: unknown): SummaryRequest | string {
  if (!value || typeof value !== 'object') {
    return 'The request body must be an object.';
  }

  const candidate = value as Record<string, unknown>;

  if (typeof candidate.videoId !== 'string' || !/^[\w-]{6,20}$/.test(candidate.videoId)) {
    return 'A valid YouTube video ID is required.';
  }

  if (typeof candidate.videoTitle !== 'string' || candidate.videoTitle.length > 500) {
    return 'A valid video title is required.';
  }

  if (
    !Array.isArray(candidate.comments) ||
    candidate.comments.length === 0 ||
    candidate.comments.length > MAX_COMMENTS
  ) {
    return `Between 1 and ${MAX_COMMENTS} comments are required.`;
  }

  const received: IncomingComment[] = [];
  for (const comment of candidate.comments as unknown[]) {
    const { text, isReply, likes } = (comment ?? {}) as Record<string, unknown>;
    if (typeof text !== 'string' || !text.trim()) {
      return 'Every comment must contain text.';
    }
    if (text.length > MAX_COMMENT_CHARACTERS) {
      return `A comment can have at most ${MAX_COMMENT_CHARACTERS} characters.`;
    }
    received.push({
      text,
      isReply: isReply === true,
      likes: Number.isSafeInteger(likes) && Number(likes) > 0 ? Number(likes) : undefined,
    });
  }

  const language = readReplyLanguage(candidate.language);
  if (typeof language === 'string') return language;

  return {
    videoId: candidate.videoId,
    videoTitle: candidate.videoTitle.trim(),
    comments: received,
    language: language.code,
    languageName: language.name,
  };
}

/**
 * Cuts the conversation to its newest turns instead of refusing it, because a
 * person cannot do anything about a conversation that is too long.
 */
function readHistory(value: unknown): ChatTurn[] | string {
  if (value == null) return [];
  if (!Array.isArray(value)) return 'Chat history must be a list of messages.';

  const history: ChatTurn[] = [];
  for (const turn of value.slice(-MAX_HISTORY_TURNS) as unknown[]) {
    const { role, text } = (turn ?? {}) as { role?: unknown; text?: unknown };
    if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') {
      return 'Each chat message must include a role and text.';
    }
    if (text.trim()) history.push({ role, text: shorten(text.trim(), MAX_TURN_CHARACTERS) });
  }
  return history;
}

export function validateChatRequest(value: unknown): ChatRequest | string {
  const base = validateSummaryRequest(value);
  if (typeof base === 'string') return base;

  const { question, history: turns, notes } = value as Record<string, unknown>;

  if (
    typeof question !== 'string' ||
    !question.trim() ||
    question.length > MAX_QUESTION_CHARACTERS
  ) {
    return `A question of 1-${MAX_QUESTION_CHARACTERS} characters is required.`;
  }

  const history = readHistory(turns);
  if (typeof history === 'string') return history;

  return {
    ...base,
    question: question.trim(),
    history,
    // Without usable notes the comments themselves are read.
    notes: typeof notes === 'string' && notes.length <= MAX_NOTES_CHARACTERS ? notes.trim() : '',
  };
}

// Where a browser sends an extension's sign-in result: Chrome and Firefox.
const EXTENSION_REDIRECT =
  /^https:\/\/(?:[a-p]{32}\.chromiumapp\.org|[0-9a-f]{40}\.extensions\.allizom\.org)\/[\w/-]{0,100}$/;

export function validateSignInStart(body: unknown): { redirectUrl: string } | string {
  const redirectUrl = (body as { redirectUrl?: unknown } | null)?.redirectUrl;
  return typeof redirectUrl === 'string' && EXTENSION_REDIRECT.test(redirectUrl)
    ? { redirectUrl }
    : 'redirectUrl is not valid.';
}

export function validateSignInFinish(
  body: unknown,
): { redirectUrl: string; code: string; codeVerifier: string } | string {
  const start = validateSignInStart(body);
  if (typeof start === 'string') return start;
  const { code, codeVerifier } = body as { code?: unknown; codeVerifier?: unknown };
  if (typeof code !== 'string' || !code || code.length > 2_000) return 'code is not valid.';
  if (typeof codeVerifier !== 'string' || codeVerifier.length > 200) {
    return 'codeVerifier is not valid.';
  }
  return { ...start, code, codeVerifier };
}

/** The plan may be left out: people then choose on the website. */
export function validateCheckout(body: unknown): { plan?: SoldPlan } | string {
  const plan = (body as { plan?: unknown } | null)?.plan;
  if (plan === undefined || plan === null) return {};
  return isSoldPlan(plan) ? { plan } : `plan must be one of ${SOLD_PLANS.join(', ')}.`;
}
