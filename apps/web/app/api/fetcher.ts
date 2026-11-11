import { getDevUser } from '../lib/session';
import { ApiError } from './errors';

export type ErrorType<E = unknown> = ApiError & { readonly body?: E };
export type BodyType<Body> = Body;

interface ErrorBody {
  error?: { code?: unknown; message?: unknown; details?: unknown; request_id?: unknown };
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toApiError(res: Response, body: unknown): ApiError {
  const error = (body as ErrorBody | undefined)?.error;
  const headerId = res.headers.get('x-request-id') ?? undefined;
  return new ApiError(
    res.status,
    asString(error?.code) ?? 'http_error',
    asString(error?.message) ?? (res.statusText || `Request failed with status ${res.status}`),
    { details: error?.details, requestId: asString(error?.request_id) ?? headerId },
  );
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  if (import.meta.env.VITE_MOCK === '1') {
    const { mockFetch } = await import('../mocks/handlers');
    return mockFetch<T>(url, options);
  }
  const headers = new Headers(options.headers);
  if (options.body !== undefined && options.body !== null && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (!headers.has('accept')) headers.set('accept', 'application/json');
  const devUser = getDevUser();
  if (devUser && !headers.has('x-dev-user')) headers.set('x-dev-user', devUser);
  if (import.meta.env.DEV && url.includes('/platform') && !headers.has('x-platform-mfa')) {
    headers.set('x-platform-mfa', '000000');
  }

  let res: Response;
  try {
    res = await fetch(url, { credentials: 'include', ...options, headers });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw new ApiError(
      0,
      'network_error',
      'The server could not be reached. Check your connection and try again.',
    );
  }

  const body = await readBody(res);
  if (!res.ok) throw toApiError(res, body);
  return body as T;
}

export default apiFetch;
