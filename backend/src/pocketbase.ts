const REQUEST_TIMEOUT_MS = 10_000;

export class PocketBaseError extends Error {
  constructor(
    /** 0 when PocketBase could not be reached at all. */
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'PocketBaseError';
  }
}

/** The few PocketBase REST calls this service needs. */
export class PocketBase {
  constructor(
    private readonly url: string,
    /** Token of a superuser. It can read and change everything. */
    private readonly serviceToken: string,
  ) {}

  /** `token` replaces the service token, for calls made as a signed-in user. */
  async request<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${this.url}/api/${path}`, {
        method,
        headers: {
          Authorization: token ?? this.serviceToken,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = await response.text();
    } catch (error) {
      throw new PocketBaseError(0, error instanceof Error ? error.message : 'unreachable');
    }
    if (!response.ok) throw new PocketBaseError(response.status, text.slice(0, 300));
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** Null instead of an error when there is no such record or collection. */
  async find<T>(path: string): Promise<T | null> {
    try {
      return await this.request<T>('GET', path);
    } catch (error) {
      if (error instanceof PocketBaseError && error.status === 404) return null;
      throw error;
    }
  }
}
