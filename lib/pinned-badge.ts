// YouTube keeps an empty #pinned-comment-badge on every comment and only fills the one that is
// pinned, so the element alone says nothing.
const BADGE_SELECTOR = [
  '#pinned-comment-badge',
  'ytw-pinned-comment-badge-renderer',
  'ytd-pinned-comment-badge-renderer',
].join(',');

// A badge can stay behind, hidden, when YouTube shows another comment in the same element.
const HIDDEN_SELECTOR = '[hidden], [style*="display: none"], [style*="display:none"]';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

/** Whether YouTube shows this part of a comment, however hidden the comment itself may be. */
export function isShownIn(comment: Element, part: Element): boolean {
  const hidden = part.closest(HIDDEN_SELECTOR);
  return !hidden || hidden === comment || !comment.contains(hidden);
}

function visibleText(node: Node): string {
  if (node.nodeType === TEXT_NODE) return node.textContent ?? '';
  if (node.nodeType !== ELEMENT_NODE || (node as Element).matches(HIDDEN_SELECTOR)) return '';
  return Array.from(node.childNodes, visibleText).join('');
}

/** YouTube's own wording on a pinned comment, e.g. "Pinned by @RickAstleyYT". Null for the others. */
export function readPinnedLabel(comment: Element): string | null {
  for (const badge of comment.querySelectorAll(BADGE_SELECTOR)) {
    if (!isShownIn(comment, badge)) continue;
    const label = visibleText(badge).replace(/\s+/g, ' ').trim();
    if (label) return label;
  }
  return null;
}
