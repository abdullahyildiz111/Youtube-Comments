import type { ChatRequest, ChatTurn, IncomingComment, SummaryRequest } from './types.js';

export function commentsBlock(comments: IncomingComment[], startIndex = 1): string {
  return comments
    .map(
      (comment, index) =>
        `${startIndex + index}. ${comment.isReply ? '[reply] ' : ''}${JSON.stringify(
          comment.text,
        )}`,
    )
    .join('\n');
}

export function buildPrompt(request: SummaryRequest, comments: IncomingComment[]): string {
  return [
    `Video title: ${JSON.stringify(request.videoTitle)}`,
    `Captured comments: ${request.comments.length}`,
    `Comments included in this summary: ${comments.length}`,
    '',
    `Summarize the discussion below. Reflect recurring themes, overall sentiment, consensus, and meaningful disagreements. Weight repeated opinions appropriately, do not invent facts, and do not name individual commenters. Return exactly one concise paragraph written entirely in ${request.languageName}, even when the comments use another language.`,
    '',
    '<comments>',
    commentsBlock(comments),
    '</comments>',
  ].join('\n');
}

export function buildChunkPrompt(
  request: SummaryRequest,
  chunk: IncomingComment[],
  chunkIndex: number,
  chunkCount: number,
  startIndex: number,
): string {
  return [
    `Video title: ${JSON.stringify(request.videoTitle)}`,
    `This is part ${chunkIndex + 1} of ${chunkCount} from a sampled set of comments.`,
    '',
    `Summarize only this portion. Reflect recurring themes, overall sentiment, consensus, and meaningful disagreements. Do not invent facts and do not name individual commenters. Return exactly one concise paragraph written entirely in ${request.languageName}, even when the comments use another language.`,
    '',
    '<comments>',
    commentsBlock(chunk, startIndex),
    '</comments>',
  ].join('\n');
}

export function buildMergePrompt(request: SummaryRequest, partials: string[]): string {
  const summaryLines = partials
    .map((partial, index) => `${index + 1}. ${JSON.stringify(partial)}`)
    .join('\n');

  return [
    `Video title: ${JSON.stringify(request.videoTitle)}`,
    `These notes cover a YouTube comment thread in ${partials.length} parts.`,
    '',
    `Combine the notes into exactly one concise paragraph that reflects the overall discussion: recurring themes, sentiment, consensus, and meaningful disagreements. Weight repeated opinions appropriately, do not invent facts, and do not name individual commenters. Write the paragraph entirely in ${request.languageName}.`,
    '',
    '<notes>',
    summaryLines,
    '</notes>',
  ].join('\n');
}

function historyBlock(history: ChatTurn[]): string {
  if (history.length === 0) return '';

  return [
    '<conversation>',
    ...history.map(
      (turn) =>
        `${turn.role === 'user' ? 'User' : 'Assistant'}: ${JSON.stringify(turn.text)}`,
    ),
    '</conversation>',
    '',
  ].join('\n');
}

export function buildChatPrompt(request: ChatRequest, comments: IncomingComment[]): string {
  return [
    `Video title: ${JSON.stringify(request.videoTitle)}`,
    `Captured comments: ${request.comments.length}`,
    `Comments included for this answer: ${comments.length}`,
    '',
    historyBlock(request.history),
    `Question: ${JSON.stringify(request.question)}`,
    '',
    `Answer using only the comments below. If they do not contain enough information, say so. Be concise. Write the entire answer in ${request.languageName}, even when the question or the comments use another language. Do not invent facts or name individual commenters unless asked.`,
    '',
    '<comments>',
    commentsBlock(comments),
    '</comments>',
  ].join('\n');
}

export function buildChatChunkPrompt(
  request: ChatRequest,
  chunk: IncomingComment[],
  chunkIndex: number,
  chunkCount: number,
  startIndex: number,
): string {
  return [
    `Video title: ${JSON.stringify(request.videoTitle)}`,
    `This is part ${chunkIndex + 1} of ${chunkCount} from a sampled comment set.`,
    `Question: ${JSON.stringify(request.question)}`,
    '',
    `Extract only facts from this portion that help answer the question. If nothing here is relevant, return exactly NONE and no other words. Otherwise write the facts in ${request.languageName}. Do not invent facts.`,
    '',
    '<comments>',
    commentsBlock(chunk, startIndex),
    '</comments>',
  ].join('\n');
}

export function buildChatMergePrompt(request: ChatRequest, notes: string[]): string {
  return [
    `Video title: ${JSON.stringify(request.videoTitle)}`,
    `These notes were gathered from a YouTube comment thread.`,
    '',
    historyBlock(request.history),
    `Question: ${JSON.stringify(request.question)}`,
    '',
    `Write a concise answer from the notes. If the notes are not enough, say so. Write the entire answer in ${request.languageName}, even when the question or the notes use another language. Do not invent facts or name individual commenters unless asked.`,
    '',
    '<notes>',
    notes.map((note, index) => `${index + 1}. ${JSON.stringify(note)}`).join('\n'),
    '</notes>',
  ].join('\n');
}
