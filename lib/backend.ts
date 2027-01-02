import { resolveServerUrl } from '@/lib/server-url';

export class SummaryBackendNotConfiguredError extends Error {
  constructor() {
    super('The summary backend URL is not configured.');
    this.name = 'SummaryBackendNotConfiguredError';
  }
}

export function getBackendUrl(path: string): string {
  try {
    const url = new URL(
      resolveServerUrl(import.meta.env.WXT_SUMMARY_API_URL, import.meta.env.MODE),
    );
    url.pathname = path;
    return url.href;
  } catch {
    throw new SummaryBackendNotConfiguredError();
  }
}

/** Address of a page on the website, which runs on the same server. */
export function getSiteUrl(path: string): string | undefined {
  try {
    return getBackendUrl(path);
  } catch {
    return undefined;
  }
}
