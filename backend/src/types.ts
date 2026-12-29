export interface IncomingComment {
  text: string;
  isReply: boolean;
  /** Left out when there are none, or when the extension could not read the number. */
  likes?: number;
}

export interface SummaryRequest {
  videoId: string;
  videoTitle: string;
  /** Every comment, each parent followed by its replies. */
  comments: IncomingComment[];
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
  /** What the summary of a long thread was written from. The extension keeps it. */
  notes: string;
}

export type AnswerFormat = 'paragraph' | 'answer' | 'notes';
