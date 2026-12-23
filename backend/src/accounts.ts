import { createHash } from 'node:crypto';
import {
  PLAN_LIMITS,
  isAllowed,
  monthKey,
  nextMonth,
  type ActionKind,
  type PlanLimits,
  type PlanName,
  type Usage,
} from './plans.js';
import { PocketBaseError, type PocketBase } from './pocketbase.js';
import { prepareDatabase } from './schema.js';

const PROVIDER = 'google';

export interface User {
  id: string;
  email: string;
}

export interface Session {
  token: string;
  user: User;
}

/** What the extension shows about an account. */
export interface AccountStatus {
  email: string;
  plan: PlanName;
  used: Usage;
  limits: PlanLimits;
  resetsAt: string;
}

export interface SignInStart {
  url: string;
  state: string;
  codeVerifier: string;
}

interface AuthResponse {
  token: string;
  record: { id: string; email?: string };
}

interface AuthMethods {
  oauth2?: {
    providers?: Array<{ name: string; state: string; authURL: string; codeVerifier: string }>;
  };
}

/** PocketBase ids are 15 characters. The same input always names the same record. */
export function recordId(...parts: string[]): string {
  return createHash('sha256').update(parts.join(':')).digest('hex').slice(0, 15);
}

function toSession({ token, record }: AuthResponse): Session {
  return { token, user: { id: record.id, email: record.email ?? '' } };
}

export class Accounts {
  private prepared: Promise<void> | null = null;
  // Counting is read-then-write, so each account's changes wait in line.
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly pocketBase: PocketBase) {}

  /** Tried again on the next request if PocketBase was not up yet. */
  ready(): Promise<void> {
    this.prepared ??= prepareDatabase(this.pocketBase).catch((error: unknown) => {
      this.prepared = null;
      throw error;
    });
    return this.prepared;
  }

  /** Null when Google sign-in has not been set up in PocketBase. */
  async startSignIn(redirectUrl: string): Promise<SignInStart | null> {
    const methods = await this.pocketBase.request<AuthMethods>(
      'GET',
      'collections/users/auth-methods',
    );
    const provider = methods.oauth2?.providers?.find((item) => item.name === PROVIDER);
    if (!provider) return null;

    const url = new URL(provider.authURL);
    url.searchParams.set('redirect_uri', redirectUrl);
    url.searchParams.set('prompt', 'select_account');
    return { url: url.href, state: provider.state, codeVerifier: provider.codeVerifier };
  }

  /** Null when Google or PocketBase refused the code. */
  async finishSignIn(
    code: string,
    codeVerifier: string,
    redirectUrl: string,
  ): Promise<Session | null> {
    return this.authenticate('collections/users/auth-with-oauth2', '', {
      provider: PROVIDER,
      code,
      codeVerifier,
      redirectURL: redirectUrl,
    });
  }

  /** Checks a token and returns a fresh one. Null when it is not valid. */
  async verify(token: string): Promise<Session | null> {
    return this.authenticate('collections/users/auth-refresh', token);
  }

  private async authenticate(path: string, token: string, body?: unknown): Promise<Session | null> {
    try {
      return toSession(await this.pocketBase.request<AuthResponse>('POST', path, body, token));
    } catch (error) {
      const refused =
        error instanceof PocketBaseError && error.status >= 400 && error.status < 500;
      // Being told to slow down says nothing about the token.
      if (!refused || error.status === 429) throw error;
      // A wrong Google client secret looks just like a wrong code.
      if (!token) console.error('Sign-in was refused', error.message);
      return null;
    }
  }

  async status(user: User): Promise<AccountStatus> {
    const [plan, usage] = await Promise.all([this.plan(user), this.usage(user, monthKey())]);
    return this.describe(user, plan, usage);
  }

  /** Counts one action. `allowed` is false, and nothing is counted, at the limit. */
  take(user: User, kind: ActionKind): Promise<{ allowed: boolean; status: AccountStatus }> {
    return this.inLine(user.id, async () => {
      const month = monthKey();
      const [plan, usage] = await Promise.all([this.plan(user), this.usage(user, month)]);
      if (!isAllowed(plan, usage, kind)) {
        return { allowed: false, status: this.describe(user, plan, usage) };
      }
      const next = await this.count(user, month, usage, kind, 1);
      return { allowed: true, status: this.describe(user, plan, next) };
    });
  }

  /** Gives an action back when the person got no answer for it. */
  refund(user: User, kind: ActionKind): Promise<void> {
    return this.inLine(user.id, async () => {
      const month = monthKey();
      await this.count(user, month, await this.usage(user, month), kind, -1);
    });
  }

  private describe(user: User, plan: PlanName, used: Usage): AccountStatus {
    return { email: user.email, plan, used, limits: PLAN_LIMITS[plan], resetsAt: nextMonth() };
  }

  private async plan(user: User): Promise<PlanName> {
    const query = new URLSearchParams({
      filter: `user = "${user.id.replace(/[^a-zA-Z0-9_-]/g, '')}"`,
      perPage: '1',
      skipTotal: '1',
    });
    const { items } = await this.pocketBase.request<{ items: Array<{ paid_until?: string }> }>(
      'GET',
      `collections/subscriptions/records?${query}`,
    );
    return Date.parse(items[0]?.paid_until ?? '') > Date.now() ? 'paid' : 'free';
  }

  private async usage(user: User, month: string): Promise<Usage> {
    const record = await this.pocketBase.find<Partial<Usage>>(
      `collections/ai_usage/records/${recordId(user.id, month)}`,
    );
    return { summaries: record?.summaries ?? 0, questions: record?.questions ?? 0 };
  }

  private async count(
    user: User,
    month: string,
    usage: Usage,
    kind: ActionKind,
    change: number,
  ): Promise<Usage> {
    const next = { ...usage };
    if (kind === 'summary') next.summaries = Math.max(0, usage.summaries + change);
    else next.questions = Math.max(0, usage.questions + change);
    await saveRecord(this.pocketBase, 'ai_usage', recordId(user.id, month), next, {
      user: user.id,
      month,
    });
    return next;
  }

  private inLine<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(key) ?? Promise.resolve()).then(task, task);
    const settled = run.catch(() => undefined).then(() => {
      if (this.queues.get(key) === settled) this.queues.delete(key);
    });
    this.queues.set(key, settled);
    return run;
  }
}

/** Updates a record, or creates it with `initial` added the first time. */
export async function saveRecord(
  pocketBase: PocketBase,
  collection: string,
  id: string,
  values: object,
  initial: object,
): Promise<void> {
  try {
    await pocketBase.request('PATCH', `collections/${collection}/records/${id}`, values);
  } catch (error) {
    if (!(error instanceof PocketBaseError) || error.status !== 404) throw error;
    await pocketBase.request('POST', `collections/${collection}/records`, {
      id,
      ...initial,
      ...values,
    });
  }
}
