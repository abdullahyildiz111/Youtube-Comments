/** Saved by earlier versions, which asked people to accept the terms. Nothing asks for it any more. */
export const CONSENT_KEY = 'comment-catcher:consent';
const OPENED_KEY = 'comment-catcher:opened';

/** Whoever accepted the terms in an earlier version has opened the extension too. */
async function wasOpened(): Promise<boolean> {
  const stored = await browser.storage.local.get([OPENED_KEY, CONSENT_KEY]);
  return stored[OPENED_KEY] === true || stored[CONSENT_KEY] !== undefined;
}

export async function markOpened(): Promise<void> {
  if (!(await wasOpened())) await browser.storage.local.set({ [OPENED_KEY]: true });
}

/** Resolves once the person has opened the extension for the first time, which may be never. */
export function whenOpened(): Promise<void> {
  return new Promise((resolve) => {
    const onChanged = (changes: Record<string, { newValue?: unknown }>, areaName: string) => {
      if (areaName !== 'local' || changes[OPENED_KEY]?.newValue !== true) return;
      browser.storage.onChanged.removeListener(onChanged);
      resolve();
    };
    browser.storage.onChanged.addListener(onChanged);
    void wasOpened().then((opened) => {
      if (!opened) return;
      browser.storage.onChanged.removeListener(onChanged);
      resolve();
    });
  });
}
