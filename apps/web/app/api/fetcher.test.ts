import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, isApiError } from './errors';
import { apiFetch } from './fetcher';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(response: Response | Error) {
  const mock = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response.clone();
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

async function rejection<E = ApiError>(promise: Promise<unknown>): Promise<E> {
  try {
    await promise;
  } catch (error) {
    return error as E;
  }
  throw new Error('Expected the promise to reject');
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
}

describe('apiFetch success', () => {
  it('returns the parsed JSON body and sends cookies', async () => {
    const mock = stubFetch(jsonResponse({ email: 'dev@local', role: 'admin' }));
    const result = await apiFetch<{ email: string }>('/api/v1/me', { method: 'GET' });
    expect(result).toEqual({ email: 'dev@local', role: 'admin' });
    const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/me');
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).get('accept')).toBe('application/json');
  });

  it('sets a JSON content type when there is a body and keeps custom headers', async () => {
    const mock = stubFetch(jsonResponse({ ok: true }));
    await apiFetch('/api/v1/disputes', {
      method: 'POST',
      body: JSON.stringify({ a: 1 }),
      headers: { 'x-trace': 'abc' },
    });
    const [, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('x-trace')).toBe('abc');
    expect(init.body).toBe('{"a":1}');
  });

  it('does not override an explicit content type and omits it without a body', async () => {
    const mock = stubFetch(jsonResponse({}));
    await apiFetch('/x', {
      method: 'POST',
      body: 'a=1',
      headers: { 'content-type': 'text/plain' },
    });
    await apiFetch('/x', { method: 'GET' });
    const first = new Headers((mock.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
    const second = new Headers((mock.mock.calls[1] as unknown as [string, RequestInit])[1].headers);
    expect(first.get('content-type')).toBe('text/plain');
    expect(second.has('content-type')).toBe(false);
  });

  it('handles empty bodies', async () => {
    stubFetch(new Response(null, { status: 204 }));
    expect(await apiFetch('/x', { method: 'POST' })).toBeUndefined();
  });

  it('passes an abort signal through', async () => {
    const mock = stubFetch(jsonResponse({}));
    const controller = new AbortController();
    await apiFetch('/x', { signal: controller.signal });
    expect((mock.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBe(
      controller.signal,
    );
  });
});

describe('apiFetch errors', () => {
  it('throws an ApiError carrying the code, message, details and request id', async () => {
    stubFetch(
      jsonResponse(
        {
          error: {
            code: 'validation_error',
            message: 'Request validation failed',
            details: [{ in: 'query', path: 'page', message: 'Too small' }],
            request_id: 'req-1',
          },
        },
        { status: 400 },
      ),
    );
    const error = await rejection(apiFetch('/api/v1/disputes'));
    expect(error).toBeInstanceOf(ApiError);
    expect(isApiError(error)).toBe(true);
    expect(error).toMatchObject({
      name: 'ApiError',
      status: 400,
      code: 'validation_error',
      message: 'Request validation failed',
      requestId: 'req-1',
    });
    expect(error.details).toEqual([{ in: 'query', path: 'page', message: 'Too small' }]);
  });

  it('keeps the domain code for conflicts', async () => {
    stubFetch(
      jsonResponse(
        {
          error: {
            code: 'dispute_exists',
            message: 'Already open',
            details: { dispute_id: 'dsp_1' },
          },
        },
        { status: 409 },
      ),
    );
    const error = await rejection(apiFetch('/x'));
    expect(error).toMatchObject({ status: 409, code: 'dispute_exists' });
    expect(error.details).toEqual({ dispute_id: 'dsp_1' });
  });

  it('falls back to the request id header and sensible defaults for odd error bodies', async () => {
    stubFetch(
      new Response('<html>Bad gateway</html>', {
        status: 502,
        statusText: 'Bad Gateway',
        headers: { 'x-request-id': 'hdr-9' },
      }),
    );
    const error = await rejection(apiFetch('/x'));
    expect(error).toMatchObject({
      status: 502,
      code: 'http_error',
      message: 'Bad Gateway',
      requestId: 'hdr-9',
    });
  });

  it('copes with an error with no text at all', async () => {
    stubFetch(new Response(null, { status: 500 }));
    const error = await rejection(apiFetch('/x'));
    expect(error).toMatchObject({
      status: 500,
      code: 'http_error',
      message: 'Request failed with status 500',
    });
  });

  it('turns network failures into a friendly ApiError with status 0', async () => {
    stubFetch(new TypeError('Failed to fetch'));
    const error = await rejection(apiFetch('/x'));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: 'network_error' });
    expect(error.message).toContain('could not be reached');
    expect(error.message).not.toContain('Failed to fetch');
  });

  it('lets aborts through untouched so queries can cancel cleanly', async () => {
    stubFetch(new DOMException('aborted', 'AbortError'));
    const error = await rejection<DOMException>(apiFetch('/x'));
    expect(error).toBeInstanceOf(DOMException);
    expect(error.name).toBe('AbortError');
  });
});
