export interface IncomingComment {
  text: string;
  isReply?: boolean;
  likeCount?: string | null;
}

export interface SummaryRequest {
  videoId: string;
  videoTitle: string;
  comments: IncomingComment[];
  language: string;
  languageName: string;
  modelId?: string;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatRequest {
  videoId: string;
  videoTitle: string;
  question: string;
  history: ChatTurn[];
  comments: IncomingComment[];
  language: string;
  languageName: string;
  modelId?: string;
}

export type GenerateFormat = 'paragraph' | 'answer';

export interface GenerateTextOptions {
  prompt: string;
  systemText: string;
  model: string;
  format: GenerateFormat;
  signal?: AbortSignal;
}

export type ProviderId =
  | 'gemini'
  | 'openrouter'
  | 'deepseek'
  | 'groq'
  | 'openai';

export interface CatalogModel {
  id: string;
  provider: ProviderId;
  model: string;
  label: string;
  description: string;
}

export interface AvailableModel extends CatalogModel {
  configured: true;
}

export type AiFailureCode =
  | 'DAILY_QUOTA'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'EMPTY_RESPONSE'
  | 'CONTEXT_TOO_LARGE'
  | 'PROVIDER_ERROR'
  | 'NETWORK';

export class AiRequestError extends Error {
  readonly code: AiFailureCode;
  readonly detail: string;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(
    code: AiFailureCode,
    detail = '',
    options: { retryable?: boolean; status?: number } = {},
  ) {
    super(code);
    this.name = 'AiRequestError';
    this.code = code;
    this.detail = detail;
    this.retryable = options.retryable ?? false;
    this.status = options.status;
  }
}
