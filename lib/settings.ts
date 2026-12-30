import { mayAutoSummarize, readAccount } from '@/lib/account';
import { isReplyLanguageCode } from '@/lib/languages';

export const DEFAULT_REPLY_LANGUAGE = 'en';

export const AUTO_SUMMARIZE_KEY = 'comment-catcher:auto-summarize';
// Fresh key: ON shows replies YouTube's Top view leaves out. Default OFF
// matches the counts on the watch page.
export const SHOW_SPAM_KEY = 'comment-catcher:show-spam-comments';
export const REPLY_LANGUAGE_KEY = 'comment-catcher:reply-language';

/** What opening a video starts by itself. */
export interface AutoMode {
  /** Load all comments, which everyone can have. */
  load: boolean;
  /** Then summarize them, if the account's plan includes it. */
  summarize: boolean;
}

/** Auto is on until someone switches it off. Takes what is stored, which is nothing before that. */
export function isAutoOn(stored: unknown): boolean {
  return stored !== false;
}

export async function getAutoMode(): Promise<AutoMode> {
  const [stored, account] = await Promise.all([
    browser.storage.local.get(AUTO_SUMMARIZE_KEY),
    readAccount(),
  ]);
  const load = isAutoOn(stored[AUTO_SUMMARIZE_KEY]);
  return { load, summarize: load && mayAutoSummarize(account) };
}

export async function setAutoEnabled(enabled: boolean): Promise<void> {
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
  const browserLanguage = browser.i18n.getUILanguage();
  const language =
    [browserLanguage, browserLanguage.split('-')[0]].find(isReplyLanguageCode) ??
    DEFAULT_REPLY_LANGUAGE;
  await setReplyLanguage(language);
  return language;
}

export async function setReplyLanguage(language: string): Promise<void> {
  if (!isReplyLanguageCode(language)) return;
  await browser.storage.local.set({
    [REPLY_LANGUAGE_KEY]: language,
  });
}
