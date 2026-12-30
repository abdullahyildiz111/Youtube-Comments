import { createHash } from 'node:crypto';
import {
  FREE_LIMITS,
  isAllowed,
  monthKey,
  nextMonth,
  type ActionKind,
  type PlanLimits,
  type PlanName,
  type Usage,
} from './plans.js';
import type { SpendStore } from './budget.js';
import { hasEnded, type Provider, type SubscriptionChange } from './polar.js';
import { PocketBaseError, type PocketBase } from './pocketbase.js';
import { prepareDatabase } from './schema.js';
import { OWNER_EMAIL_HASH, isOwnerEmail } from './owner.js';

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
  /** What to offer: buying a plan, or managing the one they have. */
  billing?: 'buy' | 'manage';
  /** Actions a month the paid plan has. Comes with the offer to buy it. */
  paidActions?: number;
  /** The owner's account, with every paid feature and no monthly limits. */
  unlimited?: true;
}

export interface Subscription {
  id: string;
  paid_until: string;
  /** Missing for a plan that was given by hand. */
  provider?: Provider | '';
  provider_id?: string;
  status?: string;
  subscribed_at?: string;
  event_at?: string;
}

/** Whether Polar may still charge for it. */
export function isRunning(subscription: Subscription | null): subscription is Subscription {
  return Boolean(subscription?.provider_id) && !hasEnded(subscription?.status);
}

/** Whether a message says something new about the subscription of a person. */
function isNews(change: SubscriptionChange, known: Subscription | null): boolean {
  if (!known?.provider_id) return true;
  const knownAt = Date.parse(known.event_at ?? '') || 0;
  const at = change.at.getTime();
  if (known.provider_id === change.subscriptionId) {
    // Several messages can share a moment. The end is final, so it wins.
    return at > knownAt || (at === knownAt && !hasEnded(known.status));
  }
  // Polar allows one subscription at a time, so a later one means the earlier one is over.
  if (change.createdAt.getTime() > (Date.parse(known.subscribed_at ?? '') || 0)) return true;
  return at > knownAt && !isRunning(known);
}

function planOf(subscription: Subscription | null): PlanName {
  return Date.parse(subscription?.paid_until ?? '') > Date.now() ? 'paid' : 'free';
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
  private readonly limits: Record<PlanName, PlanLimits>;

  constructor(
    private readonly pocketBase: PocketBase,
    private readonly paidActions: number,
    /** Who sells the paid plan. Null while it is not for sale. */
    private readonly provider: Provider | null = null,
    private readonly ownerEmailHash = OWNER_EMAIL_HASH,
  ) {
    this.limits = { free: FREE_LIMITS, paid: { total: paidActions } };
  }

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

  /** Decided from the database on every request, never from what the client says. */
  async isUnlimited(user: User): Promise<boolean> {
    if (!isOwnerEmail(user.email, this.ownerEmailHash)) return false;
    const record = await this.pocketBase.find<{
      id: string;
      collectionId?: string;
      email?: string;
      verified?: boolean;
    }>(`collections/users/records/${encodeURIComponent(user.id)}`);
    if (
      !record ||
      record.id !== user.id ||
      !record.collectionId ||
      record.verified !== true ||
      record.email !== user.email ||
      !isOwnerEmail(record.email, this.ownerEmailHash)
    ) {
      return false;
    }
    const clean = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '');
    const query = new URLSearchParams({
      filter:
        `recordRef = "${clean(record.id)}" && collectionRef = "${clean(record.collectionId)}" && ` +
        `provider = "${PROVIDER}"`,
      perPage: '10',
      skipTotal: '1',
    });
    const { items } = await this.pocketBase.request<{
      items: Array<{ recordRef?: string; collectionRef?: string; provider?: string; providerId?: string }>;
    }>('GET', `collections/_externalAuths/records?${query}`);
    return items.some(
      (link) =>
        link.recordRef === record.id &&
        link.collectionRef === record.collectionId &&
        link.provider === PROVIDER &&
        Boolean(link.providerId),
    );
  }

  async status(user: User): Promise<AccountStatus> {
    const [subscription, usage, unlimited] = await Promise.all([
      this.subscription(user.id),
      this.usage(user, monthKey()),
      this.isUnlimited(user),
    ]);
    return this.describe(user, subscription, usage, unlimited);
  }

  /** Counts one action. `allowed` is false, and nothing is counted, at the limit. */
  take(user: User, kind: ActionKind): Promise<{ allowed: boolean; status: AccountStatus }> {
    return this.inLine(user.id, async () => {
      const month = monthKey();
      const [subscription, usage, unlimited] = await Promise.all([
        this.subscription(user.id),
        this.usage(user, month),
        this.isUnlimited(user),
      ]);
      if (!unlimited && !isAllowed(this.limits[planOf(subscription)], usage, kind)) {
        return { allowed: false, status: this.describe(user, subscription, usage) };
      }
      const next = await this.count(user, month, usage, kind, 1);
      return { allowed: true, status: this.describe(user, subscription, next, unlimited) };
    });
  }

  /** Gives an action back when the person got no answer for it. */
  refund(user: User, kind: ActionKind): Promise<void> {
    return this.inLine(user.id, async () => {
      const month = monthKey();
      await this.count(user, month, await this.usage(user, month), kind, -1);
    });
  }

  /** Keeps what the AI cost for one person next to their counts, so it is deleted with them. */
  spendStore(userId: string): SpendStore {
    return {
      load: async (month) => {
        const record = await this.pocketBase.find<{ micro_usd?: number }>(
          `collections/ai_usage/records/${recordId(userId, month)}`,
        );
        return record?.micro_usd ?? 0;
      },
      save: (month, microUsd) =>
        this.inLine(userId, () =>
          saveRecord(
            this.pocketBase,
            'ai_usage',
            recordId(userId, month),
            { micro_usd: microUsd },
            { user: userId, month },
          ),
        ),
    };
  }

  /** Stores what Polar reported, unless something newer is already known. */
  saveSubscription(change: SubscriptionChange): Promise<void> {
    return this.inLine(change.userId, async () => {
      const user = await this.pocketBase.find(`collections/users/records/${change.userId}`);
      if (!user) {
        // Deleting an account ends its subscription, and that is reported too.
        if (hasEnded(change.status)) return;
        console.error(`Subscription ${change.subscriptionId} belongs to a deleted account. Cancel it in Polar.`);
        return;
      }

      const record = await this.subscriptionRecord(change.userId);
      const known = this.counts(record) ? record : null;
      if (!isNews(change, known)) return;
      if (isRunning(known) && known.provider_id !== change.subscriptionId && !hasEnded(change.status)) {
        console.error(
          `One person may pay twice: ${known.provider_id} and ${change.subscriptionId}. If both are active in Polar, refund and cancel one.`,
        );
      }
      await saveRecord(
        this.pocketBase,
        'subscriptions',
        record?.id ?? recordId('subscription', change.userId),
        {
          paid_until: change.paidUntil.toISOString(),
          provider: this.provider,
          provider_id: change.subscriptionId,
          status: change.status,
          subscribed_at: change.createdAt.toISOString(),
          event_at: change.at.toISOString(),
        },
        { user: change.userId },
      );
    });
  }

  /** Removes the person with their plan and counts. Cancel a running subscription first. */
  deleteUser(user: User): Promise<void> {
    return this.inLine(user.id, () =>
      this.pocketBase.request<void>('DELETE', `collections/users/records/${user.id}`),
    );
  }

  async subscription(userId: string): Promise<Subscription | null> {
    const record = await this.subscriptionRecord(userId);
    return this.counts(record) ? record : null;
  }

  /** Anyone can buy with a test card in the sandbox, so that ends when real sales begin. */
  private counts(record: Subscription | null): boolean {
    return record?.provider !== 'polar-sandbox' || this.provider === 'polar-sandbox';
  }

  private async subscriptionRecord(userId: string): Promise<Subscription | null> {
    const query = new URLSearchParams({
      filter: `user = "${userId.replace(/[^a-zA-Z0-9_-]/g, '')}"`,
      perPage: '1',
      skipTotal: '1',
    });
    const { items } = await this.pocketBase.request<{ items: Subscription[] }>(
      'GET',
      `collections/subscriptions/records?${query}`,
    );
    return items[0] ?? null;
  }

  private describe(
    user: User,
    subscription: Subscription | null,
    used: Usage,
    unlimited = false,
  ): AccountStatus {
    if (unlimited) {
      const status: AccountStatus = {
        email: user.email,
        plan: 'paid',
        used,
        limits: {},
        resetsAt: nextMonth(),
        unlimited: true,
      };
      // An existing subscription can still be managed or cancelled.
      if (this.provider && isRunning(subscription)) status.billing = 'manage';
      return status;
    }
    const plan = planOf(subscription);
    const status: AccountStatus = {
      email: user.email,
      plan,
      used,
      limits: this.limits[plan],
      resetsAt: nextMonth(),
    };
    if (this.provider && isRunning(subscription)) status.billing = 'manage';
    else if (this.provider && plan === 'free') {
      status.billing = 'buy';
      status.paidActions = this.paidActions;
    }
    return status;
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
