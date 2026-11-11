import type { Db } from '../db/client';
import { getActiveOperatorByEmail } from '../db/repos/platform';
import { HttpError } from '../errors';
import type { AuthUser } from '../types';

export const PLATFORM_SESSION_MS = 15 * 60 * 1000;
export const DEV_PLATFORM_MFA_CODE = '000000';
export const PLATFORM_MFA_HEADER = 'x-platform-mfa';

export interface OperatorInput {
  db: Db;
  identity: string;
  mode: 'dev' | 'access';
  allowList: string | undefined;
  mfaHeader: string | undefined;
  accessEnforcesMfa: string | undefined;
  now: number;
  verifiedSession?: { expiresAt: number; mfa: boolean };
}

function allowed(allowList: string | undefined) {
  return (allowList ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

function mfaSatisfied(input: OperatorInput) {
  if (input.mode === 'dev') return input.mfaHeader === DEV_PLATFORM_MFA_CODE;
  return input.accessEnforcesMfa === 'true';
}

export async function resolveOperator(input: OperatorInput): Promise<AuthUser> {
  const email = input.identity.trim().toLowerCase();
  const listed = allowed(input.allowList).includes(email);
  const row =
    listed && !input.verifiedSession ? undefined : await getActiveOperatorByEmail(input.db, email);
  if (!listed && !row) {
    throw new HttpError(403, 'wrong_plane', 'This account is not a platform operator.');
  }
  if (!input.verifiedSession && !mfaSatisfied(input)) {
    throw new HttpError(401, 'mfa_required', 'Platform sign-in needs a second factor.');
  }
  return {
    email,
    role: 'viewer',
    name: row?.name ?? email,
    authMode: input.mode,
    signedInAt: input.now,
    plane: 'platform',
    mfaVerified: input.verifiedSession ? input.verifiedSession.mfa : true,
    credentialHash: row?.passwordHash,
    sessionExpiresAt: input.verifiedSession?.expiresAt ?? input.now + PLATFORM_SESSION_MS,
  };
}
