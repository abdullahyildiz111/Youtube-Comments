import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { loadLocalEnv } from './env.js';

loadLocalEnv();

const config = readConfig(process.env);

serve(
  {
    fetch: createApp(config).fetch,
    port: Number(process.env.PORT) || 3000,
    hostname: '0.0.0.0',
  },
  (info) => {
    console.log(`Summary API listening on http://localhost:${info.port}`);
    if (!config.geminiApiKey) {
      console.warn('GEMINI_API_KEY is missing. POST /summarize will return 503.');
    }
    if (Boolean(config.pocketBaseUrl) !== Boolean(config.pocketBaseToken)) {
      console.warn('Accounts are off: POCKETBASE_URL and POCKETBASE_TOKEN are both needed.');
    }
  },
);
