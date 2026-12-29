export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

// The API cuts longer conversations to the same size (backend/src/validation.ts).
export const MAX_HISTORY_TURNS = 12;
export const MAX_TURN_CHARACTERS = 4_000;

/** Leaves out questions that never got an answer. */
export function answeredTurns<T extends ChatTurn>(messages: T[]): T[] {
  return messages.filter((message, index) =>
    message.role === 'user'
      ? messages[index + 1]?.role === 'assistant'
      : messages[index - 1]?.role === 'user',
  );
}

/** What the AI needs to know of the conversation to understand the next question. */
export function historyForRequest(messages: ChatTurn[]): ChatTurn[] {
  return answeredTurns(messages)
    .slice(-MAX_HISTORY_TURNS)
    .map(({ role, text }) => ({
      role,
      text:
        text.length <= MAX_TURN_CHARACTERS
          ? text
          : // Cutting between the halves of an emoji would leave a broken character.
            `${text.slice(0, MAX_TURN_CHARACTERS - 1).replace(/[\uD800-\uDBFF]$/, '')}…`,
    }));
}
