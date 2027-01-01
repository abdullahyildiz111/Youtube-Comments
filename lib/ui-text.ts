import { createContext, createElement, useContext, type ReactNode } from 'react';
import { UI_ACCOUNT } from '@/lib/ui-account';
import { UI_BRAZILIAN } from '@/lib/ui-brazilian';
import { UI_CHROME } from '@/lib/ui-chrome';
import { ENGLISH_EXTRA, UI_EXTRA, type ExtraCopy } from '@/lib/ui-extra';
import { UI_PACKS } from '@/lib/ui-translations';

export interface UiCopy extends ExtraCopy {
  autoLabel: string;
  autoTitle: string;
  autoLoadTitle: string;
  darkMode: string;
  refresh: string;
  refreshTitle: string;
  openWindow: string;
  openWindowTitle: string;
  resize: string;
  resizeTitle: string;
  sortBy: string;
  sortComments: string;
  sortTop: string;
  sortTopHint: string;
  sortNewest: string;
  sortNewestHint: string;
  loadingAllStatus: string;
  youtubeLoading: string;
  openAVideo: string;
  metricLoaded: string;
  commentsUnavailable: string;
  commentsDisabledHint: string;
  openYouTubeVideo: string;
  openYouTubeVideoHint: string;
  refreshYouTubeTab: string;
  collectorHint: string;
  aiSummary: string;
  autoSummarizeOn: string;
  summarizeIntro: string;
  summarizeNow: string;
  summarizeAll: string;
  privacyNote: string;
  runsInTab: string;
  keepPopupOpen: string;
  tryAgain: string;
  basedOn: string;
  basedOnPart: string;
  newComments: string;
  cappedAt: string;
  update: string;
  updateTitle: string;
  askComments: string;
  clear: string;
  suggestionSentiment: string;
  suggestionComplaints: string;
  suggestionQuestions: string;
  readingComments: string;
  askPlaceholder: string;
  ask: string;
  loadCommentsFirst: string;
  waitUntilLoaded: string;
  loadWithoutScrolling: string;
  loadWithoutScrollingHint: string;
  loadAllComments: string;
  jumpToComments: string;
  loadedComments: string;
  capturedComments: string;
  stoppedAt: string;
  updatedAt: string;
  updatesAsLoad: string;
  showSpam: string;
  showSpamTitle: string;
  showSpamNewest: string;
  showSpamUnavailable: string;
  exporting: string;
  exportCsvTitle: string;
  exportPdfTitle: string;
  loadAll: string;
  loadingShort: string;
  searchPlaceholder: string;
  searchEmpty: string;
  searching: string;
  searchMatches: string;
  commentsArriving: string;
  hideReplies: string;
  viewReplies: string;
  oneReply: string;
  manyReplies: string;
  pinned: string;
  verified: string;
  lovedByCreator: string;
  noCommentsToSummarize: string;
  refreshThenSummarize: string;
  sendingComments: string;
  loadingFromYouTube: string;
  loadingCount: string;
  noCommentsToExport: string;
  refreshThenLoad: string;
  refreshThenAsk: string;
  couldNotSummarize: string;
  connectingToPage: string;
  languageMenu: string;
  youtubeVideo: string;
  couldNotExport: string;
  couldNotLoadComments: string;
  couldNotAsk: string;
  couldNotLoadThread: string;
  canStillSummarize: string;
  openVideoFirst: string;
  videoChanged: string;
  loadTimedOut: string;
  loadCommentsThenAsk: string;
  aiUnavailable: string;
  dailyQuota: string;
  cloudTooSlow: string;
  backendUnreachable: string;
  tooManyRequests: string;
  aiBusy: string;
  aiTimeout: string;
  account: string;
  guestLeft: string;
  guestUsedUp: string;
  signInTitle: string;
  videosMonthly: string;
  signInForVideos: string;
  signInRequired: string;
  signInWithGoogle: string;
  /** One row below the button, so it has to be short. Links are written as [text](/page), see LinkedText. */
  agreeTerms: string;
  signOut: string;
  freePlan: string;
  namedPlan: string;
  unlimitedPlan: string;
  videosThisMonth: string;
  videosWithoutLimit: string;
  oneVideoWithoutLimit: string;
  resetsOn: string;
  allVideosUsed: string;
  monthlyBudget: string;
  fairUseLimit: string;
  accountsUnavailable: string;
  signInFailed: string;
  signInNotReady: string;
  upgrade: string;
  upgradeOffer: string;
  changePlan: string;
  seePlans: string;
  exportLocked: string;
  manageSubscription: string;
  paymentsUnavailable: string;
  deleteAccount: string;
  deleteWarning: string;
  deletePaidWarning: string;
  cancel: string;
  cancelFailed: string;
}

const EN: UiCopy = {
  ...ENGLISH_EXTRA,
  autoLabel: 'Auto',
  autoTitle: 'Fetch and summarize comments when a video opens',
  autoLoadTitle: 'Load all comments when a video opens, so you can search them',
  darkMode: 'Dark mode',
  refresh: 'Refresh',
  refreshTitle: 'Refresh captured comments',
  openWindow: 'Open in a window',
  openWindowTitle: 'Open in a resizable window',
  resize: 'Resize popup',
  resizeTitle: 'Drag to resize',
  sortBy: 'Sort by',
  sortComments: 'Sort comments',
  sortTop: 'Top',
  sortTopHint: 'Show featured comments',
  sortNewest: 'Newest',
  sortNewestHint: 'Show recent comments, including potential spam',
  loadingAllStatus: 'Loading all comments',
  youtubeLoading: 'YouTube is loading',
  openAVideo: 'Open a video',
  metricLoaded: 'loaded',
  commentsUnavailable: 'Comments are unavailable',
  commentsDisabledHint: 'This video may have comments disabled.',
  openYouTubeVideo: 'Open a YouTube video',
  openYouTubeVideoHint:
    'This extension collects comments from standard YouTube video pages.',
  refreshYouTubeTab: 'Refresh the YouTube tab',
  collectorHint:
    'The collector could not connect. Refresh the video page once, then open this popup again.',
  aiSummary: 'AI summary',
  autoSummarizeOn:
    'Auto summarize is on. Opening a video loads comments and saves the paragraph here.',
  summarizeIntro:
    'Load the comment thread from YouTube, then summarize it with AI. You do not need to scroll the page.',
  summarizeNow: 'Summarize this video now',
  summarizeAll: 'Summarize all comments',
  privacyNote: 'The comments go to our server and an AI service for this. We do not store them.',
  runsInTab: 'This runs in the tab. You can close the popup.',
  keepPopupOpen: 'Fetching the thread in the background. Keep this popup open.',
  tryAgain: 'Try again',
  basedOn: 'Based on {count} comments',
  basedOnPart: 'Based on {used} of {total} comments, the rest were skipped',
  newComments: 'New comments are available',
  cappedAt: 'Stopped early at {count}',
  update: 'Update',
  updateTitle: 'Summarize the comments already loaded',
  askComments: 'Ask the comments',
  clear: 'Clear',
  suggestionSentiment: 'What is the overall sentiment?',
  suggestionComplaints: 'What are people complaining about?',
  suggestionQuestions: 'What questions keep coming up?',
  readingComments: 'Reading the comments…',
  askPlaceholder: 'Ask about these comments',
  ask: 'Ask',
  loadCommentsFirst: 'Load comments first to ask about this video.',
  waitUntilLoaded: 'Wait until comments finish loading or summarizing.',
  loadWithoutScrolling: 'Load comments without scrolling',
  loadWithoutScrollingHint:
    'The extension can request the comment thread from YouTube instead of waiting for comments to appear on the page.',
  loadAllComments: 'Load all comments',
  jumpToComments: 'Jump to comments',
  loadedComments: 'Loaded comments',
  capturedComments: 'Captured comments',
  stoppedAt: 'Stopped at {count} comments',
  updatedAt: 'Updated {time}',
  updatesAsLoad: 'Updates as comments load',
  showSpam: 'Show spam',
  showSpamTitle:
    'Also list the comments and replies YouTube leaves out of its Top view, such as spam. When off, you see what the YouTube page shows.',
  showSpamNewest:
    'YouTube lists everything under Newest, spam included. Sort by Top to leave it out.',
  showSpamUnavailable:
    'Load the whole thread first. Until then a comment missing from Top may simply be one the Top pass has not reached yet.',
  exporting: 'Exporting…',
  exportCsvTitle:
    'Download the loaded comments as a spreadsheet. Show spam applies.',
  exportPdfTitle: 'Download the loaded comments as a PDF. Show spam applies.',
  loadAll: 'Load all',
  loadingShort: 'Loading…',
  searchPlaceholder: 'Search comments',
  searchEmpty: 'No matching comments',
  searching: 'Searching…',
  searchMatches: '{count} matches',
  commentsArriving:
    'YouTube is sending the thread in pages. Comments will appear here as they arrive.',
  hideReplies: 'Hide replies',
  viewReplies: 'View {label}',
  oneReply: '1 reply',
  manyReplies: '{count} replies',
  pinned: 'Pinned',
  verified: 'Verified',
  lovedByCreator: 'Loved by the creator',
  noCommentsToSummarize: 'No comments were found to summarize.',
  refreshThenSummarize: 'Refresh the YouTube tab, then try summarizing again.',
  sendingComments: 'Sending {count} comments to the secure summary service…',
  loadingFromYouTube: 'Loading all comments from YouTube…',
  loadingCount: 'Loading comments from YouTube… {count}',
  noCommentsToExport: 'No comments to export with the current filter.',
  refreshThenLoad: 'Refresh the YouTube tab, then try loading comments again.',
  refreshThenAsk: 'Refresh the YouTube tab, then try asking again.',
  couldNotSummarize: 'The comments could not be summarized.',
  connectingToPage: 'Connecting to this page…',
  languageMenu: 'Summary and chat language',
  youtubeVideo: 'YouTube video',
  couldNotExport: 'Could not export comments. Refresh the YouTube tab, then try again.',
  couldNotLoadComments:
    'Could not load comments. Scroll to the comments section once, then try again.',
  couldNotAsk: 'The comments could not be asked about.',
  couldNotLoadThread: 'Could not load the full comment thread.',
  canStillSummarize: 'You can still summarize the {count} comments already captured.',
  openVideoFirst: 'Open a YouTube video first.',
  videoChanged: 'The video changed before comments finished loading.',
  loadTimedOut: 'Timed out while loading comments from YouTube.',
  loadCommentsThenAsk: 'Load comments first, then ask a question.',
  aiUnavailable: 'The AI service is not available right now. Please try again later.',
  dailyQuota: 'The AI limit for today has been reached. Please try again tomorrow.',
  cloudTooSlow: 'The cloud AI took too long to respond. Please try again.',
  backendUnreachable:
    'Our server could not be reached. Check your internet connection and try again.',
  tooManyRequests: 'Too many summary requests. Please wait a minute.',
  aiBusy: 'The AI service is busy. Please try again shortly.',
  aiTimeout: 'The AI service took too long to respond.',
  account: 'Account',
  guestLeft: '{left} of {limit} free summaries left. No sign-in needed.',
  guestUsedUp: 'You have used your free summaries.',
  signInTitle: 'Free with a Google account',
  videosMonthly: 'videos summarized every month',
  signInForVideos: 'Sign in to summarize {limit} videos free every month.',
  signInRequired: 'Sign in to use the AI features.',
  signInWithGoogle: 'Sign in with Google',
  agreeTerms: 'I agree to the [Terms](/terms) and [Privacy Policy](/privacy)',
  signOut: 'Sign out',
  freePlan: 'Free plan',
  namedPlan: '{name} plan',
  unlimitedPlan: 'Unlimited plan',
  videosThisMonth: '{used} / {limit} videos this month',
  videosWithoutLimit: '{used} videos this month',
  oneVideoWithoutLimit: '1 video this month',
  resetsOn: 'Starts again on {date}',
  allVideosUsed: 'You have used all your videos for this month.',
  monthlyBudget: 'The AI service has reached its limit for this month. Please try again later.',
  fairUseLimit:
    'You have reached the fair-use limit of your plan for this month. It resets next month.',
  accountsUnavailable: 'Accounts are unavailable right now. Please try again shortly.',
  signInFailed: 'Sign-in failed. Please try again.',
  signInNotReady: 'Sign-in is not set up yet.',
  upgrade: 'Upgrade',
  upgradeOffer:
    'Summarize more videos every month, automatically when you open them. Pro and Unlimited also export comments.',
  changePlan: 'Change plan',
  seePlans: 'See plans',
  exportLocked: 'Exporting comments is part of the Pro and Unlimited plans.',
  manageSubscription: 'Manage subscription',
  paymentsUnavailable: 'Payments are unavailable right now. Please try again shortly.',
  deleteAccount: 'Delete account',
  deleteWarning: 'This deletes your account, plan and counts from our server. It cannot be undone.',
  deletePaidWarning: 'Your subscription also ends right away.',
  cancel: 'Cancel',
  cancelFailed:
    'Your subscription could not be cancelled, so nothing was deleted. Please try again later.',
};

// The server can be older or newer than the extension, so its earlier wordings stay here.
const KNOWN_MESSAGES: Record<string, keyof UiCopy> = {
  'Open a YouTube video first.': 'openVideoFirst',
  'The video changed before comments finished loading.': 'videoChanged',
  'Timed out while loading comments from YouTube.': 'loadTimedOut',
  'No comments were found to summarize.': 'noCommentsToSummarize',
  'Load comments first, then ask a question.': 'loadCommentsThenAsk',
  'The comments could not be summarized.': 'couldNotSummarize',
  [EN.aiUnavailable]: 'aiUnavailable',
  'Summary service is not configured.': 'aiUnavailable',
  [EN.dailyQuota]: 'dailyQuota',
  'The free AI quota for today is used up. Please try again tomorrow.': 'dailyQuota',
  'The captured comments are too large for one summary request.': 'commentsTooLarge',
  'The cloud AI took too long to respond. Please try again.': 'cloudTooSlow',
  [EN.backendUnreachable]: 'backendUnreachable',
  'Request body is too large.': 'bodyTooLarge',
  'Request body must be valid JSON.': 'invalidJson',
  'Not found.': 'notFound',
  Unauthorized: 'unauthorized',
  'Unauthorized.': 'unauthorized',
  'Too many summary requests. Please wait a minute.': 'tooManyRequests',
  [EN.aiBusy]: 'aiBusy',
  'The free AI service is busy. Please try again shortly.': 'aiBusy',
  'The AI service took too long to respond.': 'aiTimeout',
  [EN.signInRequired]: 'signInRequired',
  'Sign in to use AI summaries and questions.': 'signInRequired',
  [EN.allVideosUsed]: 'allVideosUsed',
  'You have used all your free summaries for this month.': 'allVideosUsed',
  'You have used all your AI actions for this month.': 'allVideosUsed',
  'The AI service has reached its limit for this month. Please try again later.': 'monthlyBudget',
  'Accounts are unavailable right now. Please try again shortly.': 'accountsUnavailable',
  'Sign-in failed. Please try again.': 'signInFailed',
  'Sign-in is not set up yet.': 'signInNotReady',
  [EN.fairUseLimit]: 'fairUseLimit',
  'You have reached the AI cost limit of your plan for this month. It resets next month.':
    'fairUseLimit',
  [EN.paymentsUnavailable]: 'paymentsUnavailable',
  [EN.cancelFailed]: 'cancelFailed',
  'The AI service could not create a summary.': 'couldNotSummarize',
  'The AI service could not answer that question.': 'couldNotAsk',
  'The AI service returned an error.': 'aiUnavailable',
  'The AI service returned an invalid response.': 'aiUnavailable',
  'The summary backend URL is not configured.': 'aiUnavailable',
  // From the page, see lib/innertube-comments.ts.
  'The YouTube tab could not load the next comment page.': 'couldNotLoadThread',
  'Failed to load comments from YouTube.': 'couldNotLoadThread',
  'YouTube sent an empty answer for a reply thread.': 'couldNotLoadThread',
  'Missing continuation.': 'couldNotLoadThread',
  'YouTube client data is not ready. Refresh the video page.': 'refreshThenLoad',
  'Refresh the YouTube tab after updating the extension, then try again.': 'refreshThenLoad',
  'Could not find YouTube comment data. Refresh the video page, then try again.': 'refreshThenLoad',
  [EN.youtubeRateLimited]: 'youtubeRateLimited',
};

export function localizeMessage(message: string, copy: UiCopy): string {
  const text = message.trim();
  const key = /^YouTube returned \d+ while loading comments\.$/.test(text)
    ? 'couldNotLoadThread'
    : KNOWN_MESSAGES[text];
  return key ? copy[key] : message;
}

/** The name on a comment. The page has none for some, which it says in English. */
export function authorName(author: string, copy: UiCopy): string {
  return !author || author === EN.unknownAuthor ? copy.unknownAuthor : author;
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    values[key] == null ? '' : String(values[key]),
  );
}

export function languageName(code: string, inLanguage: string): string {
  try {
    return (
      new Intl.DisplayNames([inLanguage, 'en'], { type: 'language' }).of(code) ??
      code
    );
  } catch {
    return code;
  }
}

const SEARCH_COPY: Record<string, Pick<UiCopy, 'searchPlaceholder' | 'searchEmpty' | 'searching' | 'searchMatches'>> = {
  tr: {
    searchPlaceholder: 'Yorumlarda ara',
    searchEmpty: 'Eşleşen yorum yok',
    searching: 'Aranıyor…',
    searchMatches: '{count} eşleşme',
  },
  ar: {
    searchPlaceholder: 'ابحث في التعليقات',
    searchEmpty: 'لا توجد تعليقات مطابقة',
    searching: 'جارٍ البحث…',
    searchMatches: 'النتائج: {count}',
  },
  de: {
    searchPlaceholder: 'Kommentare durchsuchen',
    searchEmpty: 'Keine passenden Kommentare',
    searching: 'Suche…',
    searchMatches: '{count} Treffer',
  },
  es: {
    searchPlaceholder: 'Buscar comentarios',
    searchEmpty: 'No hay comentarios coincidentes',
    searching: 'Buscando…',
    searchMatches: '{count} coincidencias',
  },
  fr: {
    searchPlaceholder: 'Rechercher dans les commentaires',
    searchEmpty: 'Aucun commentaire correspondant',
    searching: 'Recherche…',
    searchMatches: '{count} résultats',
  },
  ru: {
    searchPlaceholder: 'Искать в комментариях',
    searchEmpty: 'Нет совпадений',
    searching: 'Поиск…',
    searchMatches: 'Совпадений: {count}',
  },
  zh: {
    searchPlaceholder: '搜索评论',
    searchEmpty: '没有匹配的评论',
    searching: '正在搜索…',
    searchMatches: '{count} 条结果',
  },
  ja: {
    searchPlaceholder: 'コメントを検索',
    searchEmpty: '一致するコメントはありません',
    searching: '検索中…',
    searchMatches: '{count} 件',
  },
  ko: {
    searchPlaceholder: '댓글 검색',
    searchEmpty: '일치하는 댓글 없음',
    searching: '검색 중…',
    searchMatches: '{count}개 결과',
  },
  pt: {
    searchPlaceholder: 'Pesquisar comentários',
    searchEmpty: 'Nenhum comentário correspondente',
    searching: 'A pesquisar…',
    searchMatches: '{count} resultados',
  },
  it: {
    searchPlaceholder: 'Cerca nei commenti',
    searchEmpty: 'Nessun commento corrispondente',
    searching: 'Ricerca…',
    searchMatches: '{count} risultati',
  },
  hi: {
    searchPlaceholder: 'टिप्पणियाँ खोजें',
    searchEmpty: 'कोई मेल खाती टिप्पणी नहीं',
    searching: 'खोज रहे हैं…',
    searchMatches: '{count} परिणाम',
  },
  id: {
    searchPlaceholder: 'Cari komentar',
    searchEmpty: 'Tidak ada komentar yang cocok',
    searching: 'Mencari…',
    searchMatches: '{count} hasil',
  },
  vi: {
    searchPlaceholder: 'Tìm trong bình luận',
    searchEmpty: 'Không có bình luận khớp',
    searching: 'Đang tìm…',
    searchMatches: '{count} kết quả',
  },
  uk: {
    searchPlaceholder: 'Шукати в коментарях',
    searchEmpty: 'Немає збігів',
    searching: 'Пошук…',
    searchMatches: '{count} збігів',
  },
  pl: {
    searchPlaceholder: 'Szukaj w komentarzach',
    searchEmpty: 'Brak pasujących komentarzy',
    searching: 'Szukanie…',
    searchMatches: '{count} wyników',
  },
  nl: {
    searchPlaceholder: 'Zoek in reacties',
    searchEmpty: 'Geen overeenkomende reacties',
    searching: 'Zoeken…',
    searchMatches: '{count} resultaten',
  },
  fa: {
    searchPlaceholder: 'جستجو در دیدگاه‌ها',
    searchEmpty: 'دیدگاهی پیدا نشد',
    searching: 'در حال جستجو…',
    searchMatches: '{count} نتیجه',
  },
  he: {
    searchPlaceholder: 'חיפוש בתגובות',
    searchEmpty: 'אין תגובות תואמות',
    searching: 'מחפש…',
    searchMatches: '{count} תוצאות',
  },
};

/** Languages the popup is translated to that read from right to left. */
const RIGHT_TO_LEFT = ['ar', 'fa', 'he'];

export function textDirection(language: string): 'rtl' | 'ltr' {
  return RIGHT_TO_LEFT.includes(language.split('-')[0] ?? '') ? 'rtl' : 'ltr';
}

/** Every language the interface is in, without the region. */
export const UI_LANGUAGES: readonly string[] = ['en', ...Object.keys(UI_ACCOUNT)];

/** The texts for a language tag such as "de-AT", or the English ones if there are none. */
export function uiText(language: string): UiCopy {
  const base = language.split('-')[0] ?? language;
  if (base === 'en' || !UI_LANGUAGES.includes(base)) return EN;
  return {
    ...EN,
    ...UI_PACKS[base],
    ...UI_CHROME[base],
    ...SEARCH_COPY[base],
    ...UI_ACCOUNT[base],
    ...UI_EXTRA[base],
    ...(/^pt(-BR)?$/.test(language) ? UI_BRAZILIAN : {}),
  };
}

const UiTextContext = createContext({ language: 'en', copy: EN });

export function UiTextProvider({
  language,
  children,
}: {
  language: string;
  children: ReactNode;
}) {
  return createElement(
    UiTextContext.Provider,
    { value: { language, copy: uiText(language) } },
    children,
  );
}

export function useUiText(): { language: string; copy: UiCopy } {
  return useContext(UiTextContext);
}
