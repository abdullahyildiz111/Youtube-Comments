/** Where the API and the website run. Builds for the stores use it without any settings. */
export const PRODUCTION_SERVER = 'https://comments.youtubemore.com';
export const LOCAL_SERVER = 'http://localhost:3000';

/**
 * The server an extension talks to: WXT_SUMMARY_API_URL if it is set, otherwise
 * the local one in development and the real one in every other build. Both the
 * manifest (wxt.config.ts) and the code (lib/backend.ts) ask here, so the
 * extension always has access to the server it uses.
 */
export function resolveServerUrl(configured: string | undefined, mode: string): string {
  const address =
    configured?.trim() || (mode === 'development' ? LOCAL_SERVER : PRODUCTION_SERVER);
  // "localhost:3000" is a valid URL too, with the protocol "localhost:".
  if (!URL.canParse(address) || !/^https?:$/.test(new URL(address).protocol)) {
    throw new Error(
      `The server URL "${address}" is not valid. Set WXT_SUMMARY_API_URL to an http(s) address, or leave it out.`,
    );
  }
  return address;
}
