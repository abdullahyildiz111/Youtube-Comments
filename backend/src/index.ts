import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { missingKeyMessage, missingPolarSettings, plansForSale, readConfig } from './config.js';
import { loadLocalEnv } from './env.js';
import { PLANS, SOLD_PLANS, type PlanId } from './plans.js';

loadLocalEnv();

const config = readConfig(process.env);
const orNone = (limit: number) => (limit === Infinity ? 'unlimited' : String(limit));

serve(
  {
    fetch: createApp(config).fetch,
    port: Number(process.env.PORT) || 3000,
    hostname: '0.0.0.0',
  },
  (info) => {
    console.log(
      `Summary API listening on http://localhost:${info.port}, using ${config.aiModel}`,
    );
    // A limit with a typo in it counts as missing, and this is where that shows.
    console.log(
      `AI limits for the whole service: ${orNone(config.dailyAiCallLimit)} calls a day, ${orNone(config.monthlyAiBudgetUsd)} US dollars a month`,
    );
    if (config.pocketBaseUrl) {
      const caps = Object.entries(config.planAiUsd) as Array<[PlanId, number]>;
      console.log(
        `AI cost caps per person and month, in US dollars: ${caps.map(([plan, cap]) => `${plan} ${cap}`).join(', ')}`,
      );
      for (const [plan, cap] of caps) {
        const { price } = PLANS[plan];
        if (price > 0 && cap >= price) {
          console.warn(`One person on the plan ${plan} may cost more than the ${price} dollars they pay.`);
        }
      }
    }
    for (const name of ['PAID_MONTHLY_ACTIONS', 'PAID_MONTHLY_AI_USD']) {
      if (process.env[name]) console.warn(`${name} is no longer used. Each plan has its own limits now.`);
    }
    if (!config.aiApiKey) {
      console.warn(`${missingKeyMessage(config)} POST /summarize will return 503.`);
    }
    if (Boolean(config.pocketBaseUrl) !== Boolean(config.pocketBaseToken)) {
      console.warn('Accounts are off: POCKETBASE_URL and POCKETBASE_TOKEN are both needed.');
    }
    const missing = missingPolarSettings(config);
    if (config.polarAccessToken && missing.length > 0) {
      console.warn(`Nobody can buy a plan yet. Missing: ${missing.join(', ')}.`);
    } else if (missing.length === 0) {
      const waiting = SOLD_PLANS.filter((plan) => !plansForSale(config).includes(plan));
      if (waiting.length > 0) {
        const names = waiting.map((plan) => `POLAR_PRODUCT_${plan.toUpperCase()}`);
        console.warn(`Not for sale yet: ${waiting.join(', ')}. Missing: ${names.join(', ')}.`);
      }
      if (config.polarEnvironment === 'sandbox') {
        console.warn('Polar runs in its sandbox: anyone can get a paid plan with a test card.');
      }
    }
    if (!config.sellerName || !config.supportEmail) {
      console.warn('The website is off: SELLER_NAME and SUPPORT_EMAIL are both needed.');
    }
  },
);
