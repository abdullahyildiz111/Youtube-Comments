import { getBackendUrl } from '@/lib/backend';

export const ACCOUNT_KEY = 'comment-catcher:account';
export const ACCOUNT_MESSAGE = 'comment-catcher:account' as const;

const REQUEST_TIMEOUT_MS = 30_000;

/** Sent by the backend. The plan and the counts are decided there, not here. */
export interface AccountStatus {
  email: string;
  plan: 'free' | 'paid';
  used: { summaries: number; questions: number };
  limits: { summaries?: number; questions?: number; total?: number };
  resetsAt: string;
}

export type AccountState =
  /** The backend runs without accounts, so nobody has to sign in. */
  | { kind: 'off' }
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; token: string; status: AccountStatus };

export interface AccountMessage {
  type: typeof ACCOUNT_MESSAGE;
  action: 'refresh' | 'sign-in' | 'sign-out';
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

export function mayAutoSummarize(account: AccountState | undefined): boolean {
  if (!account || account.kind === 'off') return true;
  return account.kind === 'signed-in' && account.status.plan === 'paid';
}

/** Keeps the counts current with what an AI request reported back. */
export async function saveAccountStatus(token: string, status: AccountStatus): Promise<void> {
  const current = await readAccount();
  // The person may have signed out, or switched account, in the meantime.
  if (current?.kind !== 'signed-in' || current.token !== token) return;
  await writeAccount({ ...current, status });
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

export async function runAccountAction(action: AccountMessage['action']): Promise<AccountReply> {
  try {
    if (action === 'sign-in') return await signIn();
    if (action === 'sign-out') await writeAccount({ kind: 'signed-out' });
    else await refreshAccount();
    return { ok: true };
  } catch (error) {
    console.warn('The account request failed', error);
    return {
      ok: false,
      error:
        'The summary backend could not be reached. Check its URL and your internet connection.',
    };
  }
}
