import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import {
  commentExportFileName,
  commentsToCsv,
  commentsToPdf,
  downloadBlob,
  rowsForExport,
  type CommentExportMeta,
  type CommentExportRow,
} from '@/lib/export-comments';
import {
  COMMENT_MESSAGES,
  MAX_COMMENT_PAGE_THREADS,
  MAX_SNAPSHOT_COMMENTS,
  type AiRun,
  type ChatAboutCommentsResponse,
  type CommentsPageResponse,
  type CommentsSnapshot,
  type CommentsUpdatedMessage,
  type LoadAllCommentsResponse,
  type SummaryReadyMessage,
  type ScrollToCommentsResponse,
  type SearchCommentsResponse,
  type SummarizeLoadedResponse,
  DEFAULT_COMMENT_SORT_ORDER,
  getYouTubeVideoId,
  groupCommentsForDisplay,
  type CommentSortOrder,
  type CommentNode,
  type CommentThread,
  type YouTubeComment,
} from '@/lib/comments';
import {
  ACCOUNT_KEY,
  ACCOUNT_MESSAGE,
  canUpgrade,
  FREE_VIDEOS,
  GUEST_KEY,
  GUEST_SUMMARIES,
  isUsedUp,
  mayAutoSummarize,
  mayExport,
  readAccount,
  readGuestSummaries,
  type AccountMessage,
  type AccountReply,
  type AccountState,
} from '@/lib/account';
import { acceptTerms, CONSENT_KEY, hasAcceptedTerms } from '@/lib/consent';
import { REPLY_LANGUAGES } from '@/lib/languages';
import {
  AUTO_SUMMARIZE_KEY,
  isAutoOn,
  DEFAULT_REPLY_LANGUAGE,
  SHOW_SPAM_KEY,
  getReplyLanguage,
  setAutoEnabled,
  setShowSpamComments,
  setReplyLanguage as storeReplyLanguage,
} from '@/lib/settings';
import {
  SUMMARY_CACHE_KEY,
  readSummaryCache,
  findCachedSummary,
  loadedCommentsAt,
  wasSummarizedThisMonth,
  type SavedSummary,
} from '@/lib/summary-cache';
import {
  CHAT_CACHE_KEY,
  clearVideoChat,
  readVideoChat,
  type ChatMessage,
} from '@/lib/chat-cache';
import { answeredTurns } from '@/lib/chat-history';
import {
  authorName,
  fill,
  languageName,
  localizeMessage,
  textDirection,
  UiTextProvider,
  useUiText,
  uiText,
  type UiCopy,
} from '@/lib/ui-text';
import { getUiLanguage } from '@/lib/ui-language';
import { AccountMenu, resetNote, videoCount } from './AccountMenu';
import { AutoToggle } from './AutoToggle';
import { ChatPanel } from './ChatPanel';
import {
  CommentIcon,
  DownloadIcon,
  EarthIcon,
  HeartIcon,
  LockIcon,
  PinIcon,
  RefreshIcon,
  SearchIcon,
  SortIcon,
  SparklesIcon,
  ThumbUpIcon,
  VerifiedIcon,
  WindowIcon,
} from './icons';
import { ResizeHandle } from './ResizeHandle';
import { GoogleSignIn } from './SignIn';
import { AmbientGlow, VideoCard, capturedCount, listedCount } from './VideoCard';
import {
  OPEN_DETACHED_MESSAGE,
  POPUP_RETARGET_MESSAGE,
  isDetachedPopup,
} from './popup-size';
import { ThemeToggle } from './ThemeToggle';
import { applyTheme, readTheme, saveTheme, watchTheme } from './theme';
import './App.css';

const COMMENTS_PAGE_SIZE = MAX_SNAPSHOT_COMMENTS;

async function sendAccountAction(action: AccountMessage['action']): Promise<AccountReply> {
  try {
    const message: AccountMessage = { type: ACCOUNT_MESSAGE, action };
    return ((await browser.runtime.sendMessage(message)) as AccountReply) ?? { ok: false };
  } catch {
    return { ok: false };
  }
}

type PopupTarget = { windowId?: number; tabId?: number };

function readPopupTarget(): PopupTarget {
  const params = new URLSearchParams(location.search);
  const windowId = Number(params.get('windowId'));
  const tabId = Number(params.get('tabId'));
  return {
    windowId: Number.isInteger(windowId) && windowId > 0 ? windowId : undefined,
    tabId: Number.isInteger(tabId) && tabId > 0 ? tabId : undefined,
  };
}

function rememberPopupTarget(target: PopupTarget) {
  const url = new URL(location.href);
  url.searchParams.set('detached', '1');
  if (target.windowId != null) url.searchParams.set('windowId', String(target.windowId));
  else url.searchParams.delete('windowId');
  if (target.tabId != null) url.searchParams.set('tabId', String(target.tabId));
  else url.searchParams.delete('tabId');
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

async function findVideoTab(target: PopupTarget) {
  if (!isDetachedPopup()) {
    const [tab] = await browser.tabs.query({
      active: true,
      currentWindow: true,
    });
    return tab;
  }

  if (target.windowId != null) {
    const [active] = await browser.tabs.query({
      active: true,
      windowId: target.windowId,
    });
    if (active?.id) return active;
  }

  if (target.tabId != null) {
    try {
      return await browser.tabs.get(target.tabId);
    } catch {
      // That tab has been closed.
    }
  }

  const windows = await browser.windows.getAll({
    populate: true,
    windowTypes: ['normal'],
  });
  const focused = windows.find((item) => item.focused) ?? windows[0];
  return focused?.tabs?.find((item) => item.active);
}

async function openDetachedWindow() {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });
  await browser.runtime.sendMessage({
    type: OPEN_DETACHED_MESSAGE,
    windowId: tab?.windowId,
    tabId: tab?.id,
  });
}

type PopupState =
  | { kind: 'loading' }
  | { kind: 'unsupported' }
  | { kind: 'unavailable' }
  | { kind: 'ready'; snapshot: CommentsSnapshot; tabId: number };

type SummaryState =
  | { kind: 'idle' }
  | {
      kind: 'working';
      message: string;
      phase?: 'fetching' | 'sending' | 'loading-all';
      previous?: SavedSummary;
    }
  | { kind: 'success'; value: SavedSummary }
  | { kind: 'error'; message: string };

function CommentSortMenu({
  value,
  onChange,
  disabled,
}: {
  value: CommentSortOrder;
  onChange: (next: CommentSortOrder) => void;
  disabled: boolean;
}) {
  const { copy } = useUiText();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div className="sort-menu" ref={rootRef}>
      <button
        type="button"
        className="sort-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={copy.sortComments}
        title={copy.sortComments}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <SortIcon />
        <span>{copy.sortBy}</span>
      </button>

      {open && (
        <div className="sort-options" role="listbox" aria-label={copy.sortComments}>
          {([
            { value: 'top' as const, label: copy.sortTop, description: copy.sortTopHint },
            { value: 'newest' as const, label: copy.sortNewest, description: copy.sortNewestHint },
          ]).map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={`sort-option${option.value === value ? ' is-selected' : ''}`}
              onClick={() => {
                setOpen(false);
                onChange(option.value);
              }}
            >
              <span className="sort-option-title">{option.label}</span>
              <span className="sort-option-subtitle">{option.description}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** How far the AI is with a long thread, from 0 to 1. Undefined for a short one. */
function runProgress(run: AiRun | undefined): number | undefined {
  return run && run.total > 0 ? run.done / run.total : undefined;
}

function readingLabel(progress: number, copy: UiCopy, language: string): string {
  const percent = new Intl.NumberFormat(language, { style: 'percent' }).format(progress);
  return `${copy.readingComments} ${percent}`;
}

// Says so when the AI could not read some of them.
function summaryBasis(summary: SavedSummary, copy: UiCopy, language: string): string {
  const total = summary.commentCount.toLocaleString(language);
  return typeof summary.usedComments === 'number' && summary.usedComments < summary.commentCount
    ? fill(copy.basedOnPart, { used: summary.usedComments.toLocaleString(language), total })
    : fill(copy.basedOn, { count: total });
}

function listedThreadCount(
  snapshot: CommentsSnapshot,
  order: CommentSortOrder,
): number {
  return typeof snapshot.threadCount === 'number'
    ? snapshot.threadCount
    : groupCommentsForDisplay(snapshot.comments, order).length;
}

function repliesLabel(thread: CommentThread, copy: ReturnType<typeof uiText>): string {
  // With Show spam off, the replies YouTube's button does not count are already
  // gone, so the number matches the page.
  const count = String(thread.replies.length);
  return count === '1' ? copy.oneReply : fill(copy.manyReplies, { count });
}

function highlightMatch(text: string, query: string) {
  const needle = query.trim();
  if (!needle) return text;
  const hay = text.toLocaleLowerCase();
  const look = needle.toLocaleLowerCase();
  if (!look) return text;

  const parts: Array<string | ReactElement> = [];
  let cursor = 0;
  let index = hay.indexOf(look);
  let key = 0;
  while (index !== -1) {
    if (index > cursor) parts.push(text.slice(cursor, index));
    const end = index + look.length;
    parts.push(
      <mark key={key} className="search-hit">
        {text.slice(index, end)}
      </mark>,
    );
    key += 1;
    cursor = end;
    index = hay.indexOf(look, cursor);
  }
  if (parts.length === 0) return text;
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

/** How a language is called in the menu, such as "Almanca" for German in Turkish. */
function replyLanguageLabel(code: string, english: string, uiLanguage: string): string {
  const name = languageName(code, uiLanguage);
  const label = name === code ? english : name;
  return label.charAt(0).toLocaleUpperCase(uiLanguage) + label.slice(1);
}

function CommentCard({
  comment,
  query = '',
}: {
  comment: YouTubeComment;
  query?: string;
}) {
  const { copy } = useUiText();
  const author = authorName(comment.author, copy);
  return (
    <article
      className={`comment-card${comment.isReply ? ' is-reply' : ''}`}
    >
      <div className="avatar" aria-hidden="true">
        {comment.avatarUrl ? (
          <img src={comment.avatarUrl} alt="" />
        ) : (
          author.slice(0, 1).toUpperCase()
        )}
      </div>
      <div className="comment-body">
        {comment.isPinned && (
          <div className="pinned-row">
            <PinIcon />
            <span dir="auto">{comment.pinnedLabel || copy.pinned}</span>
          </div>
        )}
        <div className="comment-meta">
          <strong dir="auto" className={comment.isChannelOwner ? 'is-owner' : undefined}>
            {highlightMatch(author, query)}
          </strong>
          {comment.isVerified && (
            <span className="verified" title={copy.verified}>
              <VerifiedIcon />
            </span>
          )}
          {comment.publishedAt && <span dir="auto">{comment.publishedAt}</span>}
        </div>
        <p dir="auto">{highlightMatch(comment.text, query)}</p>
        <div className="comment-stats">
          <span className="stat-likes">
            <ThumbUpIcon />
            {comment.likeCount ?? '0'}
          </span>
          {comment.isCreatorHearted && (
            <span className="stat-heart" title={copy.lovedByCreator}>
              <HeartIcon />
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

// One nested reply: a gutter holding YouTube's elbow and continuation lines,
// then the comment and any replies below it. Depth is not capped.
function ReplyBranch({
  nodes,
  depth,
  query = '',
}: {
  nodes: CommentNode[];
  depth: number;
  query?: string;
}) {
  return (
    <>
      {nodes.map((node, index) => (
        <div
          className={[
            'sub-thread',
            index === nodes.length - 1 ? 'is-last' : '',
            // A 420px popup cannot afford YouTube's full indent at every
            // level, so deep branches keep the connector but narrow the step.
            depth > 8 ? 'is-flush' : depth > 4 ? 'is-tight' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          key={node.comment.id}
        >
          <div className="threadline" aria-hidden="true">
            <span className="thread-connection" />
            <span className="thread-continuation" />
          </div>
          <div className="sub-thread-content">
            <CommentCard comment={node.comment} query={query} />
            {node.children.length > 0 && (
              <ReplyBranch nodes={node.children} depth={depth + 1} query={query} />
            )}
          </div>
        </div>
      ))}
    </>
  );
}

const CommentThreadList = memo(function CommentThreadList({
  threads,
  query,
  expandedThreadIds,
  emptyLabel,
  onToggle,
  canLoadMore,
  sentinelRef,
}: {
  threads: CommentThread[];
  query: string;
  expandedThreadIds: Set<string>;
  emptyLabel: string;
  onToggle: (id: string) => void;
  canLoadMore: boolean;
  sentinelRef: RefObject<HTMLDivElement | null>;
}) {
  const { copy } = useUiText();
  return (
    <>
      {threads.length === 0 && <p className="comment-list-empty">{emptyLabel}</p>}
      {threads.map((thread) => {
        const expanded = expandedThreadIds.has(thread.parent.id);
        const canShowReplies = thread.replies.length > 0;
        return (
          <div className="comment-thread" key={thread.parent.id}>
            <CommentCard comment={thread.parent} query={query} />
            {canShowReplies && (
              <button
                type="button"
                className="replies-toggle"
                onClick={() => onToggle(thread.parent.id)}
              >
                {expanded
                  ? copy.hideReplies
                  : fill(copy.viewReplies, { label: repliesLabel(thread, copy) })}
              </button>
            )}
            {expanded && <ReplyBranch nodes={thread.tree} depth={1} query={query} />}
          </div>
        );
      })}
      {canLoadMore && <div ref={sentinelRef} className="list-sentinel" />}
    </>
  );
});

function CommentSearchField({
  onQuery,
}: {
  onQuery: (query: string) => void;
}) {
  const { copy } = useUiText();
  const labelRef = useRef<HTMLLabelElement>(null);
  const timerRef = useRef(0);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const schedule = (value: string) => {
    labelRef.current?.classList.toggle('has-text', value.length > 0);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => onQuery(value.trim()), 180);
  };

  return (
    <label className="comment-search" ref={labelRef}>
      <SearchIcon />
      <input
        type="search"
        placeholder={copy.searchPlaceholder}
        aria-label={copy.searchPlaceholder}
        onChange={(event) => schedule(event.currentTarget.value)}
      />
      <button
        type="button"
        className="comment-search-clear"
        aria-label={copy.clear}
        tabIndex={-1}
        onClick={() => {
          const input = labelRef.current?.querySelector('input');
          if (!input) return;
          input.value = '';
          schedule('');
          input.focus();
        }}
      >
        ×
      </button>
    </label>
  );
}

/** The buttons that save the comments, or what to do to get them. */
export function ExportTools({
  allowed,
  disabled,
  running,
  planAction,
  onExport,
  onPlans,
}: {
  /** Whether the plan includes it. Without that the buttons explain themselves. */
  allowed: boolean;
  disabled: boolean;
  running: 'csv' | 'pdf' | null;
  /** What the button to the plans says. */
  planAction: string;
  onExport: (kind: 'csv' | 'pdf') => void;
  onPlans: () => void;
}) {
  const { copy } = useUiText();
  const [asked, setAsked] = useState(false);
  const button = (kind: 'csv' | 'pdf', title: string) => (
    <button
      type="button"
      className="chip"
      onClick={() => (allowed ? onExport(kind) : setAsked(true))}
      disabled={allowed && (disabled || running !== null)}
      title={allowed ? title : copy.exportLocked}
    >
      {allowed ? <DownloadIcon /> : <LockIcon />}
      {running === kind ? copy.exporting : kind.toUpperCase()}
    </button>
  );
  return (
    <>
      {button('csv', copy.exportCsvTitle)}
      {button('pdf', copy.exportPdfTitle)}
      {asked && !allowed && (
        <div className="export-locked" role="status">
          <p>{copy.exportLocked}</p>
          <button type="button" className="primary-button" onClick={onPlans}>
            {planAction}
          </button>
        </div>
      )}
    </>
  );
}

function CommentsPane({
  snapshot,
  tabId,
  pageComments,
  visibleCount,
  sortOrder,
  showSpam,
  threadError,
  isLoadingAll,
  isBusy,
  filterUnavailable,
  exportKind,
  canExport,
  planAction,
  onSortChange,
  onToggleShowSpam,
  onExport,
  onPlans,
  onLoadAll,
  onLoadMore,
  pageCanLoadMore,
}: {
  snapshot: CommentsSnapshot;
  tabId: number;
  pageComments: YouTubeComment[];
  visibleCount: number;
  sortOrder: CommentSortOrder;
  showSpam: boolean;
  threadError: string | null;
  isLoadingAll: boolean;
  isBusy: boolean;
  filterUnavailable: boolean;
  exportKind: 'csv' | 'pdf' | null;
  canExport: boolean;
  planAction: string;
  onSortChange: (next: CommentSortOrder) => void;
  onToggleShowSpam: () => void;
  onExport: (kind: 'csv' | 'pdf') => void;
  onPlans: () => void;
  onLoadAll: () => void;
  onLoadMore: () => void;
  pageCanLoadMore: boolean;
}) {
  const { copy, language } = useUiText();
  // YouTube's Newest lists everything, so the switch has nothing to hide there.
  const listsEverything = sortOrder === 'newest';
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<YouTubeComment[]>([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchOffset, setSearchOffset] = useState(0);
  const [searchLoading, setSearchLoading] = useState(false);
  const [expandedThreadIds, setExpandedThreadIds] = useState<Set<string>>(
    () => new Set(),
  );
  const searchRun = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);
  const tabIdRef = useRef(tabId);
  const sortOrderRef = useRef(sortOrder);
  const showSpamRef = useRef(showSpam);
  tabIdRef.current = tabId;
  sortOrderRef.current = sortOrder;
  showSpamRef.current = showSpam;

  const queryRef = useRef('');
  const seenVideo = useRef(snapshot.videoId);
  useEffect(() => {
    if (seenVideo.current === snapshot.videoId) return;
    seenVideo.current = snapshot.videoId;
    setExpandedThreadIds(new Set());
  }, [snapshot.videoId]);

  const seenSort = useRef(sortOrder);
  useEffect(() => {
    if (seenSort.current === sortOrder) return;
    seenSort.current = sortOrder;
    setExpandedThreadIds(new Set());
    listRef.current?.scrollTo({ top: 0 });
  }, [sortOrder]);

  const requestSearch = useCallback(async (query: string, offset: number, append: boolean) => {
    const activeTabId = tabIdRef.current;
    const run = append ? searchRun.current : ++searchRun.current;
    if (!append) setSearchLoading(true);

    try {
      const response = (await browser.tabs.sendMessage(
        activeTabId,
        {
          type: COMMENT_MESSAGES.searchComments,
          query,
          offset,
          limit: 80,
          sortOrder: sortOrderRef.current,
          hideFilteredComments: !showSpamRef.current,
        },
        { frameId: 0 },
      )) as SearchCommentsResponse;
      if (searchRun.current !== run || response.query !== query) return;

      if (!append) setSearchQuery(query);
      setSearchHits((current) => {
        const incoming = append ? [...current, ...response.comments] : response.comments;
        const seen = new Set<string>();
        return incoming.filter((comment) => {
          if (seen.has(comment.id)) return false;
          seen.add(comment.id);
          return true;
        });
      });
      setSearchTotal(response.total);
      setSearchOffset(response.offset + response.matchCount);
      setExpandedThreadIds((current) => {
        let changed = false;
        const next = new Set(current);
        for (const comment of response.comments) {
          if (!comment.isReply) continue;
          const root =
            comment.parentId ||
            (comment.id.includes('.') ? comment.id.slice(0, comment.id.indexOf('.')) : '');
          if (root && !next.has(root)) {
            next.add(root);
            changed = true;
          }
        }
        return changed ? next : current;
      });
    } catch {
      if (searchRun.current !== run || append) return;
      setSearchQuery(query);
      setSearchHits([]);
      setSearchTotal(0);
      setSearchOffset(0);
    } finally {
      if (searchRun.current === run) setSearchLoading(false);
    }
  }, []);

  const publishQuery = useCallback((next: string) => {
    queryRef.current = next;
    if (!next) {
      searchRun.current += 1;
      setSearchQuery('');
      setSearchHits([]);
      setSearchTotal(0);
      setSearchOffset(0);
      setSearchLoading(false);
      return;
    }
    void requestSearch(next, 0, false);
  }, [requestSearch]);

  const commentRevision = `${snapshot.videoId ?? ''}:${snapshot.capturedCount}:${snapshot.fetchedAll}`;

  useEffect(() => {
    if (!queryRef.current) return;
    void requestSearch(queryRef.current, 0, false);
  }, [showSpam, sortOrder, commentRevision, requestSearch]);

  const canLoadMore = searchQuery ? searchOffset < searchTotal : pageCanLoadMore;

  const loadMore = useCallback(() => {
    if (loadingMoreRef.current) return;
    if (searchQuery) {
      if (searchLoading || searchOffset >= searchTotal) return;
      loadingMoreRef.current = true;
      void requestSearch(searchQuery, searchOffset, true).finally(() => {
        loadingMoreRef.current = false;
      });
      return;
    }
    onLoadMore();
  }, [searchQuery, searchLoading, searchOffset, searchTotal, requestSearch, onLoadMore]);

  useEffect(() => {
    const list = listRef.current;
    const sentinel = sentinelRef.current;
    if (!list || !sentinel || !canLoadMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { root: list, rootMargin: '120px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [canLoadMore, loadMore, pageComments.length, visibleCount, searchHits.length]);

  const visibleThreads = useMemo(() => {
    if (searchQuery) return groupCommentsForDisplay(searchHits, sortOrder);
    const source = pageComments.length > 0 ? pageComments : snapshot.comments;
    return groupCommentsForDisplay(source, sortOrder).slice(0, visibleCount);
  }, [searchQuery, searchHits, pageComments, visibleCount, snapshot, sortOrder]);

  const threadOffsets = useMemo(() => {
    const prefix = new Array<number>(visibleThreads.length + 1);
    prefix[0] = 0;
    for (let index = 0; index < visibleThreads.length; index += 1) {
      const thread = visibleThreads[index];
      const expanded = thread ? expandedThreadIds.has(thread.parent.id) : false;
      const height = expanded ? 148 + Math.min(thread?.replies.length ?? 0, 12) * 64 : 148;
      prefix[index + 1] = (prefix[index] ?? 0) + height;
    }
    return prefix;
  }, [visibleThreads, expandedThreadIds]);

  const [listWindow, setListWindow] = useState({ start: 0, end: 24 });
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const locate = (offset: number) => {
      let low = 0;
      let high = Math.max(0, threadOffsets.length - 2);
      while (low < high) {
        const mid = (low + high) >> 1;
        if ((threadOffsets[mid + 1] ?? 0) <= offset) low = mid + 1;
        else high = mid;
      }
      return low;
    };
    const update = () => {
      if (visibleThreads.length <= 40) {
        setListWindow((current) =>
          current.start === 0 && current.end === visibleThreads.length
            ? current
            : { start: 0, end: visibleThreads.length },
        );
        return;
      }
      const start = Math.max(0, locate(list.scrollTop) - 3);
      const end = Math.min(visibleThreads.length, locate(list.scrollTop + list.clientHeight) + 4);
      setListWindow((current) =>
        current.start === start && current.end === end ? current : { start, end },
      );
    };
    update();
    list.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(list);
    return () => {
      list.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [visibleThreads.length, threadOffsets]);

  const virtualized = visibleThreads.length > 40;
  const windowStart = virtualized
    ? Math.min(listWindow.start, visibleThreads.length)
    : 0;
  const windowEnd = virtualized
    ? Math.min(visibleThreads.length, Math.max(windowStart, listWindow.end))
    : visibleThreads.length;
  const windowedThreads = virtualized
    ? visibleThreads.slice(windowStart, windowEnd)
    : visibleThreads;
  const padTop = virtualized ? threadOffsets[windowStart] ?? 0 : 0;
  const padBottom = virtualized
    ? (threadOffsets[visibleThreads.length] ?? 0) - (threadOffsets[windowEnd] ?? 0)
    : 0;

  const toggleThread = useCallback((id: string) => {
    setExpandedThreadIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  return (
    <section className="comments-section">
      <div className="section-heading">
        <div>
          <h2>{snapshot.fetchedAll ? copy.loadedComments : copy.capturedComments}</h2>
          <p className="note">
            {searchLoading && searchHits.length === 0
              ? copy.searching
              : searchQuery
                ? fill(copy.searchMatches, {
                    count: searchTotal.toLocaleString(language),
                  })
                : snapshot.truncated
                  ? fill(copy.stoppedAt, {
                      count: snapshot.capturedCount.toLocaleString(language),
                    })
                  : formatCapturedAt(snapshot.capturedAt, language)
                    ? fill(copy.updatedAt, {
                        time: formatCapturedAt(snapshot.capturedAt, language) ?? '',
                      })
                    : copy.updatesAsLoad}
          </p>
        </div>
        <CommentSortMenu value={sortOrder} onChange={onSortChange} disabled={isLoadingAll} />
      </div>
      {threadError && (
        <p className="notice-error" role="alert">
          {threadError}
        </p>
      )}

      <CommentSearchField onQuery={publishQuery} />
      <div className="comment-tools">
        <ExportTools
          allowed={canExport}
          disabled={isLoadingAll}
          running={exportKind}
          planAction={planAction}
          onExport={onExport}
          onPlans={onPlans}
        />
        <button type="button" className="chip" onClick={onLoadAll} disabled={isBusy}>
          {isLoadingAll ? copy.loadingShort : copy.loadAll}
        </button>
        <label
          className={`switch-row${filterUnavailable || listsEverything ? ' is-unavailable' : ''}`}
          title={
            listsEverything
              ? copy.showSpamNewest
              : filterUnavailable
                ? copy.showSpamUnavailable
                : copy.showSpamTitle
          }
        >
          <span>{copy.showSpam}</span>
          <input
            type="checkbox"
            checked={showSpam || listsEverything}
            disabled={filterUnavailable || listsEverything}
            onChange={onToggleShowSpam}
          />
          <span className="switch-track" />
        </label>
      </div>

      <div className="comment-list" ref={listRef}>
        {padTop > 0 && <div style={{ height: padTop }} />}
        <CommentThreadList
          threads={windowedThreads}
          query={searchQuery}
          expandedThreadIds={expandedThreadIds}
          emptyLabel={
            searchQuery
              ? copy.searchEmpty
              : !showSpam && snapshot.filteredCount > 0
                ? copy.showSpamTitle
                : copy.commentsArriving
          }
          onToggle={toggleThread}
          canLoadMore={canLoadMore && !virtualized}
          sentinelRef={sentinelRef}
        />
        {padBottom > 0 && <div style={{ height: padBottom }} />}
        {virtualized && canLoadMore && (
          <div ref={sentinelRef} className="list-sentinel" />
        )}
      </div>
    </section>
  );
}

function formatCapturedAt(value: string | null, locale: string): string | null {
  if (!value) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return date.toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function App() {
  const [state, setState] = useState<PopupState>({ kind: 'loading' });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [summaryState, setSummaryState] = useState<SummaryState>({
    kind: 'idle',
  });
  const [threadError, setThreadError] = useState<string | null>(null);
  const [exportKind, setExportKind] = useState<'csv' | 'pdf' | null>(null);
  const [autoSwitchedOn, setAutoSwitchedOn] = useState(false);
  const [account, setAccount] = useState<AccountState>();
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [agrees, setAgrees] = useState(false);
  const autoAllowed = mayAutoSummarize(account);
  const autoSummarize = autoSwitchedOn && autoAllowed;
  const signedOut = account?.kind === 'signed-out';
  const [guestUsed, setGuestUsed] = useState(0);
  const guestLeft = Math.max(0, GUEST_SUMMARIES - guestUsed);
  const mustSignIn = signedOut && guestLeft === 0;
  // The open video, if it is one of those counted this month.
  const [countedVideoId, setCountedVideoId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  // Asked from this popup and not answered yet. It joins the chat with its answer.
  const [pendingQuestion, setPendingQuestion] = useState<{
    videoId: string;
    question: string;
  } | null>(null);
  const pendingQuestionRef = useRef(pendingQuestion);
  pendingQuestionRef.current = pendingQuestion;
  const [chatError, setChatError] = useState<string | null>(null);
  const summaryRunId = useRef(0);
  const summaryInFlightRef = useRef(false);
  const summaryStartedAt = useRef(0);
  // The run that is loading the thread before its summary, or 0.
  const loadingRunId = useRef(0);
  const autoSummaryKick = useRef('');
  const loadingMoreRef = useRef(false);
  const visibleCountRef = useRef(COMMENTS_PAGE_SIZE);
  const [pageComments, setPageComments] = useState<YouTubeComment[]>([]);
  const [visibleCount, setVisibleCount] = useState(COMMENTS_PAGE_SIZE);
  // YouTube opens every video on "Top", so the popup does too.
  const [sortOrder, setSortOrder] = useState<CommentSortOrder>(
    DEFAULT_COMMENT_SORT_ORDER,
  );
  const sortOrderRef = useRef(sortOrder);
  sortOrderRef.current = sortOrder;
  const [showSpam, setShowSpam] = useState(false);
  const showSpamRef = useRef(showSpam);
  showSpamRef.current = showSpam;
  const settingsReady = useRef(false);
  const [replyLanguage, setReplyLanguage] = useState(DEFAULT_REPLY_LANGUAGE);
  const [languageOpen, setLanguageOpen] = useState(false);
  const languageAnchorRef = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => watchTheme(setTheme), []);
  useLayoutEffect(() => applyTheme(theme), [theme]);
  const replyLanguageRef = useRef(replyLanguage);
  replyLanguageRef.current = replyLanguage;
  // The interface is in the language of the browser, whatever summaries are written in.
  const [uiLanguage] = useState(getUiLanguage);
  const copy = useMemo(() => uiText(uiLanguage), [uiLanguage]);
  const replyLanguages = useMemo(
    () =>
      REPLY_LANGUAGES.map(({ code, label }) => ({ code, label: replyLanguageLabel(code, label, uiLanguage) }))
        .sort((first, second) => first.label.localeCompare(second.label, uiLanguage)),
    [uiLanguage],
  );
  const replyLanguageName =
    replyLanguages.find(({ code }) => code === replyLanguage)?.label ?? replyLanguage;
  const activeVideoId =
    state.kind === 'ready' ? state.snapshot.videoId : null;
  const activeVideoIdRef = useRef(activeVideoId);
  activeVideoIdRef.current = activeVideoId;
  const targetRef = useRef(readPopupTarget());

  const loadChat = useCallback(async () => {
    const videoId = activeVideoIdRef.current;
    const messages = videoId ? await readVideoChat(videoId) : [];
    if (activeVideoIdRef.current === videoId) setChatMessages(answeredTurns(messages));
  }, []);

  const loadSnapshot = useCallback(async (silent = false) => {
    if (!settingsReady.current) return;
    if (!silent) setIsRefreshing(true);

    try {
      const tab = await findVideoTab(targetRef.current);

      // The address is only visible on YouTube, the one site the extension may look at.
      if (!tab?.id || !tab.url || getYouTubeVideoId(tab.url) === null) {
        setState({ kind: 'unsupported' });
        return;
      }

      const snapshot = (await browser.tabs.sendMessage(tab.id, {
        type: COMMENT_MESSAGES.getSnapshot,
        sortOrder: sortOrderRef.current,
        hideFilteredComments: !showSpamRef.current,
      })) as CommentsSnapshot;
      // The sort or the switch moved meanwhile, which has asked for a new one.
      if (
        snapshot.sortOrder !== sortOrderRef.current ||
        snapshot.hideFilteredComments !== !showSpamRef.current
      ) {
        return;
      }

      setState({ kind: 'ready', snapshot, tabId: tab.id });
    } catch {
      setState({ kind: 'unavailable' });
    } finally {
      if (!silent) setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void browser.storage.local
      .get([AUTO_SUMMARIZE_KEY, SHOW_SPAM_KEY])
      .then((stored) => {
        const show = stored[SHOW_SPAM_KEY] === true;
        showSpamRef.current = show;
        setShowSpam(show);
        setAutoSwitchedOn(isAutoOn(stored[AUTO_SUMMARIZE_KEY]));
        settingsReady.current = true;
        void loadSnapshot(true);
      });
    void getReplyLanguage().then((language) => {
      setReplyLanguage(language);
    });
    void readAccount().then(setAccount);
    void hasAcceptedTerms().then(setAcceptedTerms);
    void readGuestSummaries().then(setGuestUsed);
    const refreshAccount = () => void sendAccountAction('refresh');
    refreshAccount();
    // People come back to this window after paying in another one.
    window.addEventListener('focus', refreshAccount);

    const applySummary = (summary: SavedSummary | undefined) => {
      if (!summary || summary.videoId !== activeVideoIdRef.current) return;
      if (summary.language && summary.language !== replyLanguageRef.current) return;
      const started = summaryStartedAt.current;
      if (started && Date.parse(summary.generatedAt) + 1_500 < started) return;
      summaryInFlightRef.current = false;
      summaryStartedAt.current = 0;
      setSummaryState({ kind: 'success', value: summary });
    };

    const handleMessage = (message: unknown) => {
      if (!message || typeof message !== 'object' || !('type' in message)) {
        return;
      }

      if (
        (message as { type?: string }).type === POPUP_RETARGET_MESSAGE &&
        isDetachedPopup()
      ) {
        const next = message as { windowId?: unknown; tabId?: unknown };
        const target: PopupTarget = {
          windowId: typeof next.windowId === 'number' ? next.windowId : undefined,
          tabId: typeof next.tabId === 'number' ? next.tabId : undefined,
        };
        targetRef.current = target;
        rememberPopupTarget(target);
        void loadSnapshot(true);
        return;
      }

      if (
        (message as CommentsUpdatedMessage).type ===
        COMMENT_MESSAGES.commentsUpdated
      ) {
        void loadSnapshot(true);
        return;
      }

      if (
        (message as SummaryReadyMessage).type === COMMENT_MESSAGES.summaryReady
      ) {
        applySummary((message as SummaryReadyMessage).summary);
      }
    };

    const handleStorageChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ) => {
      if (areaName !== 'local') return;

      if (AUTO_SUMMARIZE_KEY in changes) {
        setAutoSwitchedOn(isAutoOn(changes[AUTO_SUMMARIZE_KEY]?.newValue));
      }

      if (ACCOUNT_KEY in changes) {
        setAccount(changes[ACCOUNT_KEY]?.newValue as AccountState | undefined);
      }

      if (CONSENT_KEY in changes) void hasAcceptedTerms().then(setAcceptedTerms);

      if (GUEST_KEY in changes) void readGuestSummaries().then(setGuestUsed);

      // An answer to a question from before this popup was opened.
      if (CHAT_CACHE_KEY in changes && !pendingQuestionRef.current) void loadChat();

      if (SUMMARY_CACHE_KEY in changes) {
        const cache = changes[SUMMARY_CACHE_KEY]?.newValue;
        if (!cache || typeof cache !== 'object') return;
        const videoId = activeVideoIdRef.current;
        if (!videoId) return;
        applySummary(
          findCachedSummary(
            cache as Record<string, SavedSummary>,
            videoId,
            replyLanguageRef.current,
          ),
        );
      }
    };

    browser.runtime.onMessage.addListener(handleMessage);
    browser.storage.onChanged.addListener(handleStorageChange);
    return () => {
      window.removeEventListener('focus', refreshAccount);
      browser.runtime.onMessage.removeListener(handleMessage);
      browser.storage.onChanged.removeListener(handleStorageChange);
    };
  }, [loadSnapshot, loadChat]);

  useEffect(() => {
    if (!languageOpen) return;

    languageAnchorRef.current
      ?.querySelector<HTMLButtonElement>('.language-menu .is-selected')
      ?.scrollIntoView({ block: 'nearest' });

    const close = (event: MouseEvent) => {
      const anchor = languageAnchorRef.current;
      if (anchor && event.target instanceof Node && anchor.contains(event.target)) {
        return;
      }
      setLanguageOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLanguageOpen(false);
    };

    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [languageOpen]);

  useEffect(() => {
    const runId = ++summaryRunId.current;
    // A summary still being written belongs to the video before.
    summaryInFlightRef.current = false;
    summaryStartedAt.current = 0;
    setSummaryState({ kind: 'idle' });
    setThreadError(null);

    if (!activeVideoId) return;

    void readSummaryCache()
      .then((cache) => {
        const cachedSummary = findCachedSummary(
          cache,
          activeVideoId,
          replyLanguage,
        );
        if (
          cachedSummary?.language === replyLanguage &&
          summaryRunId.current === runId
        ) {
          setSummaryState({ kind: 'success', value: cachedSummary });
        }
      })
      .catch(() => {
        // A failed cache read should not block a new summary.
      });
  }, [activeVideoId, replyLanguage]);

  useEffect(() => {
    let isCurrent = true;
    void readSummaryCache().then((cache) => {
      if (!isCurrent) return;
      const isCounted = activeVideoId && wasSummarizedThisMonth(cache, activeVideoId);
      setCountedVideoId(isCounted ? activeVideoId : null);
    });
    return () => {
      isCurrent = false;
    };
  }, [activeVideoId, summaryState.kind]);

  useEffect(() => {
    setSortOrder(DEFAULT_COMMENT_SORT_ORDER);
  }, [activeVideoId]);

  useEffect(() => {
    setChatMessages([]);
    setChatError(null);
    void loadChat();
  }, [activeVideoId, loadChat]);

  useEffect(() => {
    if (state.kind !== 'ready') return;
    if (
      summaryState.kind === 'working' &&
      summaryState.previous &&
      summaryStartedAt.current > 0
    ) {
      return;
    }
    if (summaryInFlightRef.current) return;

    const { snapshot } = state;
    const videoId = snapshot.videoId;

    // Being written since before this popup was opened, or started by itself.
    const run = snapshot.aiRuns.find(
      ({ question, language }) => question === undefined && language === replyLanguage,
    );
    const isDone =
      run &&
      summaryState.kind === 'success' &&
      Date.parse(summaryState.value.generatedAt) >= run.startedAt;
    // The popup can hear that a summary has failed before the run is gone.
    if (run && !isDone && summaryState.kind !== 'error') {
      if (summaryState.kind !== 'working' || summaryState.phase !== 'sending') {
        setSummaryState({
          kind: 'working',
          message: fill(copy.sendingComments, {
            count: listedCount(snapshot).toLocaleString(uiLanguage),
          }),
          phase: 'sending',
          previous:
            summaryState.kind === 'success'
              ? summaryState.value
              : summaryState.kind === 'working'
                ? summaryState.previous
                : undefined,
        });
      }
      return;
    }

    if (summaryState.kind === 'success' && summaryState.value.videoId === videoId) {
      return;
    }

    if (snapshot.autoPhase === 'fetching') {
      const count = snapshot.loadAllCount ?? capturedCount(snapshot);
      const message = fill(copy.loadingCount, { count: count.toLocaleString(uiLanguage) });
      if (
        summaryState.kind !== 'working' ||
        summaryState.message !== message ||
        summaryState.phase !== 'fetching'
      ) {
        setSummaryState({ kind: 'working', message, phase: 'fetching' });
      }
      return;
    }

    if (snapshot.autoPhase === 'summarizing') {
      const message = fill(copy.sendingComments, {
        count: listedCount(snapshot).toLocaleString(uiLanguage),
      });
      if (
        summaryState.kind !== 'working' ||
        summaryState.message !== message ||
        summaryState.phase !== 'sending'
      ) {
        setSummaryState({ kind: 'working', message, phase: 'sending' });
      }
      return;
    }

    if (summaryState.kind === 'working' && snapshot.status === 'loading-all') {
      const count = snapshot.loadAllCount ?? capturedCount(snapshot);
      const message = fill(copy.loadingCount, { count: count.toLocaleString(uiLanguage) });
      if (summaryState.message !== message || summaryState.phase !== 'loading-all') {
        setSummaryState({
          kind: 'working',
          message,
          phase: 'loading-all',
          previous: summaryState.previous,
        });
      }
      return;
    }

    // This popup started the load and goes on to the summary by itself.
    if (loadingRunId.current !== 0 && loadingRunId.current === summaryRunId.current) return;

    if (snapshot.autoError) {
      const message = localizeMessage(snapshot.autoError, copy);
      if (summaryState.kind !== 'error' || summaryState.message !== message) {
        setSummaryState({ kind: 'error', message });
      }
      return;
    }

    if (
      summaryState.kind === 'working' &&
      videoId &&
      (summaryState.phase === 'fetching' ||
        summaryState.phase === 'sending' ||
        summaryState.phase === 'loading-all')
    ) {
      void readSummaryCache().then((cache) => {
        if (summaryInFlightRef.current || summaryStartedAt.current > 0) return;
        const cachedSummary = findCachedSummary(
          cache,
          videoId,
          replyLanguageRef.current,
        );
        setSummaryState((current) => {
          if (current.kind !== 'working') return current;
          if (snapshot.summaryError?.language === replyLanguageRef.current) {
            return { kind: 'error', message: localizeMessage(snapshot.summaryError.message, copy) };
          }
          return cachedSummary ? { kind: 'success', value: cachedSummary } : { kind: 'idle' };
        });
      });
    }
  }, [state, summaryState, copy]);

  const runAccountAction = async (action: AccountMessage['action']) => {
    setAccountBusy(true);
    setAccountError(null);
    // The button only works with a tick in the checkbox, or once they had accepted.
    if (action === 'sign-in') await acceptTerms();
    const reply = await sendAccountAction(action);
    setAccountBusy(false);
    if (reply.error) setAccountError(localizeMessage(reply.error, copy));
  };

  const plan = account?.kind === 'signed-in' ? account.status.planId : account?.kind;
  useEffect(() => {
    // "Sign in" and "limit reached" are no longer true after signing in or upgrading.
    setSummaryState((current) => (current.kind === 'error' ? { kind: 'idle' } : current));
    setChatError(null);
  }, [plan]);

  const jumpToComments = async () => {
    if (state.kind !== 'ready') return;

    try {
      const response = (await browser.tabs.sendMessage(state.tabId, {
        type: COMMENT_MESSAGES.scrollToComments,
      })) as ScrollToCommentsResponse;

      if (!response.ok) {
        setState({ kind: 'unavailable' });
        return;
      }

      window.setTimeout(() => void loadSnapshot(true), 700);
    } catch {
      setState({ kind: 'unavailable' });
    }
  };

  const refreshFromYouTube = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setThreadError(null);

    try {
      if (state.kind !== 'ready') {
        await loadSnapshot(true);
        return;
      }

      const response = await loadAllComments();
      if (response && !response.ok) {
        setThreadError(localizeMessage(response.error ?? copy.refreshThenLoad, copy));
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const loadAllComments = async (): Promise<LoadAllCommentsResponse | null> => {
    if (state.kind !== 'ready') return null;

    try {
      const response = (await browser.tabs.sendMessage(state.tabId, {
        type: COMMENT_MESSAGES.loadAllComments,
      })) as LoadAllCommentsResponse;

      await loadSnapshot(true);
      return response;
    } catch {
      setState({ kind: 'unavailable' });
      return null;
    }
  };

  const summarizeFromPage = (
    runId: number,
    count: number,
    previous?: SavedSummary,
  ) => {
    if (state.kind !== 'ready') return;

    if (count === 0) {
      summaryInFlightRef.current = false;
      setSummaryState({
        kind: 'error',
        message: copy.noCommentsToSummarize,
      });
      return;
    }

    summaryInFlightRef.current = true;
    summaryStartedAt.current = Date.now();
    const requestedLanguage = replyLanguageRef.current;
    setSummaryState({
      kind: 'working',
      message: fill(copy.sendingComments, { count: count.toLocaleString(uiLanguage) }),
      phase: 'sending',
      previous,
    });

    void browser.tabs
      .sendMessage(state.tabId, {
        type: COMMENT_MESSAGES.summarizeLoaded,
        videoId: state.snapshot.videoId,
        language: requestedLanguage,
      })
      .then((response) => {
        if (summaryRunId.current !== runId) return;
        const result = response as SummarizeLoadedResponse;
        const summary = result?.summary;
        if (result?.ok && summary?.text && summary.videoId === activeVideoIdRef.current) {
          summaryInFlightRef.current = false;
          summaryStartedAt.current = 0;
          setSummaryState({
            kind: 'success',
            value: { ...summary, language: summary.language || requestedLanguage },
          });
          return;
        }

        if (result && result.ok === false) {
          summaryStartedAt.current = 0;
          setSummaryState({
            kind: 'error',
            message: localizeMessage(result.error || copy.couldNotSummarize, copy),
          });
        }
      })
      .catch(() => {
        if (summaryRunId.current !== runId) return;
        void readSummaryCache().then((cache) => {
          if (summaryRunId.current !== runId) return;
          const videoId = activeVideoIdRef.current;
          const cached = videoId
            ? findCachedSummary(cache, videoId, requestedLanguage)
            : undefined;
          if (
            cached &&
            Date.parse(cached.generatedAt) + 1_500 >= summaryStartedAt.current
          ) {
            summaryInFlightRef.current = false;
            summaryStartedAt.current = 0;
            setSummaryState({ kind: 'success', value: cached });
          }
        });
      })
      .finally(() => {
        if (summaryRunId.current === runId) {
          summaryInFlightRef.current = false;
        }
      });
  };

  // The page starts with only the first comments YouTube put on it, so the
  // thread is loaded first. Otherwise a summary would cover about 20 of them.
  const summarizeAllComments = () => {
    if (state.kind !== 'ready' || summaryState.kind === 'working') return;

    const { snapshot } = state;
    const videoId = snapshot.videoId;
    if (!videoId) return;

    if (snapshot.fetchedAll && capturedCount(snapshot) > 0) {
      summarizeCapturedComments();
      return;
    }

    const previous = summaryState.kind === 'success' ? summaryState.value : undefined;
    const runId = ++summaryRunId.current;
    loadingRunId.current = runId;
    summaryStartedAt.current = 0;
    setSummaryState({
      kind: 'working',
      message: copy.loadingFromYouTube,
      phase: 'loading-all',
      previous,
    });

    void loadAllComments()
      .then(async (response) => {
        if (summaryRunId.current !== runId) return;

        if (!response) {
          setSummaryState({
            kind: 'error',
            message: copy.refreshThenSummarize,
          });
          return;
        }

        if (!response.ok) {
          const latest = (await browser.tabs.sendMessage(state.tabId, {
            type: COMMENT_MESSAGES.getSnapshot,
          })) as CommentsSnapshot;

          if (capturedCount(latest) > 0) {
            setSummaryState({
              kind: 'error',
              message: `${localizeMessage(response.error ?? copy.couldNotLoadThread, copy)} ${fill(copy.canStillSummarize, { count: listedCount(latest).toLocaleString(uiLanguage) })}`,
            });
            return;
          }

          setSummaryState({
            kind: 'error',
            message: localizeMessage(response.error ?? copy.couldNotLoadComments, copy),
          });
          return;
        }

        summarizeFromPage(runId, response.count, previous);
      })
      .catch(() => {
        if (summaryRunId.current === runId) {
          setSummaryState({
            kind: 'error',
            message: copy.refreshThenSummarize,
          });
        }
      })
      .finally(() => {
        if (loadingRunId.current === runId) loadingRunId.current = 0;
      });
  };

  const exportComments = async (kind: 'csv' | 'pdf') => {
    if (state.kind !== 'ready' || exportKind || !mayExport(account)) return;

    const { snapshot, tabId } = state;
    const spamHidden =
      !showSpamRef.current && sortOrderRef.current === 'top' && snapshot.filterReady;
    setExportKind(kind);
    setThreadError(null);

    try {
      const rows: CommentExportRow[] = [];
      let offset = 0;
      let total = Number.POSITIVE_INFINITY;
      while (offset < total) {
        const response = (await browser.tabs.sendMessage(tabId, {
          type: COMMENT_MESSAGES.getCommentsPage,
          offset,
          limit: MAX_COMMENT_PAGE_THREADS,
          sortOrder: sortOrderRef.current,
          hideFilteredComments: !showSpamRef.current,
        })) as CommentsPageResponse;
        if (response.videoId !== snapshot.videoId) return;
        total = response.total;
        const pageThreads = groupCommentsForDisplay(response.comments, sortOrderRef.current);
        if (pageThreads.length === 0) break;
        rows.push(...rowsForExport(pageThreads));
        offset += pageThreads.length;
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
      if (rows.length === 0) {
        setThreadError(copy.noCommentsToExport);
        return;
      }

      const sortLabel =
        sortOrderRef.current === 'newest' ? copy.sortNewest : copy.sortTop;
      const meta: CommentExportMeta = {
        videoTitle: snapshot.videoTitle,
        channelName: snapshot.channelName,
        pageUrl: snapshot.pageUrl,
        sortLabel,
        spamHidden,
        fetchedAll: snapshot.fetchedAll,
        truncated: snapshot.truncated,
        exportedAt: new Date(),
      };
      const filename = commentExportFileName(snapshot.videoTitle, kind);
      const blob =
        kind === 'csv'
          ? new Blob([commentsToCsv(rows, meta, copy)], {
              type: 'text/csv;charset=utf-8',
            })
          : await commentsToPdf(rows, meta, copy, uiLanguage);
      downloadBlob(blob, filename);
    } catch {
      setThreadError(copy.couldNotExport);
    } finally {
      setExportKind(null);
    }
  };

  const handleLoadAll = () => {
    if (state.kind !== 'ready') return;
    setThreadError(null);

    void loadAllComments().then((response) => {
      if (!response) {
        setThreadError(copy.refreshThenLoad);
        return;
      }

      if (!response.ok) {
        setThreadError(localizeMessage(response.error ?? copy.couldNotLoadComments, copy));
      }
    });
  };

  const summarizeCapturedComments = () => {
    if (state.kind !== 'ready') return;
    if (summaryState.kind === 'working') return;

    const { snapshot } = state;
    const videoId = snapshot.videoId;
    if (!videoId || capturedCount(snapshot) === 0) return;

    summaryInFlightRef.current = false;
    const previous = summaryState.kind === 'success' ? summaryState.value : undefined;
    summarizeFromPage(++summaryRunId.current, listedCount(snapshot), previous);
  };

  useEffect(() => {
    if (summaryState.kind !== 'working' || summaryStartedAt.current === 0) return;

    let cancelled = false;
    const startedAt = summaryStartedAt.current;
    const look = async () => {
      const videoId = activeVideoIdRef.current;
      const language = replyLanguageRef.current;
      if (!videoId) return;
      const cached = findCachedSummary(await readSummaryCache(), videoId, language);
      if (cancelled || !cached) return;
      if (Date.parse(cached.generatedAt) + 1_500 < startedAt) return;
      summaryInFlightRef.current = false;
      summaryStartedAt.current = 0;
      setSummaryState({ kind: 'success', value: cached });
    };

    void look();
    const timer = window.setInterval(() => void look(), 1_500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [summaryState]);

  useEffect(() => {
    if (!autoSummarize || state.kind !== 'ready') return;
    if (summaryState.kind !== 'idle' || summaryInFlightRef.current) return;

    const snapshot = state.snapshot;
    if (!snapshot.fetchedAll || snapshot.autoError || !snapshot.videoId) return;
    if (snapshot.autoPhase === 'fetching' || snapshot.autoPhase === 'summarizing') return;
    if (capturedCount(snapshot) === 0) return;

    const kick = `${snapshot.videoId}:${replyLanguage}`;
    if (autoSummaryKick.current === kick) return;
    autoSummaryKick.current = kick;

    const videoId = snapshot.videoId;
    void readSummaryCache().then((cache) => {
      if (autoSummaryKick.current !== kick || summaryInFlightRef.current) return;
      const cached = findCachedSummary(cache, videoId, replyLanguage);
      if (cached) {
        setSummaryState({ kind: 'success', value: cached });
        return;
      }
      summarizeCapturedComments();
    });
  }, [autoSummarize, replyLanguage, state, summaryState.kind]);

  const aiRuns = state.kind === 'ready' ? state.snapshot.aiRuns : [];
  const questionRun = aiRuns.find(({ question }) => question !== undefined);
  const openQuestion =
    (pendingQuestion?.videoId === activeVideoId ? pendingQuestion?.question : undefined) ??
    questionRun?.question;

  const sendChatQuestion = async (question: string) => {
    if (state.kind !== 'ready' || openQuestion !== undefined) return;
    if (summaryState.kind === 'working') return;

    const { snapshot, tabId } = state;
    const videoId = snapshot.videoId;
    if (!videoId || capturedCount(snapshot) === 0) return;

    // Another video can be open by the time there is an answer.
    const isShown = () => activeVideoIdRef.current === videoId;
    const fail = (message: string) => {
      if (!isShown()) return;
      setChatError(localizeMessage(message, copy));
      setChatDraft((draft) => draft || question);
    };
    setPendingQuestion({ videoId, question });
    setChatDraft('');
    setChatError(null);

    try {
      if (!snapshot.fetchedAll) {
        const loaded = await loadAllComments();
        if (!isShown()) return;
        if (!loaded?.ok) {
          fail(loaded?.error ?? copy.couldNotLoadThread);
          return;
        }
      }

      const response = (await browser.tabs.sendMessage(tabId, {
        type: COMMENT_MESSAGES.chatAboutComments,
        videoId,
        question,
        language: replyLanguageRef.current,
      })) as ChatAboutCommentsResponse;
      if (response?.ok) await loadChat();
      else fail(response?.error || copy.couldNotAsk);
    } catch {
      fail(copy.refreshThenAsk);
    } finally {
      setPendingQuestion((current) => (current?.videoId === videoId ? null : current));
    }
  };

  const clearChat = () => {
    if (state.kind !== 'ready' || !state.snapshot.videoId || openQuestion !== undefined) return;
    setChatMessages([]);
    setChatError(null);
    void clearVideoChat(state.snapshot.videoId);
  };

  const streamKey =
    state.kind === 'ready'
      ? `${state.snapshot.videoId ?? ''}:${state.snapshot.comments[0]?.id ?? ''}`
      : '';

  useEffect(() => {
    if (state.kind !== 'ready') {
      setPageComments([]);
      setVisibleCount(COMMENTS_PAGE_SIZE);
      return;
    }

    setPageComments(state.snapshot.comments);
    setVisibleCount(COMMENTS_PAGE_SIZE);
  }, [streamKey]);

  visibleCountRef.current = visibleCount;

  const refreshVisibleComments = useCallback(
    async (limit: number, order: CommentSortOrder = sortOrderRef.current) => {
      if (state.kind !== 'ready') return;

      try {
        const collected: YouTubeComment[] = [];
        let offset = 0;
        while (offset < limit) {
          const response = (await browser.tabs.sendMessage(state.tabId, {
            type: COMMENT_MESSAGES.getCommentsPage,
            offset,
            limit: Math.min(MAX_COMMENT_PAGE_THREADS, limit - offset),
            sortOrder: order,
            hideFilteredComments: !showSpamRef.current,
          })) as CommentsPageResponse;
          if (response.videoId !== state.snapshot.videoId) return;
          if (response.sortOrder !== sortOrderRef.current) return;
          const got = groupCommentsForDisplay(response.comments, order).length;
          collected.push(...response.comments);
          if (got === 0 || offset + got >= response.total) break;
          offset += got;
        }
        setPageComments(collected);
      } catch {
        // The popup can close or the tab can change while a page request is in flight.
      }
    },
    [state],
  );

  useEffect(() => {
    if (state.kind !== 'ready') return;
    // A snapshot that started before the switch moved still carries the old
    // filter. Applying it would put the hidden comments back on screen.
    if (state.snapshot.hideFilteredComments !== !showSpamRef.current) {
      void refreshVisibleComments(visibleCountRef.current);
      return;
    }
    if (visibleCountRef.current > COMMENTS_PAGE_SIZE) {
      // Progress updates arrive continuously while a long thread loads.
      // Refetch the scrolled prefix once that load settles.
      if (state.snapshot.status === 'loading-all') return;
      void refreshVisibleComments(visibleCountRef.current);
      return;
    }
    setPageComments(state.snapshot.comments);
  }, [state, refreshVisibleComments, showSpam]);

  const loadMoreComments = useCallback(async () => {
    if (state.kind !== 'ready' || loadingMoreRef.current) return;

    const total = listedThreadCount(state.snapshot, sortOrderRef.current);
    const visible = visibleCountRef.current;
    if (visible >= total) return;

    const pageSize = Math.min(COMMENTS_PAGE_SIZE, MAX_COMMENT_PAGE_THREADS);
    loadingMoreRef.current = true;
    try {
      const response = (await browser.tabs.sendMessage(state.tabId, {
        type: COMMENT_MESSAGES.getCommentsPage,
        offset: visible,
        limit: pageSize,
        sortOrder: sortOrderRef.current,
        hideFilteredComments: !showSpamRef.current,
      })) as CommentsPageResponse;

      if (response.videoId !== state.snapshot.videoId) return;
      if (response.sortOrder !== sortOrderRef.current) return;
      const addedThreads = groupCommentsForDisplay(
        response.comments,
        sortOrderRef.current,
      ).length;
      if (addedThreads === 0) {
        setVisibleCount(Math.min(visible, total));
        return;
      }

      setPageComments((current) => [...current, ...response.comments]);
      setVisibleCount(Math.min(visible + addedThreads, response.total));
    } catch {
      // The popup can close or the tab can change while a page request is in flight.
    } finally {
      loadingMoreRef.current = false;
    }
  }, [state]);

  const pageCanLoadMore =
    state.kind === 'ready' &&
    visibleCount < listedThreadCount(state.snapshot, sortOrder);

  // Switching order rewinds the list to the top, the way YouTube reloads the
  // thread when you pick a different sort.
  const changeSortOrder = (next: CommentSortOrder) => {
    if (next === sortOrder) return;

    sortOrderRef.current = next;
    setSortOrder(next);
    setVisibleCount(COMMENTS_PAGE_SIZE);
    // The counts change with the order too, not just the list.
    void loadSnapshot(true);
  };

  const isLoadingAll =
    state.kind === 'ready' && state.snapshot.status === 'loading-all';
  // If YouTube's Top view could not be read to its end, a comment missing from
  // it may just not have been reached. Until the first full load, the switch
  // itself starts that load.
  const filterUnavailable =
    state.kind === 'ready' && state.snapshot.fetchedAll && !state.snapshot.filterReady;
  const isBusy =
    isLoadingAll || summaryState.kind === 'working' || openQuestion !== undefined;
  const toggleShowSpam = () => {
    const next = !showSpam;
    showSpamRef.current = next;
    setShowSpam(next);
    setVisibleCount(COMMENTS_PAGE_SIZE);
    void setShowSpamComments(next);

    // Turning Show spam on needs the Newest extras, so start a full load.
    const needsFetch =
      next &&
      state.kind === 'ready' &&
      !state.snapshot.fetchedAll &&
      !isLoadingAll;
    if (needsFetch) {
      void loadAllComments().finally(() => {
        void refreshVisibleComments(COMMENTS_PAGE_SIZE);
      });
      return;
    }

    void loadSnapshot(true);
  };
  const shownSummary =
    summaryState.kind === 'success'
      ? summaryState.value
      : summaryState.kind === 'working'
        ? summaryState.previous
        : undefined;
  const summaryUpdating = summaryState.kind === 'working' && Boolean(shownSummary);
  const summaryProgress = runProgress(
    aiRuns.find(
      ({ question, language }) => question === undefined && language === replyLanguage,
    ),
  );
  const workingMessage =
    summaryState.kind !== 'working'
      ? ''
      : summaryProgress === undefined
        ? summaryState.message
        : readingLabel(summaryProgress, copy, uiLanguage);
  const questionProgress = runProgress(questionRun);
  const commentsDisabled =
    state.kind === 'ready' && state.snapshot.status === 'no-comments';
  const signIn = {
    busy: accountBusy,
    error: accountError,
    askToAgree: !acceptedTerms,
    agrees,
    onAgree: setAgrees,
    onSignIn: () => void runAccountAction('sign-in'),
  };
  const asksToSignIn =
    (summaryState.kind === 'idle' && mustSignIn) ||
    (summaryState.kind === 'error' &&
      signedOut &&
      (mustSignIn || summaryState.message === copy.signInRequired));
  // Another summary of a video that is counted already is always possible.
  const noVideosLeft = isUsedUp(account) && countedVideoId !== activeVideoId;
  const openPlans = () => void runAccountAction('plans');
  const reachedLimit = (message: string | null) =>
    message === copy.allVideosUsed || message === copy.fairUseLimit;
  const allowance =
    account?.kind === 'signed-in'
      ? account.status.videoLimit === null
        ? undefined
        : videoCount(account.status, copy, uiLanguage)
      : !signedOut
        ? undefined
        : mustSignIn
          ? copy.guestUsedUp
          : fill(copy.guestLeft, {
              left: guestLeft.toLocaleString(uiLanguage),
              limit: GUEST_SUMMARIES.toLocaleString(uiLanguage),
            });
  const renderEmptyState = (
    title: string,
    description: string,
    showJumpButton = false,
  ) => (
    <section className="empty-state">
      <div className="empty-icon">
        <CommentIcon />
      </div>
      <h2>{title}</h2>
      <p>{description}</p>
      {showJumpButton && (
        <button className="primary-button" onClick={jumpToComments}>
          {copy.jumpToComments}
        </button>
      )}
    </section>
  );

  return (
    <UiTextProvider language={uiLanguage}>
    <div className="app-shell" lang={uiLanguage} dir={textDirection(uiLanguage)}>
      {state.kind === 'ready' && state.snapshot.videoId && (
        <AmbientGlow videoId={state.snapshot.videoId} />
      )}
      <header className="app-header">
        <span className="brand-mark">
          <CommentIcon />
        </span>
        <h1>Comment Summary</h1>
        <div className="language-anchor" ref={languageAnchorRef}>
          <button
            type="button"
            className="icon-button"
            aria-label={`${copy.languageMenu}, ${replyLanguageName}`}
            aria-expanded={languageOpen}
            aria-haspopup="listbox"
            title={`${copy.languageMenu}: ${replyLanguageName}`}
            onClick={() => setLanguageOpen((open) => !open)}
          >
            <EarthIcon />
          </button>
          {languageOpen && (
            <div className="popover language-menu">
            <ul role="listbox" aria-label={copy.languageMenu}>
              {replyLanguages.map((language) => (
                <li key={language.code}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={language.code === replyLanguage}
                    className={language.code === replyLanguage ? 'is-selected' : undefined}
                    onClick={() => {
                      setReplyLanguage(language.code);
                      void storeReplyLanguage(language.code);
                      setLanguageOpen(false);
                    }}
                  >
                    {language.label}
                  </button>
                </li>
              ))}
            </ul>
            </div>
          )}
        </div>
        {!isDetachedPopup() && (
          <button
            type="button"
            className="icon-button"
            aria-label={copy.openWindow}
            title={copy.openWindowTitle}
            onClick={() => void openDetachedWindow()}
          >
            <WindowIcon />
          </button>
        )}
        <button
          className="icon-button"
          aria-label={copy.refreshTitle}
          title={copy.refresh}
          onClick={() => void refreshFromYouTube()}
          disabled={isRefreshing}
        >
          <RefreshIcon />
        </button>
        <AccountMenu
          account={account}
          busy={accountBusy}
          error={accountError}
          signIn={signIn}
          onAction={(action) => void runAccountAction(action)}
        >
          <AutoToggle
            checked={autoSwitchedOn}
            summarizes={autoAllowed}
            onChange={(next) => {
              setAutoSwitchedOn(next);
              void setAutoEnabled(next);
            }}
          />
          <ThemeToggle
            theme={theme}
            onChange={(next) => {
              setTheme(next);
              saveTheme(next);
            }}
          />
        </AccountMenu>
      </header>

      <main>
        {state.kind === 'loading' && (
          <section className="loading-state" aria-live="polite">
            <span className="spinner" />
            <p>{copy.connectingToPage}</p>
          </section>
        )}

        {state.kind === 'unsupported' &&
          renderEmptyState(copy.openYouTubeVideo, copy.openYouTubeVideoHint)}

        {state.kind === 'unavailable' &&
          renderEmptyState(copy.refreshYouTubeTab, copy.collectorHint)}

        {state.kind === 'ready' && (
          <>
            <VideoCard snapshot={state.snapshot} />

            {commentsDisabled &&
              renderEmptyState(copy.commentsUnavailable, copy.commentsDisabledHint)}

            {!commentsDisabled && (
              <>
                <section className="summary-card">
                  <h2>
                    <SparklesIcon />
                    {copy.aiSummary}
                  </h2>

                  {summaryState.kind === 'idle' && mustSignIn && (
                    <>
                      <p>
                        <strong>{copy.guestUsedUp}</strong>{' '}
                        {fill(copy.signInForVideos, { limit: FREE_VIDEOS.toLocaleString(uiLanguage) })}
                      </p>
                      <GoogleSignIn {...signIn} />
                    </>
                  )}

                  {summaryState.kind === 'idle' &&
                    noVideosLeft &&
                    account?.kind === 'signed-in' && (
                      <>
                        <p>
                          <strong>{copy.allVideosUsed}</strong>{' '}
                          {resetNote(account.status, copy, uiLanguage)}
                        </p>
                        {canUpgrade(account) && (
                          <button
                            type="button"
                            className="primary-button"
                            onClick={openPlans}
                            disabled={accountBusy}
                          >
                            {copy.upgrade}
                          </button>
                        )}
                      </>
                    )}

                  {summaryState.kind === 'idle' && !mustSignIn && !noVideosLeft && (
                    <>
                      <p>{autoSummarize ? copy.autoSummarizeOn : copy.summarizeIntro}</p>
                      <button
                        type="button"
                        className="summary-button"
                        onClick={summarizeAllComments}
                        disabled={isBusy}
                      >
                        {autoSummarize ? copy.summarizeNow : copy.summarizeAll}
                      </button>
                      {allowance && <p className="allowance">{allowance}</p>}
                      {account && !signedOut && <p className="note">{copy.privacyNote}</p>}
                    </>
                  )}

                  {summaryState.kind === 'working' && !summaryState.previous && (
                    <div className="summary-working" role="status" aria-live="polite">
                      <div className="skeleton" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                        <span />
                      </div>
                      <strong>{workingMessage}</strong>
                      {summaryProgress !== undefined && (
                        <div className="scrubber is-loading" aria-hidden="true">
                          <span style={{ width: `${summaryProgress * 100}%` }} />
                        </div>
                      )}
                      <p className="note">
                        {summaryState.phase === 'loading-all' ? copy.keepPopupOpen : copy.runsInTab}
                      </p>
                    </div>
                  )}

                  {summaryState.kind === 'error' && (
                    <>
                      <p className="notice-error" role="alert">
                        {summaryState.message}
                      </p>
                      {asksToSignIn ? (
                        <GoogleSignIn {...signIn} />
                      ) : reachedLimit(summaryState.message) && canUpgrade(account) ? (
                        <button
                          type="button"
                          className="primary-button"
                          onClick={openPlans}
                          disabled={accountBusy}
                        >
                          {copy.upgrade}
                        </button>
                      ) : (
                        !noVideosLeft &&
                        !reachedLimit(summaryState.message) && (
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={
                              capturedCount(state.snapshot) > 0
                                ? summarizeCapturedComments
                                : summarizeAllComments
                            }
                            disabled={isBusy}
                          >
                            {copy.tryAgain}
                          </button>
                        )
                      )}
                    </>
                  )}

                  {shownSummary && (
                    <div className={`summary-result${summaryUpdating ? ' is-updating' : ''}`}>
                      <p className="summary-text" dir="auto" lang={shownSummary.language}>
                        {shownSummary.text}
                      </p>
                      <div className="summary-meta">
                        <p className="note">
                          {summaryUpdating
                            ? workingMessage
                            : summaryBasis(shownSummary, copy, uiLanguage)}
                          {!summaryUpdating &&
                            shownSummary.language &&
                            ` • ${languageName(shownSummary.language, uiLanguage)}`}
                          {!summaryUpdating &&
                            state.snapshot.fetchedAll &&
                            capturedCount(state.snapshot) > loadedCommentsAt(shownSummary) &&
                            ` • ${copy.newComments}`}
                          {!summaryUpdating &&
                            state.snapshot.truncated &&
                            ` • ${fill(copy.cappedAt, {
                              count: capturedCount(state.snapshot).toLocaleString(uiLanguage),
                            })}`}
                        </p>
                        <button
                          type="button"
                          className="chip"
                          onClick={summarizeAllComments}
                          disabled={
                            isBusy ||
                            mustSignIn ||
                            noVideosLeft ||
                            capturedCount(state.snapshot) === 0
                          }
                          title={copy.updateTitle}
                        >
                          {summaryUpdating && <span className="spinner is-inline" />}
                          {copy.update}
                        </button>
                      </div>
                      {allowance && (signedOut || noVideosLeft) && (
                        <p className="allowance">{allowance}</p>
                      )}
                    </div>
                  )}
                </section>

                {!asksToSignIn && (
                  <ChatPanel
                    disabled={
                      capturedCount(state.snapshot) === 0 ||
                      (summaryState.kind === 'working' && !summaryState.previous) ||
                      isLoadingAll
                    }
                    disabledReason={
                      capturedCount(state.snapshot) === 0
                        ? copy.loadCommentsFirst
                        : copy.waitUntilLoaded
                    }
                    pending={
                      openQuestion === undefined
                        ? undefined
                        : {
                            question: openQuestion,
                            status:
                              questionProgress === undefined
                                ? copy.readingComments
                                : readingLabel(questionProgress, copy, uiLanguage),
                          }
                    }
                    draft={chatDraft}
                    onDraftChange={setChatDraft}
                    error={chatError}
                    onUpgrade={
                      reachedLimit(chatError) && canUpgrade(account) ? openPlans : undefined
                    }
                    signIn={signedOut ? signIn : undefined}
                    messages={chatMessages}
                    onSend={(question) => void sendChatQuestion(question)}
                    onClear={clearChat}
                  />
                )}

                {capturedCount(state.snapshot) === 0 && !isLoadingAll && (
                  <section className="load-card">
                    <h2>{copy.loadWithoutScrolling}</h2>
                    <p>{copy.loadWithoutScrollingHint}</p>
                    {threadError && (
                      <p className="notice-error" role="alert">
                        {threadError}
                      </p>
                    )}
                    <div className="load-actions">
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={handleLoadAll}
                        disabled={isBusy}
                      >
                        {copy.loadAllComments}
                      </button>
                      <button
                        type="button"
                        className="text-button"
                        onClick={jumpToComments}
                        disabled={isBusy}
                      >
                        {copy.jumpToComments}
                      </button>
                    </div>
                  </section>
                )}

                {(capturedCount(state.snapshot) > 0 || isLoadingAll) && (
                  <CommentsPane
                    snapshot={state.snapshot}
                    tabId={state.tabId}
                    pageComments={pageComments}
                    visibleCount={visibleCount}
                    sortOrder={sortOrder}
                    showSpam={showSpam}
                    threadError={threadError}
                    isLoadingAll={isLoadingAll}
                    isBusy={isBusy}
                    filterUnavailable={filterUnavailable}
                    exportKind={exportKind}
                    canExport={mayExport(account)}
                    planAction={canUpgrade(account) ? copy.upgrade : copy.seePlans}
                    onSortChange={changeSortOrder}
                    onToggleShowSpam={toggleShowSpam}
                    onExport={(kind) => void exportComments(kind)}
                    onPlans={openPlans}
                    onLoadAll={handleLoadAll}
                    onLoadMore={() => void loadMoreComments()}
                    pageCanLoadMore={pageCanLoadMore}
                  />
                )}
              </>
            )}
          </>
        )}
      </main>

      <ResizeHandle />
    </div>
    </UiTextProvider>
  );
}

export default App;
