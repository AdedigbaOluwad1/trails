import { sha256Hex } from '../ledger/canonical';
import { timingSafeEqual } from './password';

export const SESSION_COOKIE = 'trails_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const encoder = new TextEncoder();

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const fromBase64Url = (text: string) => {
  const padded = text
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(text.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
};

async function sign(secret: string, payload: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
}

export const sessionCredential = (passwordHash: string, mfaResetAt: number | null | undefined) =>
  mfaResetAt ? `${passwordHash}|${mfaResetAt}` : passwordHash;

export const credentialFingerprint = async (passwordHash: string) =>
  (await sha256Hex(passwordHash)).slice(0, 16);

export interface IssueOptions {
  mfa: boolean;
  ttlMs: number;
}

export async function issueSession(
  secret: string,
  email: string,
  passwordHash: string,
  now: number,
  options: IssueOptions = { mfa: true, ttlMs: SESSION_TTL_MS },
) {
  const expiresAt = now + options.ttlMs;
  const payload = toBase64Url(
    encoder.encode(
      JSON.stringify({
        e: email,
        x: expiresAt,
        v: await credentialFingerprint(passwordHash),
        m: options.mfa ? 1 : 0,
      }),
    ),
  );
  const signature = toBase64Url(await sign(secret, payload));
  return { token: `${payload}.${signature}`, expiresAt };
}

export async function readSession(secret: string, token: string | undefined, now: number) {
  const [payload, signature] = (token ?? '').split('.');
  if (!payload || !signature) return null;
  try {
    const expected = await sign(secret, payload);
    if (!timingSafeEqual(expected, fromBase64Url(signature))) return null;
    const body = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as {
      e?: unknown;
      x?: unknown;
      v?: unknown;
      m?: unknown;
    };
    if (
      typeof body.e !== 'string' ||
      typeof body.x !== 'number' ||
      typeof body.v !== 'string' ||
      body.x <= now
    ) {
      return null;
    }
    return { email: body.e, expiresAt: body.x, fingerprint: body.v, mfa: body.m === 1 };
  } catch {
    return null;
  }
}

export function cookieValue(header: string | undefined, name: string) {
  for (const part of (header ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}
