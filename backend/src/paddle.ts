import { createHmac, timingSafeEqual } from 'node:crypto';

const REQUEST_TIMEOUT_MS = 10_000;
// Paddle suggests 5 seconds. This leaves room for a clock that is a little off.
const SIGNATURE_MAX_AGE_MS = 60_000;
// A renewal is charged when the period ends, and Paddle reports it a little later.
const RENEWAL_GRACE_MS = 2 * 86_400_000;

export interface PaddleSettings {
  apiKey: string;
  apiBase: string;
  webhookSecret: string;
  /** The one price on sale. */
  priceId: string;
}

/** What one message from Paddle means for one person's plan. */
export interface SubscriptionChange {
  userId: string;
  subscriptionId: string;
  customerId: string;
  status: string;
  paidUntil: Date;
  /** When it happened. Messages can arrive late and out of order. */
  at: Date;
}

interface SubscriptionEvent {
  event_type?: string;
  occurred_at?: string;
  data?: {
    id?: string;
    status?: string;
    customer_id?: string;
    custom_data?: { user_id?: unknown } | null;
    current_billing_period?: { starts_at: string; ends_at: string } | null;
    scheduled_change?: { action: string; effective_at: string } | null;
    items?: Array<{ price?: { id?: string } }>;
  };
}

export class PaddleError extends Error {
  constructor(
    /** 0 when Paddle could not be reached at all. */
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'PaddleError';
  }
}

/** Sells the paid plan. https://developer.paddle.com */
export class Paddle {
  constructor(private readonly settings: PaddleSettings) {}

  /** Address of a page where this person can pay. `pageUrl` must load Paddle.js. */
  async createCheckout(userId: string, pageUrl: string): Promise<string> {
    const { checkout } = await this.request<{ checkout?: { url?: string | null } | null }>(
      'POST',
      'transactions',
      {
        items: [{ price_id: this.settings.priceId, quantity: 1 }],
        // Paddle copies this to the subscription, which is how its messages name the person.
        custom_data: { user_id: userId },
        checkout: { url: pageUrl },
      },
    );
    if (!checkout?.url) throw new PaddleError(0, 'Paddle returned no checkout address.');
    return checkout.url;
  }

  /** Address of Paddle's own page for invoices, cards and cancelling. It works for a short time. */
  async createPortalSession(customerId: string, subscriptionId: string): Promise<string> {
    const { urls } = await this.request<{ urls: { general: { overview: string } } }>(
      'POST',
      `customers/${customerId}/portal-sessions`,
      { subscription_ids: [subscriptionId] },
    );
    return urls.general.overview;
  }

  async cancelNow(subscriptionId: string): Promise<void> {
    try {
      await this.request('POST', `subscriptions/${subscriptionId}/cancel`, {
        effective_from: 'immediately',
      });
    } catch (error) {
      const { status } = await this.request<{ status: string }>(
        'GET',
        `subscriptions/${subscriptionId}`,
      ).catch(() => ({ status: '' }));
      if (status !== 'canceled') throw error;
    }
  }

  isSigned(rawBody: string, header: string, now = Date.now()): boolean {
    const parts = header.split(';').map((part) => part.split('=') as [string, string?]);
    const timestamp = parts.find(([name]) => name === 'ts')?.[1] ?? '';
    if (!/^\d+$/.test(timestamp)) return false;
    if (Math.abs(now - Number(timestamp) * 1_000) > SIGNATURE_MAX_AGE_MS) return false;

    const expected = createHmac('sha256', this.settings.webhookSecret)
      .update(`${timestamp}:${rawBody}`)
      .digest();
    // While a secret is being replaced, Paddle sends one signature for each.
    return parts.some(([name, value]) => {
      const given = name === 'h1' && value ? Buffer.from(value, 'hex') : null;
      return given?.length === expected.length && timingSafeEqual(given, expected);
    });
  }

  /** Null for messages that change nobody's plan here. */
  readChange(rawBody: string): SubscriptionChange | null {
    const event = JSON.parse(rawBody) as SubscriptionEvent;
    const { data, occurred_at: occurredAt } = event;
    if (!event.event_type?.startsWith('subscription.') || !data?.id || !occurredAt) return null;

    const userId = data.custom_data?.user_id;
    if (typeof userId !== 'string' || !/^[a-z0-9]{15}$/.test(userId)) return null;
    // Anyone can open a checkout with the public token, so the product must match too.
    if (!data.items?.some((item) => item.price?.id === this.settings.priceId)) return null;

    return {
      userId,
      subscriptionId: data.id,
      customerId: data.customer_id ?? '',
      status: data.status ?? '',
      paidUntil: paidUntil(data, new Date(occurredAt)),
      at: new Date(occurredAt),
    };
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${this.settings.apiBase}/${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.settings.apiKey}`,
          'Content-Type': 'application/json',
          'Paddle-Version': '1',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = await response.text();
    } catch (error) {
      throw new PaddleError(0, error instanceof Error ? error.message : 'unreachable');
    }
    if (!response.ok) throw new PaddleError(response.status, text.slice(0, 500));
    return (JSON.parse(text) as { data: T }).data;
  }
}

function paidUntil(data: NonNullable<SubscriptionEvent['data']>, now: Date): Date {
  const period = data.current_billing_period;
  switch (data.status) {
    case 'active':
    case 'trialing': {
      const ending = data.scheduled_change;
      if (ending && ending.action !== 'resume') return new Date(ending.effective_at);
      return period ? new Date(Date.parse(period.ends_at) + RENEWAL_GRACE_MS) : now;
    }
    case 'past_due':
      // The new period has begun, but it has not been paid for.
      return period ? new Date(Date.parse(period.starts_at) + RENEWAL_GRACE_MS) : now;
    default:
      return now;
  }
}
