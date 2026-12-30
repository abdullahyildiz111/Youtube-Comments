export const CONSENT_KEY = 'comment-catcher:consent';
const OPENED_KEY = 'comment-catcher:opened';

// Raise this when people have to accept the terms and the privacy policy again.
// They do so the next time they sign in, see PRIVACY.md.
const CONSENT_VERSION = 2;

interface StoredConsent {
  version?: unknown;
  at?: string;
  /** Test builds saved 'ai' for people who had only asked for a summary. */
  to?: string;
}

/** Whether the person accepted the terms and the privacy policy, here or on the former consent screen. */
export async function hasAcceptedTerms(): Promise<boolean> {
  const stored = await browser.storage.local.get(CONSENT_KEY);
  const consent = stored[CONSENT_KEY] as StoredConsent | undefined;
  return consent?.version === CONSENT_VERSION && consent.to !== 'ai';
}

export async function acceptTerms(): Promise<void> {
  if (await hasAcceptedTerms()) return;
  const consent: StoredConsent = { version: CONSENT_VERSION, at: new Date().toISOString() };
  await browser.storage.local.set({ [CONSENT_KEY]: consent });
}

const GUEST_CONSENT_KEY = 'comment-catcher:guest-consent';
// Raise this when guests' data is used in another way than the text above their button says.
const GUEST_CONSENT_VERSION = 1;

/** Whether the comments may go to our server: a guest agreed to that, or accepted the terms at a sign-in. */
export async function hasAgreedToAi(): Promise<boolean> {
  const stored = await browser.storage.local.get(GUEST_CONSENT_KEY);
  const consent = stored[GUEST_CONSENT_KEY] as StoredConsent | undefined;
  return consent?.version === GUEST_CONSENT_VERSION || (await hasAcceptedTerms());
}

/** Covers the summary only. Signing in stores more about people, so it asks for itself. */
export async function agreeToAi(): Promise<void> {
  if (await hasAgreedToAi()) return;
  const consent: StoredConsent = { version: GUEST_CONSENT_VERSION, at: new Date().toISOString() };
  await browser.storage.local.set({ [GUEST_CONSENT_KEY]: consent });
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
