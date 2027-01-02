import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineConfig } from 'wxt';
import { resolveServerUrl } from './lib/server-url';

/** The server has to be known when the extension is built. Stops the build if it is not. */
const serverUrl = (mode: string) => resolveServerUrl(process.env.WXT_SUMMARY_API_URL, mode);

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react', '@wxt-dev/auto-icons'],
  autoIcons: {
    baseIconPath: 'assets/icon.svg',
  },
  hooks: {
    // WXT uses the title of the popup page as the tooltip, and that one is not translated.
    'build:manifestGenerated': (_, manifest) => {
      const action = manifest.action ?? manifest.browser_action;
      if (action) action.default_title = '__MSG_actionTitle__';
    },
    // Version 1.1.0 reached the stores without a server. Look at what was really built.
    'build:done': async ({ config }, { manifest }) => {
      if (config.command !== 'build') return;
      const address = serverUrl(config.mode);
      const access = [...(manifest.permissions ?? []), ...(manifest.host_permissions ?? [])];
      const script = await readFile(join(config.outDir, 'background.js'), 'utf8');
      if (!access.includes(`${new URL(address).origin}/*`) || !script.includes(address)) {
        throw new Error(`The built extension does not use the server ${address}.`);
      }
    },
  },
  manifest: ({ browser, mode }) => ({
    // The store name and summary, in every language: public/_locales.
    name: '__MSG_name__',
    short_name: 'Comments AI',
    description: '__MSG_description__',
    default_locale: 'en',
    permissions: ['storage', 'identity'],
    host_permissions: [
      `${new URL(serverUrl(mode)).origin}/*`,
      'https://*.youtube.com/*',
    ],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'comment-catcher@youtubecomments.local',
              // The first version that shows the list below when people install
              // the extension. Older ones would need a consent page of our own.
              strict_min_version: '140.0',
              data_collection_permissions: {
                required: [
                  'browsingActivity' as const,
                  'websiteContent' as const,
                  // Only after signing in: name, email, picture and the sign-in.
                  'personallyIdentifyingInfo' as const,
                  'authenticationInfo' as const,
                ],
              },
            },
          },
        }
      : {}),
  }),
});
