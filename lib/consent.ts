export const CONSENT_KEY = 'comment-catcher:consent';
const OPENED_KEY = 'comment-catcher:opened';

// Raise this when the extension starts to collect more, or to use it differently,
// and change the texts. Everyone then sees the line and the checkbox again.
const CONSENT_VERSION = 2;

/**
 * What people agree to:
 * - `ai`: the video's title and comments go to our server and the AI. They agree
 *   by asking for a summary, below a line that says so.
 * - `terms`: the terms and the privacy policy, with the checkbox at the sign-in.
 *   The text next to it covers `ai` as well.
 */
export type Agreement = 'ai' | 'terms';

interface StoredConsent {
  version?: unknown;
  at?: string;
  /** Missing in what the former consent screen saved. That one covered everything. */
  to?: Agreement;
}

export async function readAgreements(): Promise<Record<Agreement, boolean>> {
  const stored = await browser.storage.local.get(CONSENT_KEY);
  const consent = stored[CONSENT_KEY] as StoredConsent | undefined;
  const ai = consent?.version === CONSENT_VERSION;
  return { ai, terms: ai && consent?.to !== 'ai' };
}

/** Whether the person agreed to this. Nothing it is about may be sent before. */
export async function hasAgreed(to: Agreement): Promise<boolean> {
  return (await readAgreements())[to];
}

export async function agreeTo(to: Agreement): Promise<void> {
  if (await hasAgreed(to)) return;
  const consent: StoredConsent = { version: CONSENT_VERSION, at: new Date().toISOString(), to };
  await browser.storage.local.set({ [CONSENT_KEY]: consent });
}

/** Whoever used the former consent screen has opened the extension too. */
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
