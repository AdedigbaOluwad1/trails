export class AccessAuthError extends Error {
  constructor(readonly reason: string) {
    super(`Access token rejected: ${reason}`);
    this.name = 'AccessAuthError';
  }
}

interface Jwk {
  kid?: string;
  kty: string;
  alg?: string;
  n?: string;
  e?: string;
}

interface CachedKeys {
  keys: Jwk[];
  fetchedAt: number;
}

export interface AccessOptions {
  teamDomain: string;
  audience: string;
  fetch?: typeof fetch;
  now?: () => number;
}

const KEY_TTL_MS = 60 * 60_000;
const REFETCH_MIN_MS = 60_000;
const LEEWAY_SECONDS = 30;
const cache = new Map<string, CachedKeys>();

export function clearAccessKeyCache() {
  cache.clear();
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson(part: string): Record<string, unknown> {
  try {
    const value = JSON.parse(new TextDecoder().decode(base64UrlToBytes(part)));
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    throw new AccessAuthError('malformed token');
  }
  throw new AccessAuthError('malformed token');
}

async function loadKeys(options: AccessOptions, force: boolean): Promise<Jwk[]> {
  const now = (options.now ?? Date.now)();
  const cached = cache.get(options.teamDomain);
  if (cached && !force && now - cached.fetchedAt < KEY_TTL_MS) return cached.keys;
  if (cached && force && now - cached.fetchedAt < REFETCH_MIN_MS) return cached.keys;

  const doFetch = options.fetch ?? fetch;
  let keys: Jwk[];
  try {
    const res = await doFetch(`https://${options.teamDomain}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error(`status ${res.status}`);
    const body = (await res.json()) as { keys?: Jwk[] };
    keys = Array.isArray(body.keys) ? body.keys : [];
  } catch {
    if (cached) return cached.keys;
    throw new AccessAuthError('signing keys unavailable');
  }
  cache.set(options.teamDomain, { keys, fetchedAt: now });
  return keys;
}

async function findKey(kid: string, options: AccessOptions): Promise<Jwk> {
  let key = (await loadKeys(options, false)).find((k) => k.kid === kid);
  if (!key) key = (await loadKeys(options, true)).find((k) => k.kid === kid);
  if (!key) throw new AccessAuthError('unknown signing key');
  return key;
}

export async function verifyAccessJwt(
  token: string | undefined | null,
  options: AccessOptions,
): Promise<{ email: string }> {
  if (!token) throw new AccessAuthError('missing token');
  if (!options.teamDomain || !options.audience)
    throw new AccessAuthError('Access is not configured');

  const parts = token.split('.');
  if (parts.length !== 3) throw new AccessAuthError('malformed token');
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  const header = decodeJson(headerPart);
  if (header.alg !== 'RS256') throw new AccessAuthError('unsupported algorithm');
  if (typeof header.kid !== 'string') throw new AccessAuthError('missing key id');

  const jwk = await findKey(header.kid, options);
  if (jwk.kty !== 'RSA' || !jwk.n || !jwk.e) throw new AccessAuthError('unsupported key');

  let verified: boolean;
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      base64UrlToBytes(signaturePart),
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );
  } catch {
    throw new AccessAuthError('bad signature');
  }
  if (!verified) throw new AccessAuthError('bad signature');

  const claims = decodeJson(payloadPart);
  const nowSeconds = Math.floor((options.now ?? Date.now)() / 1000);

  const audience = claims.aud;
  const audiences = Array.isArray(audience) ? audience : [audience];
  if (!audiences.includes(options.audience)) throw new AccessAuthError('wrong audience');

  if (claims.iss !== `https://${options.teamDomain}`) throw new AccessAuthError('wrong issuer');
  if (typeof claims.exp !== 'number' || claims.exp + LEEWAY_SECONDS < nowSeconds) {
    throw new AccessAuthError('expired');
  }
  if (typeof claims.nbf === 'number' && claims.nbf - LEEWAY_SECONDS > nowSeconds) {
    throw new AccessAuthError('not yet valid');
  }
  if (typeof claims.email !== 'string' || !claims.email.includes('@')) {
    throw new AccessAuthError('no email in token');
  }
  return { email: claims.email.toLowerCase() };
}
