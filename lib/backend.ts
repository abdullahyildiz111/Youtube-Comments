const LOCAL_API_ORIGIN = 'http://localhost:3000';

export class SummaryBackendNotConfiguredError extends Error {
  constructor() {
    super('The summary backend URL is not configured.');
    this.name = 'SummaryBackendNotConfiguredError';
  }
}

export function getBackendUrl(path: string): string {
  const configuredUrl = import.meta.env.WXT_SUMMARY_API_URL?.trim();
  const rawUrl = configuredUrl || (import.meta.env.DEV ? LOCAL_API_ORIGIN : '');

  if (!rawUrl) throw new SummaryBackendNotConfiguredError();

  try {
    const url = new URL(rawUrl);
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
