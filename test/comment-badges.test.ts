import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { isChannelOwner, isCreatorHearted, isVerified } from '@/lib/comment-badges';

// The markup is copied from watch pages in December 2026, without the drawings of the icons.
const heart = (inside = '<yt-icon id="hearted-border"></yt-icon><yt-icon id="hearted"></yt-icon>', attributes = '') =>
  `<ytd-creator-heart-renderer heart-button-style="unknown" ${attributes}>
    <yt-icon-button id="creator-heart-button"><button id="button" aria-label="Heart">${inside}</button></yt-icon-button>
    <tp-yt-paper-tooltip role="tooltip"><div id="tooltip">❤ by @Mira</div></tp-yt-paper-tooltip>
  </ytd-creator-heart-renderer>`;

const OWNER = 'creator="4287137928"';
const CHECK = '<yt-icon id="icon" size="12"><svg></svg></yt-icon>';
const NO_CHECK = '<yt-icon id="icon" size="12" hidden=""></yt-icon>';
const authorBadge = (attributes: string, icon: string) =>
  `<ytd-author-comment-badge-renderer standardize-icon-size="" ${attributes}>
    <a id="name" href="/@Mira"><ytd-channel-name id="channel-name">
      <div id="container"><yt-formatted-string id="text">@Mira</yt-formatted-string></div>
      <ytd-badge-supported-renderer system-icons="" hidden=""><yt-badge-supported-renderer></yt-badge-supported-renderer></ytd-badge-supported-renderer>
    </ytd-channel-name></a>
    ${icon}
  </ytd-author-comment-badge-renderer>`;

interface Slots {
  author?: string;
  heart?: string;
  heartAttributes?: string;
}

/** A comment the way YouTube draws it: the elements for the marks are there with nothing in them. */
function commentHtml({ author = '', heart = '', heartAttributes = '' }: Slots): string {
  return `<ytd-comment-view-model>
    <div id="pinned-comment-badge"></div>
    <div id="header-author">
      <h3><a id="author-text" href="/@Mira"><span>@Mira</span></a></h3>
      <span id="author-comment-badge">${author}</span>
      <span id="sponsor-comment-badge"></span>
    </div>
    <yt-attributed-string id="content-text">❤ Verified creator</yt-attributed-string>
    <ytd-comment-engagement-bar><div id="creator-heart" ${heartAttributes}>${heart}</div></ytd-comment-engagement-bar>
  </ytd-comment-view-model>`;
}

function thread(comment: Slots, replies: Slots[] = []): Element[] {
  const { document } = parseHTML(`<!doctype html><html><body><ytd-comments id="comments">
    <ytd-comment-thread-renderer>
      <div id="comment-container">${commentHtml(comment)}</div>
      <div id="replies"><ytd-comment-replies-renderer>${replies.map(commentHtml).join('')}</ytd-comment-replies-renderer></div>
    </ytd-comment-thread-renderer>
  </ytd-comments></body></html>`);
  return Array.from(document.querySelectorAll('ytd-comment-view-model')) as unknown as Element[];
}

const marks = (comment: Element) =>
  [
    isCreatorHearted(comment) && 'hearted',
    isChannelOwner(comment) && 'owner',
    isVerified(comment) && 'verified',
  ].filter(Boolean);

const cases: [string, Slots, string[]][] = [
  ['has the empty elements YouTube puts on every comment', {}, []],
  ['has only blank space in them', { author: '\n <!--css-build:shady--> ', heart: '\n ' }, []],
  ['is hearted', { heart: heart() }, ['hearted']],
  ['can still be hearted by the creator who is looking', { heart: heart('<yt-icon id="unhearted"></yt-icon>') }, []],
  [
    'was hearted until the creator took it back',
    { heart: heart('<yt-icon id="hearted" style="display: none;"></yt-icon><yt-icon id="unhearted"></yt-icon>') },
    [],
  ],
  ['still has the hidden heart of another comment', { heart: heart(undefined, 'hidden') }, []],
  ['has a heart in a hidden element', { heart: heart(), heartAttributes: 'style="display:none"' }, []],
  ['is by the channel of the video', { author: authorBadge(OWNER, NO_CHECK) }, ['owner']],
  ['is by the verified channel of the video', { author: authorBadge(OWNER, CHECK) }, ['owner', 'verified']],
  ['is by another verified channel', { author: authorBadge('', CHECK) }, ['verified']],
  ['still has the hidden badge of another author', { author: authorBadge(`${OWNER} hidden`, CHECK) }, []],
  ['has every mark', { author: authorBadge(OWNER, CHECK), heart: heart() }, ['hearted', 'owner', 'verified']],
];

describe.each(cases)('a comment that %s', (_, slots, expected) => {
  it('has the right marks', () => {
    expect(marks(thread(slots)[0]!)).toEqual(expected);
  });

  it('has them as a reply too', () => {
    expect(thread({}, [slots]).map(marks)).toEqual([[], expected]);
  });
});

it('keeps the marks of a comment apart from those of its replies', () => {
  const comments = thread({ heart: heart() }, [
    {},
    { author: authorBadge(OWNER, NO_CHECK) },
    { author: authorBadge('', CHECK), heart: heart() },
  ]);
  expect(comments.map(marks)).toEqual([['hearted'], [], ['owner'], ['hearted', 'verified']]);
});

it('finds the marks while the whole comment section is hidden', () => {
  const [comment] = thread({ author: authorBadge(OWNER, CHECK), heart: heart() });
  comment!.closest('ytd-comments')!.setAttribute('hidden', '');
  expect(marks(comment!)).toEqual(['hearted', 'owner', 'verified']);
});
