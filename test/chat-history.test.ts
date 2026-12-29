import { describe, expect, it } from 'vitest';
import * as server from '../backend/src/validation';
import {
  answeredTurns,
  historyForRequest,
  MAX_HISTORY_TURNS,
  MAX_TURN_CHARACTERS,
  type ChatTurn,
} from '@/lib/chat-history';

const user = (text: string): ChatTurn => ({ role: 'user', text });
const assistant = (text: string): ChatTurn => ({ role: 'assistant', text });

describe('chat history', () => {
  it('has the same limits as the server', () => {
    expect(MAX_HISTORY_TURNS).toBe(server.MAX_HISTORY_TURNS);
    expect(MAX_TURN_CHARACTERS).toBe(server.MAX_TURN_CHARACTERS);
  });

  it('leaves out questions that failed', () => {
    const messages = [user('failed'), user('a'), assistant('A'), user('b'), assistant('B'), user('c')];
    expect(answeredTurns(messages).map(({ text }) => text)).toEqual(['a', 'A', 'b', 'B']);
  });

  it('keeps the newest turns and shortens long ones', () => {
    const messages = Array.from({ length: 20 }, (_, index) => [
      user(`question ${index}`),
      assistant('😀'.repeat(MAX_TURN_CHARACTERS)),
    ]).flat();
    const history = historyForRequest(messages);
    expect(history).toHaveLength(MAX_HISTORY_TURNS);
    expect(history[0]).toEqual(user('question 14'));
    for (const { text } of history) {
      expect(text.length).toBeLessThanOrEqual(MAX_TURN_CHARACTERS);
      expect(text.isWellFormed()).toBe(true);
    }
  });
});
