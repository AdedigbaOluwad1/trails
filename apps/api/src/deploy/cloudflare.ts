export const R2_NOT_ENABLED = 10042;

export class CloudflareApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
  ) {
    super(message);
    this.name = 'CloudflareApiError';
  }
}

interface Envelope<T> {
  success?: boolean;
  errors?: { code?: number; message?: string }[];
  result?: T;
  result_info?: { page?: number; total_pages?: number; cursor?: string; total_count?: number };
}

export interface CloudflareClient {
  get<T>(path: string, query?: Record<string, string | number>): Promise<Envelope<T>>;
  post<T>(path: string, body: unknown): Promise<Envelope<T>>;
}

export function createCloudflareClient(options: {
  accountId: string;
  token: string;
  fetch?: typeof fetch;
}): CloudflareClient {
  const doFetch = options.fetch ?? fetch;
  const base = `https://api.cloudflare.com/client/v4/accounts/${options.accountId}`;

  async function send<T>(
    method: string,
    path: string,
    query?: Record<string, string | number>,
    body?: unknown,
  ) {
    const url = new URL(`${base}${path}`);
    for (const [key, value] of Object.entries(query ?? {}))
      url.searchParams.set(key, String(value));

    const res = await doFetch(url, {
      method,
      headers: {
        authorization: `Bearer ${options.token}`,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    const envelope = await res.json().then(
      (value) => value as Envelope<T>,
      () => ({}) as Envelope<T>,
    );
    if (!res.ok || envelope.success === false) {
      const reasons = (envelope.errors ?? [])
        .map((e) => (e.code ? `${e.message} (code ${e.code})` : e.message))
        .filter(Boolean)
        .join('; ');
      const code = envelope.errors?.[0]?.code;
      const hint =
        code === R2_NOT_ENABLED
          ? ' R2 is not turned on for this account yet.'
          : res.status === 401 || res.status === 403
            ? ' Check the API token permissions.'
            : '';
      throw new CloudflareApiError(
        `${method} ${path} failed with ${res.status}${reasons ? `: ${reasons}` : ''}.${hint}`,
        res.status,
        code,
      );
    }
    return envelope;
  }

  return {
    get: (path, query) => send('GET', path, query),
    post: (path, body) => send('POST', path, undefined, body),
  };
}
