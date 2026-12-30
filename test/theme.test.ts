import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, readTheme, saveTheme, THEME_KEY, watchTheme } from '@/entrypoints/popup/theme';

/** What a popup page has: its storage, the browser's own theme and its <html>. */
function page({ dark = false, chosen, search = '' }: { dark?: boolean; chosen?: string; search?: string } = {}) {
  const stored = new Map(chosen === undefined ? [] : [[THEME_KEY, chosen]]);
  const query = Object.assign(new EventTarget(), { matches: dark });
  const root = { dataset: {} as Record<string, string>, style: {}, classList: { add: vi.fn() } };
  return {
    stored,
    query,
    root,
    globals: {
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
      },
      matchMedia: (media: string) => {
        expect(media).toBe('(prefers-color-scheme: dark)');
        return query;
      },
      document: { documentElement: root, body: { style: {} } },
      location: { search },
      window: new EventTarget(),
      URLSearchParams,
    },
  };
}

function open(options?: Parameters<typeof page>[0]) {
  const opened = page(options);
  for (const [name, value] of Object.entries(opened.globals)) vi.stubGlobal(name, value);
  return opened;
}

afterEach(() => vi.unstubAllGlobals());

describe('the theme', () => {
  it('follows the browser until one is chosen, and then stays', () => {
    const { query } = open({ dark: true });
    expect(readTheme()).toBe('dark');
    query.matches = false;
    expect(readTheme()).toBe('light');
    saveTheme('dark');
    expect(readTheme()).toBe('dark');
    query.matches = true;
    saveTheme('light');
    expect(readTheme()).toBe('light');
  });

  it('still opens when storage cannot be used', () => {
    open({ dark: true });
    const fail = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail });
    expect(readTheme()).toBe('dark');
    expect(() => saveTheme('light')).not.toThrow();
  });

  it('changes when the browser or another window of the extension does', () => {
    const { query, stored, globals } = open();
    const heard = vi.fn();
    const stop = watchTheme(heard);
    query.matches = true;
    query.dispatchEvent(new Event('change'));
    expect(heard).toHaveBeenLastCalledWith('dark');
    stored.set(THEME_KEY, 'light');
    globals.window.dispatchEvent(new Event('storage'));
    expect(heard).toHaveBeenLastCalledWith('light');
    stop();
    query.dispatchEvent(new Event('change'));
    globals.window.dispatchEvent(new Event('storage'));
    expect(heard).toHaveBeenCalledTimes(2);
  });

  // public/popup-mode.js cannot import anything, so it repeats what readTheme does.
  it('is the same before the first paint, in the popup and in the window', () => {
    const script = readFileSync('public/popup-mode.js', 'utf8');
    for (const search of ['', '?detached=1']) {
      for (const dark of [false, true]) {
        for (const chosen of [undefined, 'light', 'dark', 'purple']) {
          const { root, globals } = open({ dark, chosen, search });
          runInNewContext(script, globals);
          const early = root.dataset.theme;
          applyTheme(readTheme());
          expect(early, JSON.stringify({ search, dark, chosen })).toBe(root.dataset.theme);
          expect(early).toMatch(/^(light|dark)$/);
        }
      }
    }
  });
});
