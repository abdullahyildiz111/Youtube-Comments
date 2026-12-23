import { limitComments } from './comment-budget.js';
import type { ChatRequest, ChatTurn, IncomingComment, SummaryRequest } from './types.js';

// More comments than the largest byte budget can hold, so a real request never hits it.
const MAX_COMMENTS = 60_000;
const MAX_TOTAL_COMMENTS = 100_000_000;
const MAX_QUESTION_CHARACTERS = 800;
const MAX_HISTORY_TURNS = 12;
const MAX_TURN_CHARACTERS = 2_000;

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

/** Returns the request with its comments cut to the budget, or what is wrong with it. */
export function validateSummaryRequest(
  value: unknown,
  commentBytes: number,
): SummaryRequest | string {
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
    const { text, isReply } = (comment ?? {}) as { text?: unknown; isReply?: unknown };
    if (typeof text !== 'string' || !text.trim()) {
      return 'Every comment must contain text.';
    }
    received.push({ text, isReply: isReply === true });
  }

  const language = readReplyLanguage(candidate.language);
  if (typeof language === 'string') return language;

  const claimedTotal = candidate.totalComments;
  const totalComments =
    typeof claimedTotal === 'number' &&
    Number.isInteger(claimedTotal) &&
    claimedTotal >= received.length &&
    claimedTotal <= MAX_TOTAL_COMMENTS
      ? claimedTotal
      : received.length;

  return {
    videoId: candidate.videoId,
    videoTitle: candidate.videoTitle.trim(),
    comments: limitComments(received, commentBytes),
    totalComments,
    language: language.code,
    languageName: language.name,
  };
}

export function validateChatRequest(value: unknown, commentBytes: number): ChatRequest | string {
  const base = validateSummaryRequest(value, commentBytes);
  if (typeof base === 'string') return base;

  const { question, history: turns } = value as { question?: unknown; history?: unknown };

  if (
    typeof question !== 'string' ||
    !question.trim() ||
    question.length > MAX_QUESTION_CHARACTERS
  ) {
    return `A question of 1-${MAX_QUESTION_CHARACTERS} characters is required.`;
  }

  const history: ChatTurn[] = [];
  if (turns != null) {
    if (!Array.isArray(turns) || turns.length > MAX_HISTORY_TURNS) {
      return `Chat history must contain at most ${MAX_HISTORY_TURNS} messages.`;
    }

    for (const turn of turns as unknown[]) {
      const { role, text } = (turn ?? {}) as { role?: unknown; text?: unknown };
      if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') {
        return 'Each chat message must include a role and text.';
      }

      const trimmed = text.trim();
      if (!trimmed || trimmed.length > MAX_TURN_CHARACTERS) {
        return `Each chat message must contain 1-${MAX_TURN_CHARACTERS} characters.`;
      }
      history.push({ role, text: trimmed });
    }
  }

  return { ...base, question: question.trim(), history };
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
