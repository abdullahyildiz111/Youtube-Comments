import { createContext, createElement, useContext, type ReactNode } from 'react';
import { UI_ACCOUNT } from '@/lib/ui-account';
import { UI_CHROME } from '@/lib/ui-chrome';
import { UI_PACKS } from '@/lib/ui-translations';

export interface UiCopy {
  brandKicker: string;
  auto: string;
  autoTitle: string;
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
  collectingLive: string;
  loadingAllStatus: string;
  youtubeLoading: string;
  noCommentsFound: string;
  waitingForComments: string;
  openAVideo: string;
  listedByYouTube: string;
  metricLoaded: string;
  metricCaptured: string;
  metricLoading: string;
  countTooltip: string;
  commentsUnavailable: string;
  commentsDisabledHint: string;
  openYouTubeVideo: string;
  openYouTubeVideoHint: string;
  refreshYouTubeTab: string;
  collectorHint: string;
  aiSummary: string;
  aiSummaryHint: string;
  cloudAi: string;
  autoSummarizeOn: string;
  summarizeIntro: string;
  summarizeNow: string;
  summarizeAll: string;
  privacyNote: string;
  runsInTab: string;
  keepPopupOpen: string;
  takesSeconds: string;
  tryAgain: string;
  basedOn: string;
  basedOnTop: string;
  newComments: string;
  cappedAt: string;
  update: string;
  updateTitle: string;
  askComments: string;
  answersIn: string;
  clear: string;
  askAnything: string;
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
  showSpamUnavailable: string;
  spamHidden: string;
  exportCsv: string;
  exportPdf: string;
  exporting: string;
  exportCsvTitle: string;
  exportPdfTitle: string;
  loadAll: string;
  loadingShort: string;
  jumpToPage: string;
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
  footerSummaries: string;
  footerAsk: string;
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
  commentsTooLarge: string;
  cloudTooSlow: string;
  backendUnreachable: string;
  bodyTooLarge: string;
  invalidJson: string;
  notFound: string;
  unauthorized: string;
  tooManyRequests: string;
  aiBusy: string;
  aiTimeout: string;
  account: string;
  signInForAi: string;
  signInRequired: string;
  signInWithGoogle: string;
  signOut: string;
  freePlan: string;
  paidPlan: string;
  usedSummaries: string;
  usedQuestions: string;
  usedActions: string;
  resetsOn: string;
  autoNeedsPlan: string;
  allSummariesUsed: string;
  allQuestionsUsed: string;
  allActionsUsed: string;
  monthlyBudget: string;
  accountsUnavailable: string;
  signInFailed: string;
  signInNotReady: string;
  upgrade: string;
  upgradeHint: string;
  manageSubscription: string;
  paymentsUnavailable: string;
  deleteAccount: string;
  deleteWarning: string;
  deletePaidWarning: string;
  cancel: string;
  cancelFailed: string;
  privacyPolicy: string;
  terms: string;
  consentTitle: string;
  consentRead: string;
  consentSend: string;
  consentAccount: string;
  consentPromise: string;
  consentAgree: string;
  consentDecline: string;
}

const EN: UiCopy = {
  brandKicker: 'YOUTUBE TOOL',
  auto: 'Auto',
  autoTitle: 'Fetch and summarize comments when a video opens',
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
  collectingLive: 'Collecting live',
  loadingAllStatus: 'Loading all comments',
  youtubeLoading: 'YouTube is loading',
  noCommentsFound: 'No comments found',
  waitingForComments: 'Waiting for comments',
  openAVideo: 'Open a video',
  listedByYouTube: 'listed by YouTube',
  metricLoaded: 'loaded',
  metricCaptured: 'captured',
  metricLoading: 'loading',
  countTooltip:
    "YouTube's total is an estimate and includes replies. Some comments are hidden or never returned by YouTube.",
  commentsUnavailable: 'Comments are unavailable',
  commentsDisabledHint: 'This video may have comments disabled.',
  openYouTubeVideo: 'Open a YouTube video',
  openYouTubeVideoHint:
    'This extension collects comments from standard YouTube video pages.',
  refreshYouTubeTab: 'Refresh the YouTube tab',
  collectorHint:
    'The collector could not connect. Refresh the video page once, then open this popup again.',
  aiSummary: 'AI summary',
  aiSummaryHint: 'One paragraph from the comment thread',
  cloudAi: 'Cloud AI',
  autoSummarizeOn:
    'Auto summarize is on. Opening a video loads comments and saves the paragraph here.',
  summarizeIntro:
    'Load the comment thread from YouTube, then summarize it with AI. You do not need to scroll the page.',
  summarizeNow: 'Summarize this video now',
  summarizeAll: 'Summarize all comments',
  privacyNote: 'The comments go to our server and an AI service for this. We do not store them.',
  runsInTab: 'This runs in the tab. You can close the popup.',
  keepPopupOpen: 'Fetching the thread in the background. Keep this popup open.',
  takesSeconds: 'Long threads can take several minutes.',
  tryAgain: 'Try again',
  basedOn: 'Based on {count} comments',
  basedOnTop: 'Based on the top {used} of {total} comments',
  newComments: 'New comments are available',
  cappedAt: 'Stopped early at {count}',
  update: 'Update',
  updateTitle: 'Summarize the comments already loaded',
  askComments: 'Ask the comments',
  answersIn: 'Answers are in {language}',
  clear: 'Clear',
  askAnything: 'Ask anything about this discussion.',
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
    'Also show the replies YouTube’s Top view leaves out of a thread. Off matches the reply counts on the watch page. Top-level comments are always listed.',
  showSpamUnavailable:
    'Load the whole thread first. Until then a reply missing from Top may simply be one the Top pass has not reached yet.',
  spamHidden: '{count} extra comments',
  exportCsv: 'Export CSV',
  exportPdf: 'Export PDF',
  exporting: 'Exporting…',
  exportCsvTitle:
    'Download the loaded comments as a spreadsheet. Show spam applies.',
  exportPdfTitle: 'Download the loaded comments as a PDF. Show spam applies.',
  loadAll: 'Load all',
  loadingShort: 'Loading…',
  jumpToPage: 'Jump to page',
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
  footerSummaries: 'Fast summaries powered by AI',
  footerAsk: 'Ask the comments anything',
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
  commentsTooLarge: 'The captured comments are too large for one summary request.',
  cloudTooSlow: 'The cloud AI took too long to respond. Please try again.',
  backendUnreachable:
    'Our server could not be reached. Check your internet connection and try again.',
  bodyTooLarge: 'Request body is too large.',
  invalidJson: 'Request body must be valid JSON.',
  notFound: 'Not found.',
  unauthorized: 'Unauthorized.',
  tooManyRequests: 'Too many summary requests. Please wait a minute.',
  aiBusy: 'The AI service is busy. Please try again shortly.',
  aiTimeout: 'The AI service took too long to respond.',
  account: 'Account',
  signInForAi: 'Sign in to get 3 AI summaries and 5 questions free every month.',
  signInRequired: 'Sign in to use AI summaries and questions.',
  signInWithGoogle: 'Sign in with Google',
  signOut: 'Sign out',
  freePlan: 'Free plan',
  paidPlan: 'Paid plan',
  usedSummaries: '{used} of {limit} summaries used',
  usedQuestions: '{used} of {limit} questions used',
  usedActions: '{used} of {limit} AI actions used',
  resetsOn: 'Starts again on {date}',
  autoNeedsPlan: 'Automatic summaries are part of the paid plan.',
  allSummariesUsed: 'You have used all your free summaries for this month.',
  allQuestionsUsed: 'You have used all your free questions for this month.',
  allActionsUsed: 'You have used all your AI actions for this month.',
  monthlyBudget: 'The AI service has reached its limit for this month. Please try again later.',
  accountsUnavailable: 'Accounts are unavailable right now. Please try again shortly.',
  signInFailed: 'Sign-in failed. Please try again.',
  signInNotReady: 'Sign-in is not set up yet.',
  upgrade: 'Upgrade',
  upgradeHint: 'The paid plan has 200 AI actions a month and automatic summaries.',
  manageSubscription: 'Manage subscription',
  paymentsUnavailable: 'Payments are unavailable right now. Please try again shortly.',
  deleteAccount: 'Delete account',
  deleteWarning: 'This deletes your account, plan and counts from our server. It cannot be undone.',
  deletePaidWarning: 'Your subscription also ends right away.',
  cancel: 'Cancel',
  cancelFailed:
    'Your subscription could not be cancelled, so nothing was deleted. Please try again later.',
  privacyPolicy: 'Privacy policy',
  terms: 'Terms',
  consentTitle: 'Before you start',
  consentRead:
    'On YouTube video pages, the extension reads the video title, the channel and the comments, and loads the rest of the comments from YouTube. This stays in your browser.',
  consentSend:
    'When you ask for a summary or an answer, or switch on automatic summaries, it sends the comment texts, the video title and ID, and your question to our server, which passes them to an AI service. We do not store them.',
  consentAccount:
    'If you sign in with Google, we store your name, email address, profile picture, plan and monthly counts.',
  consentPromise: 'We never sell your data or use it for ads.',
  consentAgree: 'I agree',
  consentDecline: 'Not now',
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
  'Sign in to use AI summaries and questions.': 'signInRequired',
  'You have used all your free summaries for this month.': 'allSummariesUsed',
  'You have used all your free questions for this month.': 'allQuestionsUsed',
  'You have used all your AI actions for this month.': 'allActionsUsed',
  'The AI service has reached its limit for this month. Please try again later.': 'monthlyBudget',
  'Accounts are unavailable right now. Please try again shortly.': 'accountsUnavailable',
  'Sign-in failed. Please try again.': 'signInFailed',
  'Sign-in is not set up yet.': 'signInNotReady',
  [EN.paymentsUnavailable]: 'paymentsUnavailable',
  [EN.cancelFailed]: 'cancelFailed',
};

export function localizeMessage(message: string, copy: UiCopy): string {
  const key = KNOWN_MESSAGES[message.trim()];
  return key ? copy[key] : message;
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

const LANGUAGE_ALIASES: Record<string, string> = {
  'zh-Hans': 'zh',
  'zh-Hant': 'zh',
  'pt-BR': 'pt',
  nb: 'no',
  nn: 'no',
};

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
    searchMatches: '{count} نتيجة',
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
    searchMatches: '{count} совпадений',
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

export function uiText(language: string): UiCopy {
  const alias = LANGUAGE_ALIASES[language];
  const base = language.split('-')[0] ?? language;
  const pack = UI_PACKS[language] ?? (alias ? UI_PACKS[alias] : undefined) ?? UI_PACKS[base];
  const chrome =
    UI_CHROME[language] ?? (alias ? UI_CHROME[alias] : undefined) ?? UI_CHROME[base];
  const account =
    UI_ACCOUNT[language] ?? (alias ? UI_ACCOUNT[alias] : undefined) ?? UI_ACCOUNT[base];
  const search =
    SEARCH_COPY[language] ??
    (alias ? SEARCH_COPY[alias] : undefined) ??
    SEARCH_COPY[base];
  if (!pack && !chrome && !search && !account) return EN;
  const copy = { ...EN, ...pack, ...chrome, ...search, ...account };
  // Older translations still mention a fixed comment cap in this sentence.
  if (copy.summarizeIntro.includes('{count}')) copy.summarizeIntro = EN.summarizeIntro;
  return copy;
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
