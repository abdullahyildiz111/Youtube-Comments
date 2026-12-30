import {
  CRAWL_MESSAGES,
  type CommentPatch,
  type CommentSortOrder,
  type YouTubeComment,
} from '@/lib/comments';
import {
  fetchAllVideoComments,
  InnertubeRateLimitError,
  parseInnertubeText,
} from '@/lib/innertube-comments';

interface CrawlJob {
  requestId: string;
  cancelled: boolean;
}

const jobs = new Map<number, CrawlJob>();

export interface CrawlRunResult {
  ok: boolean;
  count: number;
  truncated: boolean;
  topThreads: number | null;
  totalCommentsLabel: string | null;
  error?: string;
}

export function cancelCommentCrawl(tabId: number, requestId?: string): void {
  const job = jobs.get(tabId);
  if (!job) return;
  if (!requestId || job.requestId === requestId) job.cancelled = true;
}

/**
 * The page makes the request, as youtube.com itself does. That is why the
 * extension needs no access to cookies.
 */
async function fetchContinuationFromPage(
  tabId: number,
  requestId: string,
  token: string,
  clickTrackingParams?: string,
  sort?: CommentSortOrder,
  plain?: boolean,
): Promise<unknown> {
  const response = (await browser.tabs.sendMessage(
    tabId,
    {
      type: CRAWL_MESSAGES.pageFetch,
      requestId,
      token,
      clickTrackingParams,
      // Newest must stay unsigned so YouTube does not save it as the page sort.
      authorize: sort !== 'newest',
      plain,
    },
    { frameId: 0 },
  )) as { body?: string; error?: string; rateLimited?: boolean } | undefined;

  if (response?.rateLimited) throw new InnertubeRateLimitError();
  if (!response?.body) {
    throw new Error(response?.error || 'The YouTube tab could not load the next comment page.');
  }
  return parseInnertubeText(response.body);
}

export async function runCommentCrawl(options: {
  tabId: number;
  requestId: string;
  videoId: string;
}): Promise<CrawlRunResult> {
  const previous = jobs.get(options.tabId);
  if (previous) previous.cancelled = true;
  const job: CrawlJob = {
    requestId: options.requestId,
    cancelled: false,
  };
  jobs.set(options.tabId, job);

  const cancelled = () => job.cancelled || jobs.get(options.tabId) !== job;

  // Batches the tab did not take. The crawl hands every comment over only once,
  // so they go out again with the next batch.
  const lostComments: YouTubeComment[] = [];
  const lostPatches: CommentPatch[] = [];
  const deliver = async (
    count: number,
    totalCommentsLabel?: string | null,
    added: YouTubeComment[] = [],
    patched: CommentPatch[] = [],
  ) => {
    if (cancelled()) return;
    const comments = [...lostComments.splice(0), ...added];
    const patches = [...lostPatches.splice(0), ...patched];
    const message: {
      type: typeof CRAWL_MESSAGES.batch;
      requestId: string;
      videoId: string;
      count: number;
      totalCommentsLabel?: string | null;
      comments?: YouTubeComment[];
      patches?: CommentPatch[];
    } = {
      type: CRAWL_MESSAGES.batch,
      requestId: options.requestId,
      videoId: options.videoId,
      count,
      totalCommentsLabel,
      comments: comments.length > 0 ? comments : undefined,
      patches: patches.length > 0 ? patches : undefined,
    };
    // A brief tab hiccup must not abort the crawl. Throwing here used to stop
    // the whole load around 4,200 comments while YouTube still had more.
    try {
      await browser.tabs.sendMessage(options.tabId, message, { frameId: 0 });
    } catch {
      lostComments.push(...comments);
      lostPatches.push(...patches);
    }
  };

  try {
    const result = await fetchAllVideoComments(
      deliver,
      undefined,
      options.videoId,
      cancelled,
      (token, clickTrackingParams, sort, plain) =>
        fetchContinuationFromPage(
          options.tabId,
          options.requestId,
          token,
          clickTrackingParams,
          sort,
          plain,
        ),
    );
    if (lostComments.length > 0 || lostPatches.length > 0) {
      await deliver(result.count, result.totalCommentsLabel);
    }

    return {
      ok: true,
      count: result.count,
      truncated: result.truncated,
      topThreads: result.topThreads,
      totalCommentsLabel: result.totalCommentsLabel,
    };
  } catch (error) {
    return {
      ok: false,
      count: 0,
      truncated: false,
      topThreads: null,
      totalCommentsLabel: null,
      error:
        error instanceof Error ? error.message : 'Failed to load comments from YouTube.',
    };
  } finally {
    if (jobs.get(options.tabId) === job) jobs.delete(options.tabId);
  }
}
