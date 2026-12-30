import { readVideoChat, saveVideoChat, type ChatMessage } from '@/lib/chat-cache';
import { answeredTurns, historyForRequest } from '@/lib/chat-history';
import {
  askAi,
  getCloudSummaryErrorMessage,
  toModelComments,
  type AiResult,
  type AiTask,
} from '@/lib/cloud-summarizer';
import type {
  AiRun,
  ChatAboutCommentsResponse,
  SummarizeLoadedResponse,
  YouTubeComment,
} from '@/lib/comments';
import { readNotes, saveNotes } from '@/lib/notes-cache';
import { saveSummary, type SavedSummary } from '@/lib/summary-cache';

/** A video and its comments as they were when the person asked. */
export interface CapturedVideo {
  videoId: string;
  videoTitle: string;
  /** Every listed thread in display order, each parent followed by its replies. */
  comments: YouTubeComment[];
  /** Comments loaded, hidden ones included. */
  loadedComments: number;
}

export interface PageAiOptions {
  /** Null if there is no video, or the person moved on to another one meanwhile. */
  capture: () => Promise<CapturedVideo | null>;
  pageLanguage: () => string;
  /** Something the popup shows has changed. */
  onChange: () => void;
  onSummary: (summary: SavedSummary) => void;
}

const hidesSpam = (video: CapturedVideo) => video.comments.length < video.loadedComments;

const VIDEO_CHANGED = 'The video changed before comments finished loading.';

/**
 * Asks for summaries and answers on behalf of the page. Both can take minutes,
 * so everything is kept with the video it was asked for, not the one that is
 * open when the result arrives, and it goes on while the popup is closed.
 */
export class PageAi {
  private readonly runs = new Set<AiRun>();
  private readonly summaries = new Map<string, Promise<SummarizeLoadedResponse>>();
  private readonly errors = new Map<string, { language: string; message: string }>();

  constructor(private readonly options: PageAiOptions) {}

  runsFor(videoId: string | null): AiRun[] {
    return [...this.runs].filter((run) => run.videoId === videoId);
  }

  summaryError(videoId: string | null): { language: string; message: string } | null {
    return (videoId && this.errors.get(videoId)) || null;
  }

  summarize(videoId: string, language: string): Promise<SummarizeLoadedResponse> {
    // The popup and automatic summaries can both ask for the same one.
    const key = `${videoId}:${language}`;
    const running = this.summaries.get(key);
    if (running) return running;

    const summary = this.writeSummary(videoId, language).finally(() => {
      this.summaries.delete(key);
    });
    this.summaries.set(key, summary);
    this.errors.delete(videoId);
    return summary;
  }

  private async writeSummary(videoId: string, language: string): Promise<SummarizeLoadedResponse> {
    try {
      const summary = await this.follow({ videoId, language }, async (run) => {
        const video = await this.captureFor(videoId);
        if (video.comments.length === 0) throw new Error('No comments were found to summarize.');
        const { text, commentCount, usedComments, notes, model } = await this.ask(
          { kind: 'summary', language },
          video,
          run,
        );
        const { loadedComments } = video;
        const saved: SavedSummary = {
          videoId,
          text,
          commentCount,
          usedComments,
          loadedComments,
          generatedAt: new Date().toISOString(),
          model,
          language,
        };
        await saveSummary(saved);
        if (notes) {
          await saveNotes(videoId, notes, video.comments.length, hidesSpam(video)).catch((error: unknown) => {
            // Questions then read the comments again, which only takes longer.
            console.warn('The notes could not be saved', error);
          });
        }
        return saved;
      });
      this.options.onSummary(summary);
      return { ok: true, summary };
    } catch (error) {
      return { ok: false, error: getCloudSummaryErrorMessage(error) };
    }
  }

  async answer(
    videoId: string,
    question: string,
    language: string,
  ): Promise<ChatAboutCommentsResponse> {
    try {
      const { text } = await this.follow({ videoId, language, question }, async (run) => {
        const video = await this.captureFor(videoId);
        if (video.comments.length === 0) {
          throw new Error('Load comments first, then ask a question.');
        }
        return this.ask(
          {
            kind: 'question',
            language,
            question,
            history: historyForRequest(await readVideoChat(videoId)),
            notes: await readNotes(videoId, video.comments.length, hidesSpam(video)),
          },
          video,
          run,
        );
      });
      const message = (role: ChatMessage['role'], content: string): ChatMessage => ({
        id: crypto.randomUUID(),
        role,
        text: content,
        createdAt: new Date().toISOString(),
      });
      // Only now, so that a question without an answer is never part of the chat.
      await saveVideoChat(videoId, [
        ...answeredTurns(await readVideoChat(videoId)),
        message('user', question),
        message('assistant', text),
      ]);
      return { ok: true, answer: text };
    } catch (error) {
      return { ok: false, error: getCloudSummaryErrorMessage(error) };
    }
  }

  private async captureFor(videoId: string): Promise<CapturedVideo> {
    const video = await this.options.capture();
    if (video?.videoId !== videoId) throw new Error(VIDEO_CHANGED);
    return video;
  }

  private ask(
    task: Omit<AiTask, 'videoId' | 'videoTitle'>,
    { videoId, videoTitle, comments }: CapturedVideo,
    run: AiRun,
  ): Promise<AiResult> {
    return askAi(
      { ...task, videoId, videoTitle },
      toModelComments(comments, this.options.pageLanguage()),
      (done, total) => {
        run.done = done;
        run.total = total;
        this.options.onChange();
      },
    );
  }

  /** Shows the work in the popup as long as it lasts. */
  private async follow<T>(
    about: Pick<AiRun, 'videoId' | 'language' | 'question'>,
    work: (run: AiRun) => Promise<T>,
  ): Promise<T> {
    const run: AiRun = { ...about, startedAt: Date.now(), done: 0, total: 0 };
    this.runs.add(run);
    this.options.onChange();
    try {
      return await work(run);
    } catch (error) {
      if (about.question === undefined) {
        const message = getCloudSummaryErrorMessage(error);
        this.errors.set(about.videoId, { language: about.language, message });
      }
      throw error;
    } finally {
      this.runs.delete(run);
      this.options.onChange();
    }
  }
}
