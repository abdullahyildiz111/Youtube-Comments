import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { missingKeyMessage, missingPolarSettings, readConfig } from './config.js';
import { loadLocalEnv } from './env.js';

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
      console.log(
        `Paid plan, per person and month: ${config.paidMonthlyActions} actions, ${config.paidMonthlyAiUsd} US dollars of AI`,
      );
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
    } else if (missing.length === 0 && config.polarEnvironment === 'sandbox') {
      console.warn('Polar runs in its sandbox: anyone can get the paid plan with a test card.');
    }
    if (!config.sellerName || !config.supportEmail) {
      console.warn('The website is off: SELLER_NAME and SUPPORT_EMAIL are both needed.');
    }
  },
);
