import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isRunning, subscribedPlan, type Accounts, type User } from './accounts.js';
import { CHECKOUT } from './checkout-texts.js';
import { plansForSale, type AppConfig } from './config.js';
import { PLANS, isSoldPlan, type PlanId, type SoldPlan } from './plans.js';
import { PolarError, isUpgrade, type Polar } from './polar.js';
import { escapeHtml, planCards, type Site, type Values, type Write } from './site.js';

const LINK_LASTS_MS = 60 * 60_000;

/**
 * The website has no sign-in of its own. The extension, where people are signed in,
 * opens this page with a ticket that says for an hour whose plan it is about. All it
 * can do is choose a plan for that account.
 */
export class CheckoutLinks {
  constructor(
    private readonly siteUrl: string,
    private readonly secret: string,
  ) {}

  make(userId: string, plan?: SoldPlan, now = Date.now()): string {
    const content = `${userId}.${(now + LINK_LASTS_MS).toString(36)}`;
    const query = new URLSearchParams({ ticket: `${content}.${this.sign(content)}` });
    if (plan) query.set('plan', plan);
    return `${this.siteUrl}/checkout?${query}`;
  }

  /** The ID of the account, or null if the ticket is not valid any more. */
  read(ticket: string, now = Date.now()): string | null {
    const [userId, until, signature, ...rest] = ticket.split('.');
    if (!this.secret || !userId || !until || !signature || rest.length > 0) return null;
    const given = Buffer.from(signature);
    const expected = Buffer.from(this.sign(`${userId}.${until}`));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    return Number.parseInt(until, 36) > now ? userId : null;
  }

  private sign(content: string): string {
    return createHmac('sha256', this.secret).update(`checkout:${content}`).digest('base64url');
  }
}

interface CheckoutOptions {
  config: AppConfig;
  accounts: Accounts | null;
  polar: Polar | null;
  links: CheckoutLinks;
  /** False if this address sends too many requests. */
  allow: (context: Context) => boolean;
}

/** What is between the header and the footer, in the language it is asked for. */
type Body = (write: Write) => string;

/** Somebody who came with a ticket, and what they have now. */
interface Visitor {
  ticket: string;
  user: User;
  /** The plan they subscribed to, or free. */
  current: PlanId;
  /** Set while Polar may still charge for it. */
  subscriptionId?: string;
  /** What Polar calls its state. Only an active one can change. */
  status?: string;
}

/** Where people choose a plan, and change it later. It works without any script. */
export function addCheckout(
  app: Hono,
  site: Site,
  { config, accounts, polar, links, allow }: CheckoutOptions,
): void {
  const forSale = plansForSale(config);

  const show = (context: Context, body: Body, status: 200 | 400 | 402 | 409 | 429 | 502 = 200) =>
    site.show(context, '/checkout', {
      body: body(site.writer(context)),
      status,
      headers: {
        // The address has the ticket in it.
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
      // Browsers also check where a form is redirected to.
      formAction: "'self' https://polar.sh https://*.polar.sh",
    });

  const message =
    (title: string, text: string | string[], values: Values = {}): Body =>
    (write) =>
      `<section class="legal checkout"><h1>${write(title, values)}</h1>${[text]
        .flat()
        .map((paragraph) => `<p>${write(paragraph, values)}</p>`)
        .join('')}</section>`;

  const form = (action: string, visitor: Visitor, label: string, fields: Record<string, string>) => {
    const inputs = Object.entries({ ticket: visitor.ticket, ...fields }).map(
      ([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}" />`,
    );
    return `<form method="post" action="${action}">${inputs.join('')}<button class="button" type="submit">${label}</button></form>`;
  };
  const manageButton = (write: Write, visitor: Visitor) =>
    form('/checkout/manage', visitor, write(CHECKOUT.manage), {});

  const signInFirst = (plan?: SoldPlan) =>
    message(
      CHECKOUT.signInTitle,
      [
        plan ? CHECKOUT.signInForPlan : CHECKOUT.signInForAnyPlan,
        CHECKOUT.signInSteps,
        CHECKOUT.comparePlans,
      ],
      plan && { plan: PLANS[plan].name },
    );

  const expired = message(CHECKOUT.expiredTitle, CHECKOUT.expired);

  const choose =
    (visitor: Visitor): Body =>
    (write) => {
      const { current, subscriptionId, user, ticket } = visitor;
      const note = (text: string) => `<p class="current">${write(text)}</p>`;
      const cards = planCards(write, (plan) => {
        if (plan === 'free') return subscriptionId ? '' : note(CHECKOUT.yourPlan);
        if (plan === current || (plan === 'pro' && current === 'legacy')) {
          return note(CHECKOUT.yourPlan);
        }
        if (!forSale.includes(plan)) return note(CHECKOUT.notAvailable);
        const { name } = PLANS[plan];
        if (!subscriptionId) {
          return form('/checkout', visitor, write(CHECKOUT.chooseThis, { plan: name }), { plan });
        }
        const query = new URLSearchParams({ ticket, plan });
        return `<a class="button" href="/checkout?${escapeHtml(String(query))}">${write(CHECKOUT.changeToThis, { plan: name })}</a>`;
      });
      const earlier =
        current === 'legacy' ? `<p class="lead">${write(CHECKOUT.earlierPlan)}</p>` : '';
      return `<section class="pricing checkout">
      <h1>${write(subscriptionId ? CHECKOUT.changePlan : CHECKOUT.choosePlan)}</h1>
      <p class="lead">${write(CHECKOUT.forAccount, { account: user.email })}</p>${earlier}
      ${cards}
      ${subscriptionId ? `<div class="manage"><p>${write(CHECKOUT.manageHint)}</p>${manageButton(write, visitor)}</div>` : ''}
      <p class="note">${write(CHECKOUT.note)}</p>
    </section>`;
    };

  const confirm =
    (visitor: Visitor, plan: SoldPlan): Body =>
    (write) => {
      const { current, user, ticket } = visitor;
      const names = { from: PLANS[current].name, plan: PLANS[plan].name };
      const effect = isUpgrade(current, plan) ? CHECKOUT.confirmBigger : CHECKOUT.confirmSmaller;
      return `<section class="legal checkout">
      <h1>${write(CHECKOUT.confirmTitle, names)}</h1>
      <p>${write(effect, { ...names, price: `$${PLANS[plan].price}` })}</p>
      <p>${write(CHECKOUT.forAccount, { account: user.email })}</p>
      ${form('/checkout', visitor, write(CHECKOUT.changeToThis, names), { plan, confirm: 'yes' })}
      <p><a href="/checkout?${escapeHtml(String(new URLSearchParams({ ticket })))}">${write(CHECKOUT.backToPlans)}</a></p>
    </section>`;
    };

  /** The person a ticket is for, or the page that says why there is none. */
  async function visit(
    context: Context,
    ticket: string,
  ): Promise<{ visitor: Visitor; accounts: Accounts; polar: Polar } | Response> {
    if (!allow(context)) {
      return show(context, message(CHECKOUT.tooManyTitle, CHECKOUT.tooMany), 429);
    }
    if (!accounts || !polar || forSale.length === 0) {
      return show(context, message(CHECKOUT.notForSaleTitle, CHECKOUT.notForSale));
    }
    const userId = links.read(ticket);
    if (!userId) return show(context, expired, 400);
    await accounts.ready();
    const user = await accounts.find(userId);
    if (!user) return show(context, expired, 400);
    const subscription = await accounts.subscription(user.id);
    const visitor: Visitor = isRunning(subscription)
      ? {
          ticket,
          user,
          current: subscribedPlan(subscription),
          subscriptionId: subscription.provider_id,
          status: subscription.status,
        }
      : { ticket, user, current: 'free' };
    return { visitor, accounts, polar };
  }

  const unavailable = (context: Context, error: unknown) => {
    console.error('The checkout page failed', error);
    return show(context, message(CHECKOUT.failedTitle, CHECKOUT.failed), 502);
  };

  const isActive = ({ status }: Visitor) => status === 'active' || status === 'trialing';

  const withManageButton =
    (page: Body, visitor: Visitor): Body =>
    (write) =>
      page(write).replace('</section>', () => `${manageButton(write, visitor)}</section>`);

  const needsPayment = (visitor: Visitor) =>
    withManageButton(message(CHECKOUT.needsPaymentTitle, CHECKOUT.needsPayment), visitor);

  /** What people read when Polar did not change the plan. */
  function refusal(context: Context, visitor: Visitor, error: PolarError): Response | null {
    const because = (title: string, text: string, status: 402 | 409) =>
      show(context, withManageButton(message(title, text), visitor), status);
    if (error.status === 402) return because(CHECKOUT.notChargedTitle, CHECKOUT.notCharged, 402);
    if (error.status === 403) return because(CHECKOUT.endingTitle, CHECKOUT.ending, 409);
    if (error.status === 409) return because(CHECKOUT.busyTitle, CHECKOUT.busy, 409);
    return null;
  }

  app.get('/checkout', async (context) => {
    const moved = site.move(context);
    if (moved) return moved;
    const { ticket, plan } = context.req.query();
    const wanted = isSoldPlan(plan) ? plan : undefined;
    if (!ticket) return show(context, signInFirst(wanted));
    try {
      const found = await visit(context, ticket);
      if (found instanceof Response) return found;
      const { visitor } = found;
      if (visitor.subscriptionId && !isActive(visitor)) {
        return show(context, needsPayment(visitor));
      }
      return show(
        context,
        visitor.subscriptionId && wanted && canChange(visitor, wanted)
          ? confirm(visitor, wanted)
          : choose(visitor),
      );
    } catch (error) {
      return unavailable(context, error);
    }
  });

  const canChange = ({ current }: Visitor, plan: SoldPlan) =>
    forSale.includes(plan) && plan !== current && !(plan === 'pro' && current === 'legacy');

  const formField = async (context: Context): Promise<(name: string) => string> => {
    const fields = await context.req.parseBody().catch((): Record<string, unknown> => ({}));
    return (name) => (typeof fields[name] === 'string' ? fields[name] : '');
  };

  app.post('/checkout', bodyLimit({ maxSize: 10_000 }), async (context) => {
    try {
      const field = await formField(context);
      const found = await visit(context, field('ticket'));
      if (found instanceof Response) return found;
      const { visitor, polar } = found;
      const plan = field('plan');
      if (!isSoldPlan(plan) || !canChange(visitor, plan)) return show(context, choose(visitor));

      if (!visitor.subscriptionId) {
        return context.redirect(await polar.createCheckout(visitor.user, config.siteUrl, plan), 303);
      }
      if (!isActive(visitor)) return show(context, needsPayment(visitor));
      if (field('confirm') !== 'yes') return show(context, confirm(visitor, plan));
      try {
        await polar.changePlan(visitor.subscriptionId, visitor.current, plan);
      } catch (error) {
        const answer = error instanceof PolarError && refusal(context, visitor, error);
        if (!answer) throw error;
        console.error('Polar did not change a plan', error);
        return answer;
      }
      const names = { from: PLANS[visitor.current].name, plan: PLANS[plan].name };
      return show(
        context,
        isUpgrade(visitor.current, plan)
          ? message(CHECKOUT.biggerTitle, CHECKOUT.bigger, names)
          : message(CHECKOUT.smallerTitle, CHECKOUT.smaller, names),
      );
    } catch (error) {
      return unavailable(context, error);
    }
  });

  app.post('/checkout/manage', bodyLimit({ maxSize: 10_000 }), async (context) => {
    try {
      const found = await visit(context, (await formField(context))('ticket'));
      if (found instanceof Response) return found;
      const { visitor, polar } = found;
      if (!visitor.subscriptionId) return show(context, choose(visitor));
      return context.redirect(await polar.createPortalSession(visitor.user.id, config.siteUrl), 303);
    } catch (error) {
      return unavailable(context, error);
    }
  });
}
