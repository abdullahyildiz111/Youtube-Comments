import { defineConfig } from 'wxt';

/** The server has to be known when the extension is built. */
function serverHost(isDevelopment: boolean): string[] {
  const address =
    process.env.WXT_SUMMARY_API_URL?.trim() || (isDevelopment ? 'http://localhost:3000' : '');
  return address ? [`${new URL(address).origin}/*`] : [];
}

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react', '@wxt-dev/auto-icons'],
  autoIcons: {
    baseIconPath: 'assets/icon.svg',
  },
  manifest: ({ browser, mode }) => ({
    // The store name and summary, in every language: public/_locales.
    name: '__MSG_name__',
    short_name: 'Comment Summary & Search',
    description: '__MSG_description__',
    default_locale: 'en',
    permissions: ['storage', 'identity'],
    host_permissions: [
      ...serverHost(mode === 'development'),
      'https://*.youtube.com/*',
    ],
    action: {
      default_title: 'Open Comment Summary & Search',
    },
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'comment-catcher@youtubecomments.local',
              data_collection_permissions: {
                required: [
                  'browsingActivity' as const,
                  'websiteContent' as const,
                ],
              },
            },
          },
        }
      : {}),
  }),
});
