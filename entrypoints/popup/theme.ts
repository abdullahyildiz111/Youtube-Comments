/**
 * Kept in localStorage, because it has to be known before the first paint. The toolbar popup and
 * the window share it. public/popup-mode.js reads it first.
 */
export const THEME_KEY = 'comment-catcher:theme';

export type Theme = 'light' | 'dark';

const browserIsDark = () => matchMedia('(prefers-color-scheme: dark)');

/** What was chosen in the account menu. Until then, what the browser uses. */
export function readTheme(): Theme {
  try {
    const chosen = localStorage.getItem(THEME_KEY);
    if (chosen === 'light' || chosen === 'dark') return chosen;
  } catch {
    // Unreadable storage counts as nothing chosen.
  }
  return browserIsDark().matches ? 'dark' : 'light';
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // It still applies until the popup closes.
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

/** Hears about a choice made in the other popup or window, and about the browser's own theme. */
export function watchTheme(onChange: (theme: Theme) => void): () => void {
  const query = browserIsDark();
  const update = () => onChange(readTheme());
  window.addEventListener('storage', update);
  query.addEventListener('change', update);
  return () => {
    window.removeEventListener('storage', update);
    query.removeEventListener('change', update);
  };
}
