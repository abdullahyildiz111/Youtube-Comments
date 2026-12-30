import { beforeEach, describe, expect, it, vi } from 'vitest';
import { INNERTUBE_BRIDGE } from '@/lib/innertube-comments';

const fetchVideoCommentCount = vi.hoisted(() => vi.fn(async () => '12 comments'));
vi.mock('@/lib/innertube-comments', async (original) => ({
  ...(await original<object>()),
  fetchVideoCommentCount,
}));

const ORIGIN = 'https://www.youtube.com';

/** The little of a page that the bridge touches. */
function openPage() {
  const page = Object.assign(new EventTarget(), {
    location: { href: `${ORIGIN}/watch?v=dQw4w9WgXcQ`, origin: ORIGIN },
    setTimeout: () => 0,
    postMessage(data: unknown) {
      page.dispatchEvent(
        Object.assign(new Event('message'), { data, origin: ORIGIN, source: page }),
      );
    },
  });
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    querySelector: () => null,
  });
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', document);
  vi.stubGlobal('MutationObserver', class { observe() {} });
  return { page, document };
}

describe('page bridge', () => {
  beforeEach(() => fetchVideoCommentCount.mockClear());

  it('asks YouTube for nothing until the person has opened the extension', async () => {
    const { page, document } = openPage();
    const { default: bridge } = await import('@/entrypoints/youtube-bridge.content');
    void bridge.main({} as never);

    document.dispatchEvent(new Event('yt-navigate-finish'));
    page.dispatchEvent(new Event('pageshow'));
    page.postMessage({ type: INNERTUBE_BRIDGE.countRequest, requestId: '1', videoId: 'dQw4w9WgXcQ' });
    expect(fetchVideoCommentCount).not.toHaveBeenCalled();

    page.postMessage({ type: INNERTUBE_BRIDGE.allow });
    expect(fetchVideoCommentCount).toHaveBeenCalledOnce();
  });
});
