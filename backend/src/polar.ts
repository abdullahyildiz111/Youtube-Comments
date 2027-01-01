import { createHmac, timingSafeEqual } from 'node:crypto';
import { PLANS, type PlanId, type SoldPlan } from './plans.js';

// Polar removes this version in April 2027. The next one, 2027-01, has everything used
// here too. The webhook endpoint in Polar has its own version, which should be the same.
const API_VERSION = '2026-10';
const REQUEST_TIMEOUT_MS = 10_000;
// The same as in Polar's own SDK.
const SIGNATURE_MAX_AGE_MS = 5 * 60_000;
// A renewal is charged when the period ends. If that fails, Polar tries again two
// days later, so three days do not interrupt the plan of someone whose card then works.
const RENEWAL_GRACE_MS = 3 * 86_400_000;

const ENDED = ['canceled', 'incomplete_expired', 'unpaid'];

/** Test purchases have their own name, so they never count as real ones. */
export type Provider = 'polar' | 'polar-sandbox';

export interface PolarSettings {
  accessToken: string;
  apiBase: string;
  webhookSecret: string;
  /** The product of each plan. Empty for a plan without one. */
  products: Record<PaidPlan, string>;
}

/** The plans that come with a subscription. */
export type PaidPlan = Exclude<PlanId, 'free'>;

/** What one message from Polar means for one person's plan. */
export interface SubscriptionChange {
  userId: string;
  subscriptionId: string;
  plan: PaidPlan;
  status: string;
  paidUntil: Date;
  /** When the subscription was made. A later one replaces an earlier one. */
  createdAt: Date;
  /** When it happened. Messages can arrive late, twice and out of order. */
  at: Date;
}

interface SubscriptionEvent {
  type?: string;
  timestamp?: string;
  data?: {
    id: string;
    status: string;
    created_at: string;
    product_id: string;
    current_period_start: string;
    current_period_end: string;
    cancel_at_period_end: boolean;
    pause_at_period_end: boolean;
    ends_at: string | null;
    past_due_at?: string | null;
    /** A change of the plan that waits for the next month. */
    pending_update?: { applies_at?: string; product_id?: string | null } | null;
    metadata?: { user_id?: unknown };
    customer?: { external_id?: string | null };
  };
}

interface Customer {
  id: string;
  external_id?: string | null;
}

export class PolarError extends Error {
  constructor(
    /** 0 when Polar could not be reached at all. */
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'PolarError';
  }
}

/** Whether going from one plan to the other costs more. */
export function isUpgrade(from: PlanId, to: PlanId): boolean {
  return PLANS[to].price > PLANS[from].price;
}

/** Whether a subscription with this status is over for good. */
export function hasEnded(status: string | undefined): boolean {
  return ENDED.includes(status ?? '');
}

/** Sells the plans. https://polar.sh/docs */
export class Polar {
  constructor(private readonly settings: PolarSettings) {}

  /** Address of the page at Polar where this person can pay. It works for a day. */
  async createCheckout(
    user: { id: string; email: string },
    siteUrl: string,
    plan: SoldPlan,
  ): Promise<string> {
    await this.ensureCustomer(user);
    const { url } = await this.request<{ url: string }>('POST', 'checkouts/', {
      products: [this.settings.products[plan]],
      external_customer_id: user.id,
      // Polar copies this to the subscription, where it outlives the customer.
      metadata: { user_id: user.id },
      success_url: `${siteUrl}/thank-you`,
      return_url: siteUrl,
    });
    return url;
  }

  /** Address of Polar's own page for invoices, cards and cancelling. It works for an hour. */
  async createPortalSession(userId: string, returnUrl: string): Promise<string> {
    const session = await this.request<{ customer_portal_url: string }>(
      'POST',
      'customer-sessions/',
      { external_customer_id: userId, return_url: returnUrl },
    );
    return session.customer_portal_url;
  }

  /**
   * Moves a subscription to another plan. A bigger one starts now, and the card is
   * charged the difference for the rest of the month: if that fails, nothing changes.
   * A smaller one waits for the next month, because this one is already paid for.
   * What Polar reports afterwards is what changes the plan here.
   */
  async changePlan(subscriptionId: string, from: PlanId, to: SoldPlan): Promise<void> {
    await this.request('PATCH', `subscriptions/${subscriptionId}`, {
      product_id: this.settings.products[to],
      proration_behavior: isUpgrade(from, to) ? 'invoice' : 'next_period',
    });
  }

  /** Ends a subscription at once, not at the end of the month. */
  async revoke(subscriptionId: string): Promise<void> {
    try {
      await this.request('DELETE', `subscriptions/${subscriptionId}`);
    } catch (error) {
      const { status } = await this.request<{ status: string }>(
        'GET',
        `subscriptions/${subscriptionId}`,
      ).catch(() => ({ status: '' }));
      if (!hasEnded(status)) throw error;
    }
  }

  /** Removes a person's name and email address. Polar keeps their past orders. */
  async deleteCustomer(userId: string): Promise<void> {
    try {
      await this.request('DELETE', `customers/external/${userId}?anonymize=true`);
    } catch (error) {
      // Most people never went to the checkout.
      if (!(error instanceof PolarError) || error.status !== 404) throw error;
    }
  }

  /** https://github.com/standard-webhooks/standard-webhooks */
  isSigned(
    rawBody: string,
    { id, timestamp, signature }: { id: string; timestamp: string; signature: string },
    now = Date.now(),
  ): boolean {
    const { webhookSecret } = this.settings;
    if (!webhookSecret || !id || !/^\d+$/.test(timestamp)) return false;
    if (Math.abs(now - Number(timestamp) * 1_000) > SIGNATURE_MAX_AGE_MS) return false;

    const expected = signingKeys(webhookSecret).map((key) =>
      createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest(),
    );
    return signature.split(' ').some((part) => {
      const [version, value] = part.split(',');
      if (version !== 'v1' || !value) return false;
      const given = Buffer.from(value, 'base64');
      return expected.some((own) => own.length === given.length && timingSafeEqual(own, given));
    });
  }

  /** Null for messages that change nobody's plan here. */
  readChange(rawBody: string): SubscriptionChange | null {
    const { type, timestamp, data } = JSON.parse(rawBody) as SubscriptionEvent;
    if (!type?.startsWith('subscription.') || !timestamp || !data) return null;
    const at = new Date(timestamp);
    // The same Polar account can sell other things.
    const plan = this.planOf(currentProduct(data, at));
    if (!plan) return null;
    // Nothing has been paid yet.
    if (data.status === 'incomplete') return null;

    const userId = data.metadata?.user_id ?? data.customer?.external_id;
    if (typeof userId !== 'string' || !/^[a-z0-9]{15}$/.test(userId)) return null;

    return {
      userId,
      subscriptionId: data.id,
      plan,
      status: data.status,
      paidUntil: paidUntil(data, at),
      createdAt: new Date(data.created_at),
      at,
    };
  }

  private planOf(productId: string): PaidPlan | undefined {
    const plans = Object.keys(this.settings.products) as PaidPlan[];
    return plans.find((plan) => productId && this.settings.products[plan] === productId);
  }

  /**
   * Polar gives a purchase to whoever already has the email address typed in at the
   * checkout. A customer made beforehand fixes the address, so nobody can end up in
   * the billing of somebody else.
   */
  private async ensureCustomer({ id, email }: { id: string; email: string }): Promise<void> {
    try {
      await this.request('GET', `customers/external/${id}`);
      return;
    } catch (error) {
      if (!(error instanceof PolarError) || error.status !== 404) throw error;
    }
    try {
      await this.request('POST', 'customers/', { external_id: id, email });
    } catch (error) {
      if (!(error instanceof PolarError) || error.status !== 422) throw error;
      const { items } = await this.request<{ items: Customer[] }>(
        'GET',
        `customers/?email=${encodeURIComponent(email)}`,
      );
      const customer = items[0];
      if (!customer) throw error;
      // The button was pressed twice.
      if (customer.external_id === id) return;
      if (customer.external_id) {
        throw new PolarError(
          422,
          `Customer ${customer.id} has the email address of user ${id}, but belongs to another account.`,
        );
      }
      // Google has confirmed the address, so this is the same person.
      await this.request('PATCH', `customers/${customer.id}`, { external_id: id });
    }
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${this.settings.apiBase}/v1/${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.settings.accessToken}`,
          'Polar-Version': API_VERSION,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = await response.text();
    } catch (error) {
      throw new PolarError(0, error instanceof Error ? error.message : 'unreachable');
    }
    if (!response.ok) {
      // Without the search, which can contain an email address.
      throw new PolarError(response.status, `${method} ${path.split('?')[0]}: ${text.slice(0, 500)}`);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }
}

/**
 * Secrets made since September 2026 follow the standard: what comes after "whsec_" is
 * the key in Base64. Before that, the whole text was the key. Polar's SDK tries both too.
 */
function signingKeys(secret: string): Buffer[] {
  const encoded = secret.replace(/^whsec_/, '');
  const keys = [Buffer.from(secret)];
  if (/^[A-Za-z0-9+/]{16,}={0,2}$/.test(encoded)) keys.push(Buffer.from(encoded, 'base64'));
  return keys;
}

/** Polar does not say whether the news of a new month already names the plan that starts with it. */
function currentProduct(
  { product_id, pending_update: pending }: NonNullable<SubscriptionEvent['data']>,
  at: Date,
): string {
  const applies = Date.parse(pending?.applies_at ?? '') <= at.getTime();
  return (applies && pending?.product_id) || product_id;
}

function paidUntil(data: NonNullable<SubscriptionEvent['data']>, at: Date): Date {
  const afterGrace = (moment: string) => new Date(Date.parse(moment) + RENEWAL_GRACE_MS);
  switch (data.status) {
    case 'active':
    case 'trialing':
      if (data.cancel_at_period_end) return new Date(data.ends_at ?? data.current_period_end);
      if (data.pause_at_period_end) return new Date(data.current_period_end);
      return afterGrace(data.current_period_end);
    case 'past_due':
      // The new period has begun, but it has not been paid for.
      return afterGrace(data.past_due_at ?? data.current_period_start);
    default:
      return at;
  }
}
