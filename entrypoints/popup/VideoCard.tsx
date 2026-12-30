import { useState } from 'react';
import type { CommentsSnapshot } from '@/lib/comments';
import { fill, useUiText, type UiCopy } from '@/lib/ui-text';

export function capturedCount(snapshot: CommentsSnapshot): number {
  return snapshot.capturedCount ?? snapshot.comments.length;
}

/** The loaded comments that are listed, without the ones hidden like on YouTube. */
export function listedCount(snapshot: CommentsSnapshot): number {
  return capturedCount(snapshot) - snapshot.filteredCount;
}

export function hiddenLabel(snapshot: CommentsSnapshot, copy: UiCopy, language: string): string {
  return snapshot.filteredCount > 0
    ? fill(copy.spamHidden, { count: snapshot.filteredCount.toLocaleString(language) })
    : '';
}

function statusLabel(status: CommentsSnapshot['status'], copy: UiCopy): string {
  switch (status) {
    // Nothing to wait for: the extension loads the comments itself when asked.
    case 'ready':
    case 'waiting-for-comments':
    case 'no-comments':
      return '';
    case 'loading-all':
      return copy.loadingAllStatus;
    case 'loading':
      return copy.youtubeLoading;
    default:
      return copy.openAVideo;
  }
}

/** YouTube writes the total for people: "4,126 Comments". Null if that is no plain number. */
function listedTotal(label: string | null): number | null {
  const digits = label?.match(/\d[\d.,\s]*/)?.[0].replace(/\D/g, '');
  return digits ? Number(digits) : null;
}

function thumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

/** The colours of the video, glowing behind the top of the popup like YouTube's ambient mode. */
export function AmbientGlow({ videoId }: { videoId: string }) {
  return (
    <div className="ambient" aria-hidden="true">
      <img key={videoId} src={thumbnailUrl(videoId)} alt="" />
    </div>
  );
}

export function VideoCard({ snapshot }: { snapshot: CommentsSnapshot }) {
  const { copy, language } = useUiText();
  const [failedId, setFailedId] = useState<string>();
  const { videoId, status, totalCommentsLabel, fetchedAll } = snapshot;
  const isLoading = status === 'loading-all';
  const count = isLoading
    ? (snapshot.loadAllCount ?? capturedCount(snapshot))
    : listedCount(snapshot);
  const total = listedTotal(totalCommentsLabel);
  // YouTube's total is an estimate, so a thread can be complete below it, or go past it.
  const loaded = fetchedAll && !isLoading ? 1 : total && total >= count ? count / total : null;

  return (
    <section className="video-card">
      <div className="video-about">
        {videoId && failedId !== videoId && (
          <img
            className="video-thumbnail"
            src={thumbnailUrl(videoId)}
            alt=""
            onError={() => setFailedId(videoId)}
          />
        )}
        <div>
          <h2 dir="auto">{snapshot.videoTitle || copy.youtubeVideo}</h2>
          {snapshot.channelName && <p dir="auto">{snapshot.channelName}</p>}
        </div>
      </div>
      {status !== 'no-comments' && (
        <>
          <div
            className={`scrubber${isLoading ? ' is-loading' : ''}${loaded === null ? ' is-unknown' : ''}`}
            aria-hidden="true"
          >
            <span style={{ width: `${(loaded ?? 0) * 100}%` }} />
          </div>
          <div className="video-counts" title={copy.countTooltip}>
            <span dir="auto">
              <strong>{count.toLocaleString(language)}</strong>
              {totalCommentsLabel ? ` / ${totalCommentsLabel}` : ` ${copy.metricLoaded}`}
            </span>
            <span>{statusLabel(status, copy) || hiddenLabel(snapshot, copy, language)}</span>
          </div>
        </>
      )}
    </section>
  );
}
