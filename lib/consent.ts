const CONSENT_KEY = 'comment-catcher:consent';

// Raise this when the extension starts to collect more, or to use it differently.
// Everyone is then asked again.
const CONSENT_VERSION = 1;

function isCurrent(value: unknown): boolean {
  return (value as { version?: unknown } | undefined)?.version === CONSENT_VERSION;
}

/** Whether the person agreed to what the extension reads and sends. Nothing may run before. */
export async function hasConsent(): Promise<boolean> {
  const stored = await browser.storage.local.get(CONSENT_KEY);
  return isCurrent(stored[CONSENT_KEY]);
}

export async function giveConsent(): Promise<void> {
  await browser.storage.local.set({
    [CONSENT_KEY]: { version: CONSENT_VERSION, at: new Date().toISOString() },
  });
}

/** Resolves once the person has agreed, which may be never. */
export function whenConsented(): Promise<void> {
  return new Promise((resolve) => {
    const onChanged = (changes: Record<string, { newValue?: unknown }>, areaName: string) => {
      if (areaName !== 'local' || !isCurrent(changes[CONSENT_KEY]?.newValue)) return;
      browser.storage.onChanged.removeListener(onChanged);
      resolve();
    };
    browser.storage.onChanged.addListener(onChanged);
    void hasConsent().then((agreed) => {
      if (!agreed) return;
      browser.storage.onChanged.removeListener(onChanged);
      resolve();
    });
  });
}
