import { eq } from 'drizzle-orm';
import { matchTotp, generateTotpSecret, otpauthUrl } from '../auth/totp';
import type { Db } from '../db/client';
import { mfaFactors } from '../db/schema';
import { HttpError } from '../errors';
import { deriveWorkspaceKey, openSecret, sealSecret } from '../security/secrets';

const PLATFORM_KEY_SCOPE = 'platform';
const ISSUER = 'trails';
const MAX_FAILURES = 5;
const LOCKOUT_SECONDS = 900;

export interface MfaEnv {
  SECRETS_MASTER_KEY?: string;
  CACHE?: KVNamespace;
}

const contextFor = (email: string) => `mfa:${email}`;

async function factorOf(db: Db, email: string) {
  const rows = await db
    .select()
    .from(mfaFactors)
    .where(eq(mfaFactors.accountEmail, email))
    .limit(1);
  return rows[0];
}

export async function mfaEnrolled(db: Db, email: string) {
  return (await factorOf(db, email))?.enabledAt != null;
}

export async function beginEnrolment(db: Db, env: MfaEnv, email: string, now: number) {
  if (await mfaEnrolled(db, email)) {
    throw new HttpError(409, 'conflict', 'A second factor is already set up for this account.');
  }
  const secret = generateTotpSecret();
  const key = await deriveWorkspaceKey(env.SECRETS_MASTER_KEY, PLATFORM_KEY_SCOPE);
  const sealed = JSON.stringify(await sealSecret(key, secret, contextFor(email)));
  await db
    .insert(mfaFactors)
    .values({ accountEmail: email, sealed, enabledAt: null, lastStep: 0, createdAt: now })
    .onConflictDoUpdate({
      target: mfaFactors.accountEmail,
      set: { sealed, enabledAt: null, lastStep: 0, createdAt: now },
    });
  return { secret, otpauth_url: otpauthUrl(ISSUER, email, secret) };
}

export async function confirmCode(db: Db, env: MfaEnv, email: string, code: string, now: number) {
  const failKey = `mfa-fail:${email}`;
  const failures = Number((await env.CACHE?.get(failKey)) ?? 0);
  if (failures >= MAX_FAILURES) {
    throw new HttpError(429, 'too_many_attempts', 'Too many wrong codes. Wait 15 minutes.');
  }
  const factor = await factorOf(db, email);
  if (!factor) throw new HttpError(409, 'conflict', 'Set up a second factor first.');
  const key = await deriveWorkspaceKey(env.SECRETS_MASTER_KEY, PLATFORM_KEY_SCOPE);
  const secret = await openSecret(key, JSON.parse(factor.sealed), contextFor(email));
  const step = await matchTotp(secret, code, now, factor.lastStep);
  if (step === null) {
    await env.CACHE?.put(failKey, String(failures + 1), { expirationTtl: LOCKOUT_SECONDS });
    throw new HttpError(401, 'invalid_code', 'That code is not right. Try the next one.');
  }
  await env.CACHE?.delete(failKey);
  await db
    .update(mfaFactors)
    .set({ lastStep: step, enabledAt: factor.enabledAt ?? now })
    .where(eq(mfaFactors.accountEmail, email));
}
