import { isReplyLanguageCode } from '@/lib/languages';

export const DEFAULT_REPLY_LANGUAGE = 'en';
export const DEFAULT_AI_MODEL_ID = 'gemini:gemini-3.5-flash-lite';

export const AUTO_SUMMARIZE_KEY = 'comment-catcher:auto-summarize';
// Fresh key: ON shows replies YouTube's Top view leaves out. Default OFF
// matches the counts on the watch page.
export const SHOW_SPAM_KEY = 'comment-catcher:show-spam-comments';
export const REPLY_LANGUAGE_KEY = 'comment-catcher:reply-language';
export const AI_MODEL_KEY = 'comment-catcher:ai-model';

export async function getAutoSummarizeEnabled(): Promise<boolean> {
  const stored = await browser.storage.local.get(AUTO_SUMMARIZE_KEY);
  return stored[AUTO_SUMMARIZE_KEY] === true;
}

export async function setAutoSummarizeEnabled(enabled: boolean): Promise<void> {
  await browser.storage.local.set({
    [AUTO_SUMMARIZE_KEY]: enabled,
  });
}

export async function getShowSpamComments(): Promise<boolean> {
  const stored = await browser.storage.local.get(SHOW_SPAM_KEY);
  return stored[SHOW_SPAM_KEY] === true;
}

export async function setShowSpamComments(enabled: boolean): Promise<void> {
  await browser.storage.local.set({
    [SHOW_SPAM_KEY]: enabled,
  });
}

export async function getReplyLanguage(): Promise<string> {
  const stored = await browser.storage.local.get(REPLY_LANGUAGE_KEY);
  const value = stored[REPLY_LANGUAGE_KEY];
  if (isReplyLanguageCode(value)) return value;
  await setReplyLanguage(DEFAULT_REPLY_LANGUAGE);
  return DEFAULT_REPLY_LANGUAGE;
}

export async function setReplyLanguage(language: string): Promise<void> {
  if (!isReplyLanguageCode(language)) return;
  await browser.storage.local.set({
    [REPLY_LANGUAGE_KEY]: language,
  });
}

export function isAiModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]+:[a-zA-Z0-9._/-]+$/.test(value);
}

export async function getSelectedAiModel(): Promise<string> {
  const stored = await browser.storage.local.get(AI_MODEL_KEY);
  const value = stored[AI_MODEL_KEY];
  if (isAiModelId(value)) return value;
  return DEFAULT_AI_MODEL_ID;
}

export async function setSelectedAiModel(modelId: string): Promise<void> {
  if (!isAiModelId(modelId)) return;
  await browser.storage.local.set({
    [AI_MODEL_KEY]: modelId,
  });
}
