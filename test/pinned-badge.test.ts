import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { readPinnedLabel } from '@/lib/pinned-badge';

/** A comment the way YouTube's watch page draws it, cut down to what matters here. */
function comment(badge: string, text = 'Great video'): Element {
  const { document } = parseHTML(`<!doctype html><html><body>
    <ytd-comment-thread-renderer>
      <ytd-comment-view-model id="comment">
        ${badge}
        <a id="author-text"><span>@tidepool.notes</span></a>
        <yt-attributed-string id="content-text">${text}</yt-attributed-string>
      </ytd-comment-view-model>
    </ytd-comment-thread-renderer>
  </body></html>`);
  return document.querySelector('ytd-comment-view-model') as unknown as Element;
}

const placeholder = (content = '', attributes = '') =>
  `<div id="pinned-comment-badge" class="style-scope ytd-comment-view-model" ${attributes}>${content}</div>`;
// Copied from a watch page in December 2026, without the drawing of the pin.
const badge = (label: string, attributes = '') =>
  `<ytw-pinned-comment-badge-renderer class="ytwPinnedCommentBadgeRendererHost" ${attributes}>
    <div class="ytwPinnedCommentBadgeRendererContent">
      <span class="ytIconWrapperHost"><span class="yt-icon-shape"><div><svg><path d="M21 6"></path></svg></div></span></span>
      <span class="ytAttributedStringHost" role="text">${label}</span>
    </div>
  </ytw-pinned-comment-badge-renderer>`;

describe('a comment that is not pinned', () => {
  it.each([
    ['has the empty element YouTube puts on every comment', placeholder()],
    ['has only blank space in it', placeholder('\n   <!--css-build:shady-->\n ')],
    ['has a badge without a text', placeholder(badge(''))],
    ['has no such element at all', ''],
    ['still has the hidden badge of another comment', placeholder(badge('Pinned by @Mira', 'hidden'))],
    ['has a badge that is not displayed', placeholder(badge('Pinned by @Mira', 'style="display: none;"'))],
    ['has its badge in a hidden element', placeholder(badge('Pinned by @Mira'), 'hidden')],
  ])('%s', (_, html) => {
    expect(readPinnedLabel(comment(html))).toBeNull();
  });

  it('may talk about pinning', () => {
    expect(readPinnedLabel(comment(placeholder(), 'Pinned by @Mira? Please pin this'))).toBeNull();
  });
});

describe('a pinned comment', () => {
  it.each([
    ['inside the element every comment has', placeholder(badge('Pinned by @Mira'))],
    ['on its own', badge('Pinned by @Mira')],
    [
      'in the older element',
      placeholder(
        '<ytd-pinned-comment-badge-renderer><yt-icon></yt-icon><yt-formatted-string id="label">Pinned by\n  @Mira</yt-formatted-string></ytd-pinned-comment-badge-renderer>',
      ),
    ],
  ])('is found by its badge %s', (_, html) => {
    expect(readPinnedLabel(comment(html))).toBe('Pinned by @Mira');
  });

  it('keeps the wording of the language YouTube is in', () => {
    expect(readPinnedLabel(comment(placeholder(badge('@Mira tarafından sabitlendi'))))).toBe(
      '@Mira tarafından sabitlendi',
    );
  });

  it('is found while the whole comment section is hidden', () => {
    const pinned = comment(placeholder(badge('Pinned by @Mira')));
    pinned.parentElement!.setAttribute('hidden', '');
    expect(readPinnedLabel(pinned)).toBe('Pinned by @Mira');
  });
});

it('marks one comment of a page, not all of them', () => {
  const page = [placeholder(badge('Pinned by @Mira')), placeholder(), placeholder()].map((html) => comment(html));
  expect(page.map((item) => readPinnedLabel(item) !== null)).toEqual([true, false, false]);
});
