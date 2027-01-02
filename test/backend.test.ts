import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigEnv, UserManifest } from 'wxt';
import { getBackendUrl, getSiteUrl, SummaryBackendNotConfiguredError } from '@/lib/backend';
import { resolveServerUrl } from '@/lib/server-url';
import config from '../wxt.config';

const PRODUCTION = 'https://comments.youtubemore.com';

/** Builds the code and the manifest would be made with these settings. */
function build(mode: string, configured: string | undefined) {
  vi.stubEnv('MODE', mode);
  vi.stubEnv('WXT_SUMMARY_API_URL', configured);
}

async function hostPermissions(mode: string, browser = 'chrome') {
  const manifest = config.manifest as (env: ConfigEnv) => UserManifest;
  return manifest({ browser, mode, command: 'build', manifestVersion: 3 }).host_permissions;
}

afterEach(() => vi.unstubAllEnvs());

describe('a build without WXT_SUMMARY_API_URL', () => {
  it.each([undefined, '', '  '])('uses the real server in production (%j)', async (configured) => {
    build('production', configured);
    expect(getBackendUrl('/summarize')).toBe(`${PRODUCTION}/summarize`);
    expect(getBackendUrl('/chat')).toBe(`${PRODUCTION}/chat`);
    expect(getSiteUrl('/pricing')).toBe(`${PRODUCTION}/pricing`);
    for (const browser of ['chrome', 'firefox']) {
      expect(await hostPermissions('production', browser)).toEqual([
        `${PRODUCTION}/*`,
        'https://*.youtube.com/*',
      ]);
    }
  });

  it('uses the local server in development', async () => {
    build('development', undefined);
    expect(getBackendUrl('/summarize')).toBe('http://localhost:3000/summarize');
    expect(await hostPermissions('development')).toContain('http://localhost:3000/*');
  });
});

describe('WXT_SUMMARY_API_URL', () => {
  it.each(['production', 'development'])('is used instead in %s', async (mode) => {
    build(mode, ' https://api.example.com/summarize ');
    expect(getBackendUrl('/chat')).toBe('https://api.example.com/chat');
    expect(await hostPermissions(mode)).toEqual([
      'https://api.example.com/*',
      'https://*.youtube.com/*',
    ]);
  });

  it.each(['nonsense', 'localhost:3000', 'https://'])('stops the build when it is %j', async (url) => {
    build('production', url);
    expect(() => resolveServerUrl(url, 'production')).toThrow('WXT_SUMMARY_API_URL');
    await expect(hostPermissions('production')).rejects.toThrow('WXT_SUMMARY_API_URL');
    expect(() => getBackendUrl('/summarize')).toThrow(SummaryBackendNotConfiguredError);
    expect(getSiteUrl('/pricing')).toBeUndefined();
  });
});
