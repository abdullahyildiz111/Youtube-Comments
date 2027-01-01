import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AppConfig } from '../src/config.js';

type Row = Record<string, any>;

abstract class FakeServer {
  url = '';
  private readonly server: Server = createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const reply = (status: number, value?: unknown) => {
      response.statusCode = status;
      response.setHeader('Content-Type', 'application/json');
      response.end(value === undefined ? '' : JSON.stringify(value));
    };
    this.answer(request, raw ? JSON.parse(raw) : {}, reply);
  });

  protected abstract answer(
    request: IncomingMessage,
    body: Row,
    reply: (status: number, value?: unknown) => void,
  ): void;

  async listen(): Promise<void> {
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  close(): void {
    this.server.close();
  }
}

interface FakeUser {
  id: string;
  collectionId: string;
  email: string;
  verified: boolean;
}

const names: Record<string, string[]> = {
  subscriptions: ['user', 'paid_until', 'provider', 'provider_id', 'plan', 'status', 'subscribed_at', 'event_at'],
  ai_usage: ['user', 'month', 'videos', 'micro_usd'],
  ai_spend: ['month', 'micro_usd'],
};

/** The parts of PocketBase the API uses, in memory. The token of a user is their ID. */
export class FakePocketBase extends FakeServer {
  users = new Map<string, FakeUser>();
  links: Array<{ recordRef: string; collectionRef: string; provider: string; providerId: string }> = [];
  failLinks = false;
  failRecords = false;
  private data = new Map<string, Map<string, Row>>();

  table(name: string): Map<string, Row> {
    if (!this.data.has(name)) this.data.set(name, new Map());
    return this.data.get(name)!;
  }

  add(id: string, email: string, verified = true, provider: string | null = 'google'): FakeUser {
    const user = { id, collectionId: 'users', email, verified };
    this.users.set(id, user);
    if (provider) {
      this.links.push({ recordRef: id, collectionRef: 'users', provider, providerId: `google-${id}` });
    }
    return user;
  }

  reset(): void {
    this.users = new Map();
    this.links = [];
    this.data = new Map();
    this.failLinks = false;
    this.failRecords = false;
  }

  protected answer(
    request: IncomingMessage,
    body: Row,
    reply: (status: number, value?: unknown) => void,
  ): void {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname.replace(/^\/api\//, '');

    if (path === 'collections/users') {
      return reply(200, {
        id: 'users',
        createRule: '@request.context = "oauth2"',
        listRule: null,
        viewRule: null,
        updateRule: null,
        deleteRule: null,
        passwordAuth: { enabled: false },
        authAlert: { enabled: false },
      });
    }
    if (path === 'settings') return reply(200, { backups: { cron: '0 3 * * *' } });
    if (path === 'collections/users/auth-refresh') {
      const user = this.users.get(request.headers.authorization ?? '');
      return user ? reply(200, { token: user.id, record: user }) : reply(401, {});
    }
    if (path === 'collections/users/auth-with-oauth2') {
      const user = this.users.get(body.code);
      return user ? reply(200, { token: user.id, record: user }) : reply(400, {});
    }
    if (path === 'collections/_externalAuths/records') {
      return this.failLinks ? reply(500, {}) : reply(200, { items: this.links });
    }

    const collection = /^collections\/([^/]+)$/.exec(path);
    if (collection) {
      // Every field is already there in this database.
      const fields = [...(names[collection[1]!] ?? []), 'created', 'updated'];
      return reply(200, { fields: fields.map((name) => ({ name })) });
    }

    const records = /^collections\/([^/]+)\/records(?:\/([^/]+))?$/.exec(path);
    if (!records) return reply(404, {});
    const [, name = '', id] = records;
    if (this.failRecords) return reply(500, {});
    if (name === 'users' && id) {
      const user = this.users.get(id);
      if (request.method === 'DELETE') {
        this.users.delete(id);
        for (const table of this.data.values()) {
          for (const [key, row] of table) if (row.user === id) table.delete(key);
        }
        return reply(204);
      }
      return user ? reply(200, user) : reply(404, {});
    }
    const rows = this.table(name);
    if (request.method === 'GET' && !id) {
      const who = /user = "([^"]*)"/.exec(url.searchParams.get('filter') ?? '')?.[1];
      return reply(200, { items: [...rows.values()].filter((row) => !who || row.user === who) });
    }
    if (request.method === 'POST') {
      // Like the unique index of the real one.
      if (name === 'subscriptions' && [...rows.values()].some((row) => row.user === body.user)) {
        return reply(400, {});
      }
      rows.set(body.id, { ...body });
      return reply(200, body);
    }
    if (id && rows.has(id)) {
      if (request.method === 'PATCH') Object.assign(rows.get(id)!, body);
      return reply(200, rows.get(id));
    }
    return reply(404, {});
  }
}

export const DAY = 86_400_000;
/** The product of the one plan that was sold before there were several. */
export const PRODUCT = '7b1e0f4c-52a7-4d0e-9d54-0f9f7d3b7a11';
export const PRODUCTS = {
  starter: '11111111-52a7-4d0e-9d54-0f9f7d3b7a11',
  pro: '22222222-52a7-4d0e-9d54-0f9f7d3b7a11',
  unlimited: '33333333-52a7-4d0e-9d54-0f9f7d3b7a11',
  legacy: PRODUCT,
};
// Any 24 bytes. Polar shows secrets in this form.
const SECRET = `whsec_${Buffer.from('a secret only for the tests').toString('base64')}`;

/** The parts of Polar the API uses, answering as its documentation says. */
export class FakePolar extends FakeServer {
  calls: Array<{ call: string; body: Row }> = [];
  customers: Array<{ id: string; email: string; external_id: string | null }> = [];
  /** Status of each subscription, by its ID. */
  subscriptions = new Map<string, string>();
  /** Calls that answer 500, such as "DELETE /v1/subscriptions". */
  failing: string[] = [];
  /** What changing a plan answers instead of working, such as 402 for a refused card. */
  refusesChange = 0;

  /** Settings that make the API sell through this. */
  get settings(): Partial<AppConfig> {
    return {
      siteUrl: 'https://shop.example',
      sellerName: 'Seller',
      supportEmail: 'help@shop.example',
      polarEnvironment: 'production',
      polarAccessToken: 'polar_oat_test',
      polarApiBase: this.url,
      polarWebhookSecret: SECRET,
      polarProducts: PRODUCTS,
    };
  }

  reset(): void {
    this.calls = [];
    this.customers = [];
    this.subscriptions = new Map();
    this.failing = [];
    this.refusesChange = 0;
  }

  /** What was called, without what was sent. */
  get log(): string[] {
    return this.calls.map(({ call }) => call);
  }

  protected answer(
    request: IncomingMessage,
    body: Row,
    reply: (status: number, value?: unknown) => void,
  ): void {
    const call = `${request.method} ${request.url}`;
    this.calls.push({ call, body });
    if (this.failing.some((start) => call.startsWith(start))) return reply(500, {});
    if (request.headers.authorization !== 'Bearer polar_oat_test') return reply(401, {});
    if (request.headers['polar-version'] !== '2026-10') return reply(404, {});

    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname.replace('/v1/', '');
    const invalid = (field: string) =>
      reply(422, { detail: [{ loc: ['body', field], msg: 'Already used or unknown.', type: 'value_error' }] });

    if (path === 'customers/') {
      if (request.method === 'GET') {
        const items = this.customers.filter(({ email }) => email === url.searchParams.get('email'));
        return reply(200, { items, pagination: { total_count: items.length, max_page: 1 } });
      }
      const taken = this.customers.find(
        ({ email, external_id }) => email === body.email || external_id === body.external_id,
      );
      if (taken) return invalid(taken.email === body.email ? 'email' : 'external_id');
      const customer = { id: randomUUID(), email: body.email, external_id: body.external_id };
      this.customers.push(customer);
      return reply(201, customer);
    }
    if (path.startsWith('customers/external/')) {
      const customer = this.customers.find(
        ({ external_id }) => external_id === path.slice('customers/external/'.length),
      );
      if (!customer) return reply(404, { error: 'ResourceNotFound', detail: 'Not found' });
      if (request.method !== 'DELETE') return reply(200, customer);
      this.customers = this.customers.filter((other) => other !== customer);
      return reply(204);
    }
    if (path.startsWith('customers/')) {
      const customer = this.customers.find(({ id }) => id === path.slice('customers/'.length));
      if (!customer) return reply(404, {});
      if (customer.external_id) return invalid('external_id');
      Object.assign(customer, body);
      return reply(200, customer);
    }
    if (path === 'checkouts/') {
      return reply(201, { id: randomUUID(), url: 'https://polar.sh/checkout/polar_c_test' });
    }
    if (path === 'customer-sessions/') {
      if (!this.customers.some(({ external_id }) => external_id === body.external_customer_id)) {
        return invalid('external_customer_id');
      }
      return reply(201, { customer_portal_url: 'https://polar.sh/seller/portal?customer_session_token=x' });
    }
    if (path.startsWith('subscriptions/')) {
      const id = path.slice('subscriptions/'.length);
      const status = this.subscriptions.get(id);
      if (!status) return reply(404, {});
      if (request.method === 'DELETE') {
        if (status === 'canceled') return reply(403, { error: 'AlreadyCanceledSubscription' });
        this.subscriptions.set(id, 'canceled');
      }
      if (request.method === 'PATCH' && this.refusesChange) return reply(this.refusesChange, {});
      return reply(200, { id, status: this.subscriptions.get(id) });
    }
    return reply(404, {});
  }
}

export interface News {
  /** Minutes after the start of the story, which began an hour ago. */
  minute?: number;
  type?: string;
  status?: string;
  id?: string;
  /** Minute in which the subscription was made. */
  created?: number;
  user?: string;
  data?: Row;
}

// Fixed, so the same news always makes the same message.
const NOW = Date.now();
export const fromNow = (milliseconds: number) => new Date(NOW + milliseconds).toISOString();
export const minute = (count: number) => fromNow((count - 60) * 60_000);

/** A message from Polar about a subscription, with the fields the API could read. */
export function subscriptionEvent(news: News): Row {
  const { minute: at = 0, status = 'active', id = 'first', created = 0, user = '' } = news;
  return {
    type: news.type ?? 'subscription.updated',
    timestamp: minute(at),
    api_version: '2026-10',
    data: {
      id,
      status,
      created_at: minute(created),
      modified_at: minute(at),
      amount: 799,
      currency: 'usd',
      recurring_interval: 'month',
      current_period_start: minute(created),
      current_period_end: fromNow(30 * DAY),
      cancel_at_period_end: false,
      canceled_at: null,
      ends_at: null,
      ended_at: null,
      pause_at_period_end: false,
      product_id: PRODUCT,
      customer_id: 'b2c0a0b5-0000-4000-8000-000000000000',
      metadata: { user_id: user },
      customer: { external_id: user },
      ...news.data,
    },
  };
}

/** The headers Polar sends with a message, made as the Standard Webhooks specification says. */
export function sign(
  body: string,
  { id = randomUUID(), at = Date.now(), secret = SECRET }: { id?: string; at?: number; secret?: string } = {},
): Record<string, string> {
  const timestamp = String(Math.floor(at / 1_000));
  const key = Buffer.from(secret.replace('whsec_', ''), 'base64');
  const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  return { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signature}` };
}
