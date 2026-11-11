import { describe, expect, it } from 'vitest';
import { deliverSigned } from './delivery';

const base = {
  url: 'https://hooks.example.com/trails',
  secret: 'secret',
  eventId: 'act_1',
  eventType: 'action.approved',
  body: { ok: true },
};

describe('deliverSigned', () => {
  it('calls fetch without binding it to the request object', async () => {
    let boundTo: unknown = 'unset';
    const fetcher = async function (this: unknown) {
      boundTo = this;
      return new Response('{}', { status: 200 });
    };
    const result = await deliverSigned({ ...base, fetch: fetcher as unknown as typeof fetch });
    expect(result).toEqual({ ok: true, status: 200, error: null });
    expect(boundTo).toBeUndefined();
  });

  it('reports a non-2xx answer', async () => {
    const fetcher = async () => new Response('no', { status: 500 });
    const result = await deliverSigned({ ...base, fetch: fetcher as unknown as typeof fetch });
    expect(result.ok).toBe(false);
    expect(result.status).toBe(500);
  });

  it('reports a network failure', async () => {
    const fetcher = async () => {
      throw new TypeError('failed');
    };
    const result = await deliverSigned({ ...base, fetch: fetcher as unknown as typeof fetch });
    expect(result).toEqual({ ok: false, status: null, error: 'network_error' });
  });
});
