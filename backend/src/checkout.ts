import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isRunning, subscribedPlan, type Accounts, type User } from './accounts.js';
import { plansForSale, type AppConfig } from './config.js';
import { PLANS, isSoldPlan, type PlanId, type SoldPlan } from './plans.js';
import { PolarError, isUpgrade, type Polar } from './polar.js';
import { escapeHtml, planCards, type Site, type Write } from './site.js';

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
  const price = (plan: PlanId) =>
    plan === 'legacy' ? config.planPrice : `$${PLANS[plan].price}`;

  const show = (context: Context, body: string, status: 200 | 400 | 402 | 409 | 429 | 502 = 200) =>
    site.show(context, '/checkout', {
      body,
      status,
      headers: {
        // The address has the ticket in it.
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
      // Browsers also check where a form is redirected to.
      formAction: "'self' https://polar.sh https://*.polar.sh",
    });

  const message = (title: string, ...paragraphs: string[]) =>
    `<section class="legal checkout"><h1>${title}</h1>${paragraphs.map((text) => `<p>${text}</p>`).join('')}</section>`;

  const form = (action: string, visitor: Visitor, label: string, fields: Record<string, string>) => {
    const inputs = Object.entries({ ticket: visitor.ticket, ...fields }).map(
      ([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}" />`,
    );
    return `<form method="post" action="${action}">${inputs.join('')}<button class="button" type="submit">${label}</button></form>`;
  };
  const manageButton = (visitor: Visitor) =>
    form('/checkout/manage', visitor, 'Manage subscription', {});

  function signInFirst(plan?: SoldPlan): string {
    const wanted = plan ? `the ${PLANS[plan].name} plan` : 'a plan';
    return message(
      'Choose your plan in the extension',
      `A plan belongs to your account in the extension, so that is where you get ${wanted}:`,
      '1. Open the extension on a YouTube video, and click the account button.<br />2. Sign in with Google.<br />3. Click “Upgrade”. This page then opens again, for your account.',
      '<a href="/pricing">Compare the plans</a>',
    );
  }

  const expired = () =>
    message(
      'This link has expired',
      'Open the extension, click the account button, then “Upgrade” or “Change plan” to get a new one.',
    );

  function choose(write: Write, visitor: Visitor): string {
    const { current, subscriptionId, user, ticket } = visitor;
    const cards = planCards(write, (plan) => {
      if (plan === 'free') return subscriptionId ? '' : '<p class="current">Your plan</p>';
      if (plan === current || (plan === 'pro' && current === 'legacy')) {
        return '<p class="current">Your plan</p>';
      }
      if (!forSale.includes(plan)) return '<p class="current">Not available yet</p>';
      const { name } = PLANS[plan];
      if (!subscriptionId) return form('/checkout', visitor, `Choose ${name}`, { plan });
      const query = new URLSearchParams({ ticket, plan });
      return `<a class="button" href="/checkout?${escapeHtml(String(query))}">Change to ${name}</a>`;
    });
    const earlier =
      current === 'legacy'
        ? `<p class="lead">You have our earlier plan for ${escapeHtml(config.planPrice)} a month, with everything in Pro. You can keep it.</p>`
        : '';
    return `<section class="pricing checkout">
      <h1>${subscriptionId ? 'Change your plan' : 'Choose your plan'}</h1>
      <p class="lead">For ${escapeHtml(user.email)}</p>${earlier}
      ${cards}
      ${subscriptionId ? `<div class="manage"><p>Cancel, change your card or see your invoices:</p>${manageButton(visitor)}</div>` : ''}
      <p class="note">Plans renew every month until you cancel, which you can do at any time. Polar, our reseller, handles the payment, and sales tax may be added or included. See the <a href="/terms">terms</a> and the <a href="/refunds">refund policy</a>.</p>
    </section>`;
  }

  function confirm(visitor: Visitor, plan: SoldPlan): string {
    const { current, user, ticket } = visitor;
    const { name } = PLANS[plan];
    const from = PLANS[current].name;
    const effect = isUpgrade(current, plan)
      ? `${name} starts right away. Your card is charged now for the difference between the two plans until your next renewal. After that you pay ${price(plan)} a month, plus sales tax if it applies.`
      : `You keep ${from} until the end of the month you paid for. Then ${name} starts, for ${price(plan)} a month, plus sales tax if it applies. Nothing is charged now.`;
    return `<section class="legal checkout">
      <h1>Change from ${from} to ${name}?</h1>
      <p>${effect}</p>
      <p>For ${escapeHtml(user.email)}</p>
      ${form('/checkout', visitor, `Change to ${name}`, { plan, confirm: 'yes' })}
      <p><a href="/checkout?${escapeHtml(String(new URLSearchParams({ ticket })))}">Back to all plans</a></p>
    </section>`;
  }

  /** The person a ticket is for, or the page that says why there is none. */
  async function visit(
    context: Context,
    ticket: string,
  ): Promise<{ visitor: Visitor; accounts: Accounts; polar: Polar } | Response> {
    if (!allow(context)) {
      return show(context, message('Too many requests', 'Please wait a minute, then try again.'), 429);
    }
    if (!accounts || !polar || forSale.length === 0) {
      return show(context, message('Plans are not for sale yet', 'Please come back later.'));
    }
    const userId = links.read(ticket);
    if (!userId) return show(context, expired(), 400);
    await accounts.ready();
    const user = await accounts.find(userId);
    if (!user) return show(context, expired(), 400);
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
    return show(
      context,
      message('That did not work', 'Payments are unavailable right now, and nothing has changed. Please try again shortly.'),
      502,
    );
  };

  const isActive = ({ status }: Visitor) => status === 'active' || status === 'trialing';

  const withManageButton = (page: string, visitor: Visitor) =>
    page.replace('</section>', `${manageButton(visitor)}</section>`);

  const needsPayment = (visitor: Visitor) =>
    withManageButton(
      message(
        'Your subscription needs attention',
        'Its last payment did not go through, or it is paused. Sort that out first, then you can change your plan.',
      ),
      visitor,
    );

  /** What people read when Polar did not change the plan. */
  function refusal(context: Context, visitor: Visitor, error: PolarError): Response | null {
    const because = (title: string, text: string, status: 402 | 409) =>
      show(context, withManageButton(message(title, text), visitor), status);
    if (error.status === 402) {
      return because(
        'Your card was not charged',
        'The payment did not go through, so you still have the plan you had. Check your card, then try again.',
        402,
      );
    }
    if (error.status === 403) {
      return because(
        'Your subscription is set to end',
        'It was cancelled, so its plan cannot change. Resume it first, then choose the plan you want.',
        409,
      );
    }
    if (error.status === 409) {
      return because(
        'Another change is under way',
        'Please wait a minute, then look at your subscription.',
        409,
      );
    }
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
          : choose(site.writer(context), visitor),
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
      if (!isSoldPlan(plan) || !canChange(visitor, plan)) return show(context, choose(site.writer(context), visitor));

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
      const { name } = PLANS[plan];
      return show(
        context,
        isUpgrade(visitor.current, plan)
          ? message(
              `You now have ${name}`,
              'It switches on by itself, usually within a minute. You can close this page and open the extension again. Polar emails you the receipt.',
            )
          : message(
              `${name} starts with your next month`,
              `You keep ${PLANS[visitor.current].name} until the end of the month you paid for. You can close this page.`,
            ),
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
      if (!visitor.subscriptionId) return show(context, choose(site.writer(context), visitor));
      return context.redirect(await polar.createPortalSession(visitor.user.id, config.siteUrl), 303);
    } catch (error) {
      return unavailable(context, error);
    }
  });
}
