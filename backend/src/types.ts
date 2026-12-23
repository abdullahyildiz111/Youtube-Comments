export interface IncomingComment {
  text: string;
  isReply: boolean;
}

export interface SummaryRequest {
  videoId: string;
  videoTitle: string;
  comments: IncomingComment[];
  /** Comments captured on the page. Larger than comments.length for a sampled thread. */
  totalComments: number;
  language: string;
  languageName: string;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatRequest extends SummaryRequest {
  question: string;
  history: ChatTurn[];
}

export type AnswerFormat = 'paragraph' | 'answer';
