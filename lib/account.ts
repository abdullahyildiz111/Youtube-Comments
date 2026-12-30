import { getBackendUrl } from '@/lib/backend';
import { hasAcceptedTerms } from '@/lib/consent';

export const ACCOUNT_KEY = 'comment-catcher:account';
export const ACCOUNT_MESSAGE = 'comment-catcher:account' as const;

export const GUEST_KEY = 'comment-catcher:guest-summaries';

/** Summaries people can try before they sign in. The API also limits each address. */
export const GUEST_SUMMARIES = 3;

const REQUEST_TIMEOUT_MS = 30_000;

/** Sent by the backend. The plan and the counts are decided there, not here. */
export interface AccountStatus {
  email: string;
  plan: 'free' | 'paid';
  used: { summaries: number; questions: number };
  limits: { summaries?: number; questions?: number; total?: number };
  resetsAt: string;
  /** What to offer: buying a plan, or managing the one they have. Missing if neither works. */
  billing?: 'buy' | 'manage';
  /** Actions a month the paid plan has. Comes with the offer to buy it. */
  paidActions?: number;
}

export type AccountState =
  /** The backend runs without accounts, so nobody has to sign in. */
  | { kind: 'off' }
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; token: string; status: AccountStatus };

export interface AccountMessage {
  type: typeof ACCOUNT_MESSAGE;
  action: 'refresh' | 'sign-in' | 'sign-out' | 'checkout' | 'portal' | 'delete';
}

export interface AccountReply {
  ok: boolean;
  /** Missing when the person closed the sign-in window themselves. */
  error?: string;
}

interface AccountPayload {
  token?: string;
  account?: AccountStatus;
  error?: string;
}

/** Undefined until the backend has been asked for the first time. */
export async function readAccount(): Promise<AccountState | undefined> {
  const stored = await browser.storage.local.get(ACCOUNT_KEY);
  return stored[ACCOUNT_KEY] as AccountState | undefined;
}

async function writeAccount(state: AccountState): Promise<void> {
  await browser.storage.local.set({ [ACCOUNT_KEY]: state });
}

/** How many of those summaries this browser has used. */
export async function readGuestSummaries(): Promise<number> {
  const stored = await browser.storage.local.get(GUEST_KEY);
  return typeof stored[GUEST_KEY] === 'number' ? stored[GUEST_KEY] : 0;
}

export async function countGuestSummary(): Promise<void> {
  await browser.storage.local.set({ [GUEST_KEY]: (await readGuestSummaries()) + 1 });
}

/** Whether nobody is signed in, also while the backend has not been asked yet. */
export function isGuest(account: AccountState | undefined): boolean {
  return account === undefined || account.kind === 'signed-out';
}

/** Not before the backend has said so, because Auto is on for everyone at first. */
export function mayAutoSummarize(account: AccountState | undefined): boolean {
  if (account?.kind === 'off') return true;
  return account?.kind === 'signed-in' && account.status.plan === 'paid';
}

/** Keeps the counts current with what an AI request reported back. */
export async function saveAccountStatus(token: string, status: AccountStatus): Promise<void> {
  const current = await readAccount();
  // The person may have signed out, or switched account, in the meantime.
  if (current?.kind !== 'signed-in' || current.token !== token) return;
  await writeAccount({ ...current, status });
}

/** Whether this month's allowance for it is gone. */
export function isUsedUp(
  account: AccountState | undefined,
  kind: 'summaries' | 'questions',
): boolean {
  if (account?.kind !== 'signed-in') return false;
  const { used, limits } = account.status;
  return (
    used[kind] >= (limits[kind] ?? Infinity) ||
    used.summaries + used.questions >= (limits.total ?? Infinity)
  );
}

/** Whether a bigger plan would let them do this again. */
export function needsUpgrade(
  account: AccountState | undefined,
  kind: 'summaries' | 'questions',
): boolean {
  return (
    account?.kind === 'signed-in' && account.status.billing === 'buy' && isUsedUp(account, kind)
  );
}

export async function forgetToken(token: string): Promise<void> {
  const current = await readAccount();
  if (current?.kind === 'signed-in' && current.token !== token) return;
  await writeAccount({ kind: 'signed-out' });
}

async function call(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; payload: AccountPayload & Record<string, unknown> }> {
  const response = await fetch(getBackendUrl(path), {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: response.status, payload: await response.json().catch(() => ({})) };
}

function post(path: string, body: unknown) {
  return call(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** A request in the name of the person who is signed in. */
async function postAsMember(path: string) {
  const current = await readAccount();
  const token = current?.kind === 'signed-in' ? current.token : '';
  const reply = await call(path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (reply.status === 401) await forgetToken(token);
  return reply;
}

/** Asks the backend who is signed in and what is left this month. */
export async function refreshAccount(): Promise<void> {
  const current = await readAccount();
  const token = current?.kind === 'signed-in' ? current.token : '';
  const { status, payload } = await call('/account', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (status === 404) await writeAccount({ kind: 'off' });
  else if (status === 401) await forgetToken(token);
  else if (status === 200 && payload.token && payload.account) {
    const latest = await readAccount();
    if (latest?.kind !== 'signed-in' || latest.token !== token) return;
    await writeAccount({ kind: 'signed-in', token: payload.token, status: payload.account });
  }
}

export async function signIn(): Promise<AccountReply> {
  // The popup asks first, with the checkbox below the button.
  if (!(await hasAcceptedTerms())) return { ok: false, error: 'Sign-in failed. Please try again.' };

  const redirectUrl = browser.identity.getRedirectURL();
  const start = await post('/auth/start', { redirectUrl });
  const { url, state, codeVerifier } = start.payload;
  if (start.status !== 200 || typeof url !== 'string') {
    return { ok: false, error: start.payload.error || 'Sign-in failed. Please try again.' };
  }

  let result: string | undefined;
  try {
    result = await browser.identity.launchWebAuthFlow({ url, interactive: true });
  } catch (error) {
    // Closing the window ends up here too, and needs no message.
    console.warn('The sign-in window closed without a result', error);
    return { ok: false };
  }

  const answer = result ? new URL(result).searchParams : undefined;
  const code = answer?.get('code');
  if (!code || answer?.get('state') !== state) {
    return { ok: false, error: 'Sign-in failed. Please try again.' };
  }

  const finish = await post('/auth/finish', { redirectUrl, code, codeVerifier });
  if (finish.status !== 200 || !finish.payload.token || !finish.payload.account) {
    return { ok: false, error: finish.payload.error || 'Sign-in failed. Please try again.' };
  }
  await writeAccount({
    kind: 'signed-in',
    token: finish.payload.token,
    status: finish.payload.account,
  });
  return { ok: true };
}

/** Opens the page at Paddle where people pay, or manage what they pay for. */
async function openBilling(path: '/billing/checkout' | '/billing/portal'): Promise<AccountReply> {
  const { status, payload } = await postAsMember(path);
  if (status !== 200 || typeof payload.url !== 'string' || !payload.url.startsWith('https://')) {
    return {
      ok: false,
      error: payload.error || 'Payments are unavailable right now. Please try again shortly.',
    };
  }
  await browser.tabs.create({ url: payload.url });
  return { ok: true };
}

async function deleteAccount(): Promise<AccountReply> {
  const { status, payload } = await postAsMember('/account/delete');
  if (status !== 200) {
    return {
      ok: false,
      error: payload.error || 'Accounts are unavailable right now. Please try again shortly.',
    };
  }
  await writeAccount({ kind: 'signed-out' });
  return { ok: true };
}

export async function runAccountAction(action: AccountMessage['action']): Promise<AccountReply> {
  try {
    if (action === 'sign-in') return await signIn();
    if (action === 'checkout') return await openBilling('/billing/checkout');
    if (action === 'portal') return await openBilling('/billing/portal');
    if (action === 'delete') return await deleteAccount();
    if (action === 'sign-out') await writeAccount({ kind: 'signed-out' });
    else await refreshAccount();
    return { ok: true };
  } catch (error) {
    console.warn('The account request failed', error);
    return {
      ok: false,
      error: 'Our server could not be reached. Check your internet connection and try again.',
    };
  }
}
