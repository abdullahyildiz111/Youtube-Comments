import { isShownIn } from '@/lib/pinned-badge';

// Like the pinned badge, #creator-heart and #author-comment-badge are on every comment, replies
// included, and are empty on most. A filled one can still mean something else, so each mark is
// read from the part of it that only that mark has.

function shows(comment: Element, selector: string): boolean {
  return Array.from(comment.querySelectorAll(selector)).some((part) => isShownIn(comment, part));
}

/** Creators have a heart button on every comment under their own videos, with #unhearted in it. */
export function isCreatorHearted(comment: Element): boolean {
  return shows(comment, 'ytd-creator-heart-renderer #hearted');
}

/** Verified channels and artists have the same badge as the video's channel, without "creator". */
export function isChannelOwner(comment: Element): boolean {
  return shows(comment, 'ytd-author-comment-badge-renderer[creator]');
}

/** The check mark or the artist's note. It is hidden for a channel that has neither. */
export function isVerified(comment: Element): boolean {
  return shows(comment, 'ytd-author-comment-badge-renderer #icon');
}
