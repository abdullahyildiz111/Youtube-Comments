import {
  ACCOUNT_MESSAGE,
  readAccount,
  runAccountAction,
  type AccountMessage,
} from '@/lib/account';
import { cancelCommentCrawl, runCommentCrawl } from '@/lib/comment-crawl';
import {
  AI_UPLOAD_MESSAGE,
  runAiTask,
  type AiTask,
  type AiUploadMessage,
  type ModelComment,
} from '@/lib/cloud-summarizer';
import { COMMENT_MESSAGES, CRAWL_MESSAGES } from '@/lib/comments';
import {
  OPEN_DETACHED_MESSAGE,
  POPUP_RETARGET_MESSAGE,
  POPUP_WINDOW_ID_KEY,
  readPopupSize,
} from '@/entrypoints/popup/popup-size';

// Comments a page has handed over, until it asks to run the task.
const uploads = new Map<string, { task: AiTask; comments: ModelComment[] }>();
// A page that closes halfway leaves its upload behind.
const MAX_UPLOADS = 5;

function takeUpload(
  message: AiUploadMessage,
  sendToPage: (message: unknown) => Promise<unknown>,
): boolean {
  const { uploadId } = message;
  if (message.phase === 'begin') {
    uploads.set(uploadId, { task: message.task, comments: [] });
    for (const oldest of uploads.keys()) {
      if (uploads.size <= MAX_UPLOADS) break;
      uploads.delete(oldest);
    }
    return true;
  }

  const upload = uploads.get(uploadId);
  if (!upload) return false;
  if (message.phase === 'comments') {
    upload.comments.push(...message.comments);
    return true;
  }
  uploads.delete(uploadId);
  void runAiTask(uploadId, upload.task, upload.comments, sendToPage);
  return true;
}

export default defineBackground(() => {
  // A plan can change while the browser is closed. Before the popup was opened for
  // the first time, there is no account to ask about.
  const refresh = async () => {
    if (await readAccount()) await runAccountAction('refresh');
  };
  browser.runtime.onStartup.addListener(() => void refresh());
  browser.runtime.onInstalled.addListener(() => void refresh());

  browser.tabs.onActivated.addListener((info) => {
    void browser.tabs
      .sendMessage(info.tabId, { type: COMMENT_MESSAGES.wake })
      .catch(() => {
        // A discarded tab reloads on its own and starts the collector again.
      });
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object' || !('type' in message)) {
      return undefined;
    }

    if ((message as { type?: string }).type === ACCOUNT_MESSAGE) {
      // Signing in runs here because the popup closes when Google's window opens.
      void runAccountAction((message as AccountMessage).action).then(sendResponse);
      return true;
    }

    if ((message as { type?: string }).type === OPEN_DETACHED_MESSAGE) {
      const request = message as { windowId?: unknown; tabId?: unknown };
      void openCatcherWindow({
        windowId: typeof request.windowId === 'number' ? request.windowId : undefined,
        id: typeof request.tabId === 'number' ? request.tabId : undefined,
      });
      return undefined;
    }

    if ((message as { type?: string }).type === CRAWL_MESSAGES.cancel) {
      const request = message as { requestId?: string };
      const tabId = sender.tab?.id;
      if (tabId != null) cancelCommentCrawl(tabId, request.requestId);
      return undefined;
    }

    if ((message as { type?: string }).type === CRAWL_MESSAGES.start) {
      const request = message as {
        requestId?: string;
        videoId?: string;
      };
      const tabId = sender.tab?.id;
      if (tabId == null || !request.requestId || !request.videoId) {
        sendResponse({
          ok: false,
          count: 0,
          truncated: false,
          totalCommentsLabel: null,
          error: 'Open a YouTube video first.',
        });
        return true;
      }
      void runCommentCrawl({
        tabId,
        requestId: request.requestId,
        videoId: request.videoId,
      }).then(sendResponse);
      return true;
    }

    if ((message as { type?: string }).type === AI_UPLOAD_MESSAGE) {
      const tabId = sender.tab?.id;
      sendResponse(
        tabId != null &&
          takeUpload(message as AiUploadMessage, (update) =>
            browser.tabs.sendMessage(tabId, update, { frameId: sender.frameId ?? 0 }),
          ),
      );
      return undefined;
    }

    return undefined;
  });
});

async function openCatcherWindow(tab: { id?: number; windowId?: number }) {
  const size = await readPopupSize();
  const stored = await browser.storage.local.get(POPUP_WINDOW_ID_KEY);
  const existingId = stored[POPUP_WINDOW_ID_KEY];

  if (typeof existingId === 'number') {
    try {
      await browser.windows.update(existingId, { focused: true });
      await browser.runtime
        .sendMessage({
          type: POPUP_RETARGET_MESSAGE,
          windowId: tab.windowId,
          tabId: tab.id,
        })
        .catch(() => undefined);
      return;
    } catch {
      // The previous window was closed.
    }
  }

  const params = new URLSearchParams({ detached: '1' });
  if (tab.windowId != null) params.set('windowId', String(tab.windowId));
  if (tab.id != null) params.set('tabId', String(tab.id));
  const created = await browser.windows.create({
    url: browser.runtime.getURL(`/popup.html?${params.toString()}`),
    type: 'popup',
    width: size.width,
    height: size.height,
    focused: true,
  });

  if (created?.id != null) {
    await browser.storage.local.set({ [POPUP_WINDOW_ID_KEY]: created.id });
  }
}
