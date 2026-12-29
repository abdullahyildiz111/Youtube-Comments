import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

// The backend has its own tests: npm test --prefix backend
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    include: ['test/**/*.test.ts'],
    env: { WXT_SUMMARY_API_URL: 'http://api.test/summarize', WXT_SUMMARY_API_TOKEN: '' },
  },
});
