import { ID_PREFIXES } from '@trails/shared';
import { and, eq } from 'drizzle-orm';
import { matchTotp, generateTotpSecret, otpauthUrl } from '../auth/totp';
import { timingSafeEqual } from '../auth/password';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { accessEventInsert } from '../db/repos/accessEvents';
import {
  findStaffByEmailAcrossWorkspaces,
  getStaffById,
  staffMfaResetUpdate,
} from '../db/repos/staff';
import { scopeFor, type Scope } from '../db/scope';
import { mfaFactors } from '../db/schema';
import { HttpError } from '../errors';
import { sha256Hex } from '../ledger/canonical';
import { deriveWorkspaceKey, openSecret, sealSecret } from '../security/secrets';

const PLATFORM_KEY_SCOPE = 'platform';
const ISSUER = 'trails';
const MAX_FAILURES = 5;
const LOCKOUT_SECONDS = 900;
const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_LENGTH = 10;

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

export function normaliseRecoveryCode(input: string) {
  return input.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function looksLikeRecoveryCode(input: string) {
  return normaliseRecoveryCode(input).length === RECOVERY_LENGTH && !/^\d{6}$/.test(input);
}

function generateRecoveryCodes() {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const bytes = crypto.getRandomValues(new Uint8Array(RECOVERY_LENGTH));
    const raw = Array.from(bytes, (b) => RECOVERY_ALPHABET[b & 31]).join('');
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

const hashRecoveryCode = (email: string, code: string) =>
  sha256Hex(`trails-mfa-recovery:${email}:${normaliseRecoveryCode(code)}`);

async function hashAll(email: string, codes: string[]) {
  return JSON.stringify(await Promise.all(codes.map((code) => hashRecoveryCode(email, code))));
}

const encoder = new TextEncoder();

async function auditFor(
  db: Db,
  email: string,
  action: 'mfa_recovery_used' | 'mfa_recovery_regenerated',
  detail: string | null,
  now: number,
) {
  const member = await findStaffByEmailAcrossWorkspaces(db, email);
  if (!member) return;
  await accessEventInsert(db, scopeFor(member.workspaceId), {
    id: newId(ID_PREFIXES.accessEvent, now),
    actorEmail: email,
    action,
    targetEmail: email,
    detail,
    createdAt: now,
  });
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
      set: { sealed, enabledAt: null, lastStep: 0, recoveryHashes: '[]', createdAt: now },
    });
  return { secret, otpauth_url: otpauthUrl(ISSUER, email, secret) };
}

export interface ConfirmResult {
  recovery_codes: string[] | null;
  recovery_remaining: number;
}

async function failWith(
  env: MfaEnv,
  failKey: string,
  failures: number,
  message: string,
): Promise<never> {
  await env.CACHE?.put(failKey, String(failures + 1), { expirationTtl: LOCKOUT_SECONDS });
  throw new HttpError(401, 'invalid_code', message);
}

export async function confirmCode(
  db: Db,
  env: MfaEnv,
  email: string,
  code: string,
  now: number,
): Promise<ConfirmResult> {
  const failKey = `mfa-fail:${email}`;
  const failures = Number((await env.CACHE?.get(failKey)) ?? 0);
  if (failures >= MAX_FAILURES) {
    throw new HttpError(429, 'too_many_attempts', 'Too many wrong codes. Wait 15 minutes.');
  }
  const factor = await factorOf(db, email);
  if (!factor) throw new HttpError(409, 'conflict', 'Set up a second factor first.');

  if (looksLikeRecoveryCode(code)) {
    if (factor.enabledAt == null) {
      throw new HttpError(409, 'conflict', 'Finish setting up your authenticator first.');
    }
    const hashes = JSON.parse(factor.recoveryHashes) as string[];
    const candidate = encoder.encode(await hashRecoveryCode(email, code));
    let matched = -1;
    hashes.forEach((hash, index) => {
      if (timingSafeEqual(encoder.encode(hash), candidate)) matched = index;
    });
    if (matched < 0) {
      return failWith(
        env,
        failKey,
        failures,
        'That recovery code is not right or was already used.',
      );
    }
    const remaining = hashes.filter((_, index) => index !== matched);
    const updated = await db
      .update(mfaFactors)
      .set({ recoveryHashes: JSON.stringify(remaining) })
      .where(
        and(
          eq(mfaFactors.accountEmail, email),
          eq(mfaFactors.recoveryHashes, factor.recoveryHashes),
        ),
      )
      .returning({ email: mfaFactors.accountEmail });
    if (updated.length === 0) {
      return failWith(
        env,
        failKey,
        failures,
        'That recovery code is not right or was already used.',
      );
    }
    await env.CACHE?.delete(failKey);
    await auditFor(db, email, 'mfa_recovery_used', `${remaining.length} codes left`, now);
    return { recovery_codes: null, recovery_remaining: remaining.length };
  }

  const key = await deriveWorkspaceKey(env.SECRETS_MASTER_KEY, PLATFORM_KEY_SCOPE);
  const secret = await openSecret(key, JSON.parse(factor.sealed), contextFor(email));
  const step = await matchTotp(secret, code, now, factor.lastStep);
  if (step === null) {
    return failWith(env, failKey, failures, 'That code is not right. Try the next one.');
  }
  await env.CACHE?.delete(failKey);
  const firstTime = factor.enabledAt == null;
  const codes = firstTime ? generateRecoveryCodes() : null;
  await db
    .update(mfaFactors)
    .set({
      lastStep: step,
      enabledAt: factor.enabledAt ?? now,
      ...(codes ? { recoveryHashes: await hashAll(email, codes) } : {}),
    })
    .where(eq(mfaFactors.accountEmail, email));
  return {
    recovery_codes: codes,
    recovery_remaining: codes
      ? codes.length
      : (JSON.parse(factor.recoveryHashes) as string[]).length,
  };
}

export async function regenerateRecoveryCodes(db: Db, email: string, now: number) {
  const factor = await factorOf(db, email);
  if (!factor || factor.enabledAt == null) {
    throw new HttpError(409, 'conflict', 'Set up a second factor first.');
  }
  const codes = generateRecoveryCodes();
  await db
    .update(mfaFactors)
    .set({ recoveryHashes: await hashAll(email, codes) })
    .where(eq(mfaFactors.accountEmail, email));
  await auditFor(db, email, 'mfa_recovery_regenerated', null, now);
  return { recovery_codes: codes };
}

export async function resetStaffMfa(
  db: Db,
  scope: Scope,
  actorEmail: string,
  id: string,
  reason: string,
  now: number = Date.now(),
) {
  const target = await getStaffById(db, scope, id);
  if (!target) throw new HttpError(404, 'not_found', 'That person is not on the team.');
  if (target.email === actorEmail.toLowerCase()) {
    throw new HttpError(
      409,
      'self_change',
      'Use one of your recovery codes to sign in and set up a new authenticator.',
    );
  }
  if (!(await factorOf(db, target.email))) {
    throw new HttpError(409, 'not_enrolled', 'That person has no second factor to reset.');
  }
  await runAtomically(db, [
    db.delete(mfaFactors).where(eq(mfaFactors.accountEmail, target.email)),
    staffMfaResetUpdate(db, scope, id, now),
    accessEventInsert(db, scope, {
      id: newId(ID_PREFIXES.accessEvent, now),
      actorEmail,
      action: 'mfa_reset',
      targetEmail: target.email,
      detail: reason,
      createdAt: now,
    }),
  ]);
  return { email: target.email, name: target.name };
}

export async function resetTenantAdminMfa(
  db: Db,
  operatorEmail: string,
  tenantId: string,
  email: string,
  reason: string,
  now: number = Date.now(),
) {
  const member = await findStaffByEmailAcrossWorkspaces(db, email);
  if (!member || member.workspaceId !== tenantId || member.role !== 'admin') {
    throw new HttpError(404, 'not_found', 'That workspace has no admin with that email.');
  }
  return resetStaffMfa(db, scopeFor(tenantId), operatorEmail, member.id, reason, now);
}
