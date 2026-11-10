import { beforeEach, describe, expect, it, vi } from 'vitest';
import { b64url, generateTestKey, jwksResponse, signJwt, type TestKey } from '../test/jwt';
import { AccessAuthError, clearAccessKeyCache, verifyAccessJwt } from './access';

const AUD = 'aud-123';
const NOW = 1_800_000_000_000;
let domain: string;
let key: TestKey;
let other: TestKey;

function claims(overrides: Record<string, unknown> = {}) {
  return {
    aud: [AUD],
    email: 'Ada.Okafor@Bank.example',
    iss: `https://${domain}`,
    exp: NOW / 1000 + 600,
    iat: NOW / 1000 - 10,
    ...overrides,
  };
}

function options(fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) {
  return { teamDomain: domain, audience: AUD, fetch: fetchImpl, now: () => NOW, ...extra };
}

async function reason(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AccessAuthError);
    return (error as AccessAuthError).reason;
  }
  throw new Error('expected a rejection');
}

beforeEach(async () => {
  clearAccessKeyCache();
  domain = `team-${Math.random().toString(36).slice(2)}.cloudflareaccess.com`;
  key = await generateTestKey('key-1');
  other = await generateTestKey('key-2');
});

describe('verifyAccessJwt', () => {
  it('accepts a valid token and returns the lower-cased email', async () => {
    const fetchMock = vi.fn(async () => jwksResponse(key));
    const token = await signJwt(key, claims());
    expect(await verifyAccessJwt(token, options(fetchMock as unknown as typeof fetch))).toEqual({
      email: 'ada.okafor@bank.example',
    });
    expect(fetchMock).toHaveBeenCalledWith(`https://${domain}/cdn-cgi/access/certs`);
  });

  it('accepts a string audience and a matching entry in an audience list', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    expect(
      (await verifyAccessJwt(await signJwt(key, claims({ aud: AUD })), options(f))).email,
    ).toBeTruthy();
    expect(
      (await verifyAccessJwt(await signJwt(key, claims({ aud: ['x', AUD] })), options(f))).email,
    ).toBeTruthy();
  });

  it('rejects a missing token', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    expect(await reason(verifyAccessJwt(undefined, options(f)))).toBe('missing token');
    expect(await reason(verifyAccessJwt('', options(f)))).toBe('missing token');
  });

  it('rejects the wrong audience', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    const token = await signJwt(key, claims({ aud: ['someone-else'] }));
    expect(await reason(verifyAccessJwt(token, options(f)))).toBe('wrong audience');
    const none = await signJwt(key, claims({ aud: undefined }));
    expect(await reason(verifyAccessJwt(none, options(f)))).toBe('wrong audience');
  });

  it('rejects an expired token but allows a little clock drift', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    const expired = await signJwt(key, claims({ exp: NOW / 1000 - 120 }));
    expect(await reason(verifyAccessJwt(expired, options(f)))).toBe('expired');
    const drift = await signJwt(key, claims({ exp: NOW / 1000 - 10 }));
    expect((await verifyAccessJwt(drift, options(f))).email).toBeTruthy();
    const noExp = await signJwt(key, claims({ exp: undefined }));
    expect(await reason(verifyAccessJwt(noExp, options(f)))).toBe('expired');
  });

  it('rejects a token that is not valid yet', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    const early = await signJwt(key, claims({ nbf: NOW / 1000 + 3600 }));
    expect(await reason(verifyAccessJwt(early, options(f)))).toBe('not yet valid');
  });

  it('rejects a bad signature, whether from another key or a tampered payload', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    const forgedKid = await signJwt(other, claims(), { kid: 'key-1' });
    expect(await reason(verifyAccessJwt(forgedKid, options(f)))).toBe('bad signature');

    const good = await signJwt(key, claims());
    const [h, , s] = good.split('.');
    const tampered = `${h}.${b64url(JSON.stringify(claims({ email: 'attacker@evil.example' })))}.${s}`;
    expect(await reason(verifyAccessJwt(tampered, options(f)))).toBe('bad signature');
    const truncated = `${h}.${good.split('.')[1]}.${s!.slice(0, 20)}`;
    expect(await reason(verifyAccessJwt(truncated, options(f)))).toBe('bad signature');
  });

  it('rejects the wrong issuer', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    const token = await signJwt(key, claims({ iss: 'https://evil.cloudflareaccess.com' }));
    expect(await reason(verifyAccessJwt(token, options(f)))).toBe('wrong issuer');
  });

  it('rejects tokens that do not use RS256, including alg none', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    const none = `${b64url(JSON.stringify({ alg: 'none', kid: 'key-1' }))}.${b64url(JSON.stringify(claims()))}.`;
    expect(await reason(verifyAccessJwt(none, options(f)))).toBe('unsupported algorithm');
    const hs = await signJwt(key, claims(), { alg: 'HS256' });
    expect(await reason(verifyAccessJwt(hs, options(f)))).toBe('unsupported algorithm');
  });

  it('rejects malformed tokens', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    for (const token of ['abc', 'a.b', 'a.b.c.d', '!!.!!.!!']) {
      expect(await reason(verifyAccessJwt(token, options(f))), token).toMatch(/malformed/);
    }
  });

  it('rejects tokens without an email, such as service tokens', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    const token = await signJwt(key, claims({ email: undefined, common_name: 'svc.access' }));
    expect(await reason(verifyAccessJwt(token, options(f)))).toBe('no email in token');
  });

  it('rejects when Access is not configured', async () => {
    const f = (async () => jwksResponse(key)) as unknown as typeof fetch;
    const token = await signJwt(key, claims());
    expect(await reason(verifyAccessJwt(token, { ...options(f), audience: '' }))).toBe(
      'Access is not configured',
    );
    expect(await reason(verifyAccessJwt(token, { ...options(f), teamDomain: '' }))).toBe(
      'Access is not configured',
    );
  });
});

describe('signing key handling', () => {
  it('caches keys between calls', async () => {
    const fetchMock = vi.fn(async () => jwksResponse(key));
    const f = fetchMock as unknown as typeof fetch;
    for (let i = 0; i < 3; i++) {
      await verifyAccessJwt(await signJwt(key, claims()), options(f));
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes once when a token uses a key that was rotated in', async () => {
    let current = [key];
    const fetchMock = vi.fn(async () => jwksResponse(...current));
    let now = NOW;
    const f = fetchMock as unknown as typeof fetch;
    await verifyAccessJwt(await signJwt(key, claims()), { ...options(f), now: () => now });
    current = [key, other];
    now += 5 * 60_000;
    const token = await signJwt(other, claims({ exp: now / 1000 + 600 }));
    expect((await verifyAccessJwt(token, { ...options(f), now: () => now })).email).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not hammer the key endpoint for unknown key ids', async () => {
    const fetchMock = vi.fn(async () => jwksResponse(key));
    const f = fetchMock as unknown as typeof fetch;
    await verifyAccessJwt(await signJwt(key, claims()), options(f));
    const stranger = await signJwt(other, claims());
    for (let i = 0; i < 3; i++) {
      expect(await reason(verifyAccessJwt(stranger, options(f)))).toBe('unknown signing key');
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reuses cached keys if the key endpoint fails later, and fails closed if it never worked', async () => {
    let fail = false;
    const f = (async () => {
      if (fail) throw new Error('network down');
      return jwksResponse(key);
    }) as unknown as typeof fetch;
    let now = NOW;
    await verifyAccessJwt(await signJwt(key, claims()), { ...options(f), now: () => now });
    fail = true;
    now += 2 * 60 * 60_000;
    const token = await signJwt(key, claims({ exp: now / 1000 + 600 }));
    expect((await verifyAccessJwt(token, { ...options(f), now: () => now })).email).toBeTruthy();

    clearAccessKeyCache();
    expect(await reason(verifyAccessJwt(token, { ...options(f), now: () => now }))).toBe(
      'signing keys unavailable',
    );
  });

  it('fails closed on a bad response from the key endpoint', async () => {
    const f = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    expect(await reason(verifyAccessJwt(await signJwt(key, claims()), options(f)))).toBe(
      'signing keys unavailable',
    );
  });
});
